import { and, eq, gte, lt, max, min, sql } from 'drizzle-orm';
import {
  addDays,
  analyzeResults,
  computeResults,
  daysInPeriod,
  previousPeriod,
  resolveParams,
  trendBuckets,
  type AgentRunInput,
  type Analysis,
  type DirectTaskInput,
  type ModelParams,
  type Period,
  type RoiParams,
  type Totals,
  type Trend,
  type Usefulness,
} from '@agent-ledger/engine';
import { z } from 'zod';
import { isoDay } from '../validation';
import type { DB } from '../db/client';
import { assumptions, datasets, orgDefaults, records } from '../db/schema';
import { badRequest } from '../errors';
import type { Workspace } from '../lookup';

export const periodQuery = z.object({ from: isoDay.optional(), to: isoDay.optional() });

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Default period: the last 90 days including today. */
export function parsePeriod(q: { from?: string; to?: string }): Period {
  const to = q.to ?? todayUtc();
  const from = q.from ?? addDays(to, -89);
  if (from > to) throw badRequest('"from" must be on or before "to"');
  if (daysInPeriod({ from, to }) > 3700) throw badRequest('Periods are limited to 10 years');
  return { from, to };
}

export async function loadOrgDefaults(db: DB) {
  const [row] = await db.select().from(orgDefaults).where(eq(orgDefaults.id, 1));
  return row ?? null;
}

export function orgDefaultsInput(row: Awaited<ReturnType<typeof loadOrgDefaults>>) {
  return row ? { labour_rates: row.labourRates, token_prices: row.tokenPrices } : null;
}

export async function loadAssumptions(db: DB, workspaceId: string): Promise<{ params: ModelParams; updatedAt: Date | null }> {
  const [row] = await db.select().from(assumptions).where(eq(assumptions.workspaceId, workspaceId));
  return { params: row?.params ?? {}, updatedAt: row?.updatedAt ?? null };
}

/** The parameters a workspace computes with: org defaults <- its assumptions <- built-in defaults. */
export async function workspaceParams(db: DB, workspaceId: string): Promise<RoiParams> {
  const [defaults, own] = await Promise.all([loadOrgDefaults(db), loadAssumptions(db, workspaceId)]);
  return resolveParams(orgDefaultsInput(defaults), own.params);
}

// ---------------------------------------------------------------------------
// A small cache keyed by workspace, period and a generation bumped on every write.
// ---------------------------------------------------------------------------
const generations = new Map<string, number>();
let globalGeneration = 0;
const cache = new Map<string, unknown>();
const CACHE_MAX = 200;

export function invalidateWorkspace(workspaceId: string): void {
  generations.set(workspaceId, (generations.get(workspaceId) ?? 0) + 1);
}
export function invalidateAll(): void {
  globalGeneration += 1;
  cache.clear();
}
function cacheKey(parts: (string | number)[], workspaceId: string): string {
  return [...parts, generations.get(workspaceId) ?? 0, globalGeneration].join('|');
}

export interface WorkspaceInputs {
  runs: (AgentRunInput & { id: string })[];
  direct: (DirectTaskInput & { id: string })[];
}

/** Loads analysis inputs for a workspace, records within [from, to]. */
export async function loadInputs(db: DB, workspaceId: string, from: string, to: string): Promise<WorkspaceInputs> {
  const rows = await db
    .select({
      id: records.id,
      kind: datasets.kind,
      occurredAt: records.occurredAt,
      taskCategory: records.taskCategory,
      model: records.model,
      tokensIn: records.tokensIn,
      tokensOut: records.tokensOut,
      tokensCached: records.tokensCached,
      durationMinutes: records.durationMinutes,
      outcome: records.outcome,
      humanBaselineMinutes: records.humanBaselineMinutes,
      reviewMinutes: records.reviewMinutes,
    })
    .from(records)
    .innerJoin(datasets, eq(datasets.id, records.datasetId))
    .where(
      and(
        eq(datasets.workspaceId, workspaceId),
        gte(records.occurredAt, new Date(`${from}T00:00:00Z`)),
        lt(records.occurredAt, new Date(`${addDays(to, 1)}T00:00:00Z`)),
      ),
    );
  const out: WorkspaceInputs = { runs: [], direct: [] };
  for (const r of rows) {
    const occurred_at = r.occurredAt.toISOString();
    if (r.kind === 'agent_runs') {
      out.runs.push({
        id: r.id,
        occurred_at,
        task_category: r.taskCategory,
        model: r.model ?? '',
        tokens_in: r.tokensIn ?? 0,
        tokens_out: r.tokensOut ?? 0,
        tokens_cached: r.tokensCached,
        duration_minutes: r.durationMinutes,
        outcome: r.outcome,
        human_baseline_minutes: r.humanBaselineMinutes,
        review_minutes: r.reviewMinutes,
      });
    } else {
      out.direct.push({ id: r.id, occurred_at, task_category: r.taskCategory, duration_minutes: r.durationMinutes ?? 0, outcome: r.outcome });
    }
  }
  return out;
}

