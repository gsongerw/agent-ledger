import { and, desc, eq, gte, isNull, lt, max, sql } from 'drizzle-orm';
import {
  addDays,
  analyzeResults,
  computeResults,
  computeScenario,
  previousPeriod,
  resolveParams,
  type AgentRunInput,
  type Analysis,
  type DirectTaskInput,
  type Period,
  type RoiParams,
  type Totals,
} from '@agent-ledger/engine';
import { z } from 'zod';
import type { DB } from '../db/client';
import { datasets, orgDefaults, records, roiModels, roiModelVersions, scenarios, type VersionStatus } from '../db/schema';
import { badRequest, notFound } from '../errors';
import type { Workspace } from '../authz';
import { isUuid } from '../authz';

const dayRe = /^\d{4}-\d{2}-\d{2}$/;

export const periodQuery = z.object({
  from: z.string().regex(dayRe, 'Use YYYY-MM-DD').optional(),
  to: z.string().regex(dayRe, 'Use YYYY-MM-DD').optional(),
});

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Default period: the last 90 days including today. */
export function parsePeriod(q: { from?: string; to?: string }): Period {
  const to = q.to ?? todayUtc();
  const from = q.from ?? addDays(to, -89);
  if (from > to) throw badRequest('"from" must be on or before "to"');
  return { from, to };
}

export async function latestOrgDefaults(db: DB) {
  const [row] = await db.select().from(orgDefaults).orderBy(desc(orgDefaults.version)).limit(1);
  return row ?? null;
}

export function orgDefaultsInput(row: Awaited<ReturnType<typeof latestOrgDefaults>>) {
  return row ? { labour_rates: row.labourRates, token_prices: row.tokenPrices } : null;
}

// ---------------------------------------------------------------------------
// Cache: keyed by (workspace, model version, scenario, period, org defaults
// version) and a per-workspace generation bumped on every write.
// ---------------------------------------------------------------------------
const generations = new Map<string, number>();
let globalGeneration = 0;
const cache = new Map<string, unknown>();
const CACHE_MAX = 300;

export function invalidateWorkspace(workspaceId: string): void {
  generations.set(workspaceId, (generations.get(workspaceId) ?? 0) + 1);
}
export function invalidateAll(): void {
  globalGeneration += 1;
  cache.clear();
}
function cacheKey(parts: (string | number | null | undefined)[], workspaceId: string): string {
  return [...parts, generations.get(workspaceId) ?? 0, globalGeneration].join('|');
}
function cacheGet<T>(key: string): T | undefined {
  const v = cache.get(key) as T | undefined;
  if (v !== undefined) {
    cache.delete(key);
    cache.set(key, v);
  }
  return v;
}
function cacheSet(key: string, v: unknown): void {
  cache.set(key, v);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

// ---------------------------------------------------------------------------

export type VersionRow = typeof roiModelVersions.$inferSelect;

export async function modelFor(db: DB, workspaceId: string) {
  const [m] = await db.select().from(roiModels).where(eq(roiModels.workspaceId, workspaceId));
  return m ?? null;
}

/** Resolves `approved` | `draft` (latest draft) | version id to a version row. */
export async function resolveVersion(db: DB, workspaceId: string, selector: string): Promise<VersionRow | null> {
  const model = await modelFor(db, workspaceId);
  if (!model) return null;
  if (selector === 'approved' || selector === 'draft') {
    const [v] = await db
      .select()
      .from(roiModelVersions)
      .where(and(eq(roiModelVersions.modelId, model.id), eq(roiModelVersions.status, selector as VersionStatus)))
      .orderBy(desc(roiModelVersions.version))
      .limit(1);
    return v ?? null;
  }
  if (!isUuid(selector)) throw badRequest('modelVersion must be "approved", "draft" or a version id');
  const [v] = await db
    .select()
    .from(roiModelVersions)
    .where(and(eq(roiModelVersions.modelId, model.id), eq(roiModelVersions.id, selector)));
  if (!v) throw notFound('Model version');
  return v;
}

export interface WorkspaceInputs {
  runs: (AgentRunInput & { id: string })[];
  direct: (DirectTaskInput & { id: string })[];
}

/** Loads analysis inputs for non-archived datasets in a workspace, records within [from, to]. */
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
        isNull(datasets.archivedAt),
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
      out.direct.push({
        id: r.id,
        occurred_at,
        task_category: r.taskCategory,
        duration_minutes: r.durationMinutes ?? 0,
        outcome: r.outcome,
      });
    }
  }
  return out;
}

export async function dataFreshness(db: DB, workspaceId: string) {
  const [row] = await db
    .select({
      lastRecordAt: max(records.occurredAt),
      agentRuns: sql<number>`count(*) filter (where ${datasets.kind} = 'agent_runs')`.mapWith(Number),
      directTasks: sql<number>`count(*) filter (where ${datasets.kind} = 'direct_tasks')`.mapWith(Number),
    })
    .from(records)
    .innerJoin(datasets, eq(datasets.id, records.datasetId))
    .where(and(eq(datasets.workspaceId, workspaceId), isNull(datasets.archivedAt)));
  const [upd] = await db
    .select({ lastUpdatedAt: max(datasets.updatedAt) })
    .from(datasets)
    .where(and(eq(datasets.workspaceId, workspaceId), isNull(datasets.archivedAt)));
  return {
    last_record_at: row?.lastRecordAt ? new Date(row.lastRecordAt).toISOString() : null,
    last_updated_at: upd?.lastUpdatedAt ? new Date(upd.lastUpdatedAt).toISOString() : null,
    agent_runs: row?.agentRuns ?? 0,
    direct_tasks: row?.directTasks ?? 0,
  };
}

export function versionSummary(v: VersionRow | null) {
  return v ? { id: v.id, version: v.version, status: v.status, approved_at: v.approvedAt?.toISOString() ?? null } : null;
}

export interface WorkspaceAnalysis {
  workspace: { id: string; name: string; slug: string };
  status: 'ok' | 'no_model';
  period: Period;
  previous_period: Period;
  model_version: ReturnType<typeof versionSummary>;
  scenario: { id: string; name: string } | null;
  org_defaults_version: number | null;
  params: RoiParams | null;
  analysis: Analysis | null;
  previous_totals: Totals | null;
  data: Awaited<ReturnType<typeof dataFreshness>>;
  computed_ms: number;
}

export async function analyzeWorkspace(
  db: DB,
  ws: Workspace,
  opts: { period: Period; versionSelector?: string; scenarioId?: string | null },
): Promise<WorkspaceAnalysis> {
  const started = performance.now();
  const selector = opts.versionSelector ?? 'approved';
  const version = await resolveVersion(db, ws.id, selector);
  const defaults = await latestOrgDefaults(db);
  const key = cacheKey(
    ['analysis', ws.id, version?.id ?? 'none', version?.status, opts.scenarioId ?? '', opts.period.from, opts.period.to, defaults?.version],
    ws.id,
  );
  const cached = cacheGet<WorkspaceAnalysis>(key);
  if (cached) return { ...cached, computed_ms: Math.round((performance.now() - started) * 10) / 10 };

  const prev = previousPeriod(opts.period);
  const data = await dataFreshness(db, ws.id);
  const base = {
    workspace: { id: ws.id, name: ws.name, slug: ws.slug },
    period: opts.period,
    previous_period: prev,
    org_defaults_version: defaults?.version ?? null,
    data,
  };

  if (!version) {
    const result: WorkspaceAnalysis = {
      ...base,
      status: 'no_model',
      model_version: null,
      scenario: null,
      params: null,
      analysis: null,
      previous_totals: null,
      computed_ms: 0,
    };
    cacheSet(key, result);
    return { ...result, computed_ms: Math.round((performance.now() - started) * 10) / 10 };
  }

  let params = resolveParams(orgDefaultsInput(defaults), version.params);
  let scenario: { id: string; name: string } | null = null;
  if (opts.scenarioId) {
    const [s] = await db.select().from(scenarios).where(eq(scenarios.id, opts.scenarioId));
    if (!s || s.modelId !== version.modelId) throw notFound('Scenario');
    params = computeScenario(params, s.overrides);
    scenario = { id: s.id, name: s.name };
  }

  const inputs = await loadInputs(db, ws.id, prev.from, opts.period.to);
  const current = computeResults(inputs.runs, inputs.direct, params, opts.period);
  const previous = computeResults(inputs.runs, inputs.direct, params, prev);
  const analysis = analyzeResults(current, params, opts.period);
  const previousAnalysis = analyzeResults(previous, params, prev);

  const result: WorkspaceAnalysis = {
    ...base,
    status: 'ok',
    model_version: versionSummary(version),
    scenario,
    params,
    analysis,
    previous_totals: previousAnalysis.totals,
    computed_ms: 0,
  };
  cacheSet(key, result);
  return { ...result, computed_ms: Math.round((performance.now() - started) * 10) / 10 };
}