export async function dataFreshness(db: DB, workspaceId: string) {
  const [row] = await db
    .select({
      firstRecordAt: min(records.occurredAt),
      lastRecordAt: max(records.occurredAt),
      agentRuns: sql<number>`count(*) filter (where ${datasets.kind} = 'agent_runs')`.mapWith(Number),
      directTasks: sql<number>`count(*) filter (where ${datasets.kind} = 'direct_tasks')`.mapWith(Number),
    })
    .from(records)
    .innerJoin(datasets, eq(datasets.id, records.datasetId))
    .where(eq(datasets.workspaceId, workspaceId));
  const [upd] = await db.select({ lastUpdatedAt: max(datasets.updatedAt) }).from(datasets).where(eq(datasets.workspaceId, workspaceId));
  const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
  return {
    first_record_at: iso(row?.firstRecordAt),
    last_record_at: iso(row?.lastRecordAt),
    last_updated_at: iso(upd?.lastUpdatedAt),
    agent_runs: row?.agentRuns ?? 0,
    direct_tasks: row?.directTasks ?? 0,
  };
}

export interface WorkspaceAnalysis {
  workspace: { id: string; name: string; slug: string; business_unit: string };
  period: Period;
  previous_period: Period;
  params: RoiParams;
  analysis: Analysis;
  previous_totals: Totals;
  /** Usefulness in the previous period, computed with the same assumptions. */
  previous_usefulness: Usefulness;
  /** Weekly (<=120 days) or monthly buckets, never before the first record, with a run-rate projection for a partial bucket. */
  trend: Trend;
  data: Awaited<ReturnType<typeof dataFreshness>> & { period_agent_runs: number; period_direct_tasks: number };
  provenance: { assumptions_updated_at: string | null; org_defaults_updated_at: string | null };
}

export async function analyzeWorkspace(db: DB, ws: Workspace, period: Period): Promise<WorkspaceAnalysis> {
  const key = cacheKey(['analysis', ws.id, period.from, period.to], ws.id);
  const cached = cache.get(key) as WorkspaceAnalysis | undefined;
  if (cached) return cached;

  const [defaults, own, data] = await Promise.all([loadOrgDefaults(db), loadAssumptions(db, ws.id), dataFreshness(db, ws.id)]);
  const params = resolveParams(orgDefaultsInput(defaults), own.params);
  const prev = previousPeriod(period);
  const inputs = await loadInputs(db, ws.id, prev.from, period.to);
  const current = computeResults(inputs.runs, inputs.direct, params, period);
  const previous = computeResults(inputs.runs, inputs.direct, params, prev);
  const prevAnalysis = analyzeResults(previous, params, prev);
  const firstDay = data.first_record_at?.slice(0, 10) ?? period.to;
  const range = { from: firstDay > prev.from ? firstDay : prev.from, to: period.to };
  const trend = range.from <= range.to ? trendBuckets(computeResults(inputs.runs, [], params, range).runs, params, period, range) : { granularity: 'week' as const, buckets: [] };

  const result: WorkspaceAnalysis = {
    workspace: { id: ws.id, name: ws.name, slug: ws.slug, business_unit: ws.businessUnit },
    period,
    previous_period: prev,
    params,
    analysis: analyzeResults(current, params, period),
    previous_totals: prevAnalysis.totals,
    previous_usefulness: prevAnalysis.usefulness,
    trend,
    data: { ...data, period_agent_runs: current.runs.length, period_direct_tasks: current.direct.length },
    provenance: { assumptions_updated_at: own.updatedAt?.toISOString() ?? null, org_defaults_updated_at: defaults?.updatedAt.toISOString() ?? null },
  };
  cache.set(key, result);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return result;
}
