import type { FastifyInstance } from 'fastify';
import { asc, eq, sql } from 'drizzle-orm';
import { addDays, median, validateParams, type ModelParams } from '@agent-ledger/engine';
import { z } from 'zod';
import { assumptions, datasets, orgDefaults, records } from '../db/schema';
import { badRequest } from '../errors';
import { findWorkspace } from '../lookup';
import { invalidateAll, invalidateWorkspace, loadAssumptions, loadOrgDefaults, workspaceParams } from '../services/analysis';
import { logActivity } from '../services/activity';

const money = z.number().finite().min(0).max(10_000);
const tokenPrice = z.object({ input: money, output: money, cached_input: money });
const paramsBody = z
  .object({
    labour_rates: z.record(z.string().min(1).max(200), money).optional(),
    token_prices: z.record(z.string().min(1).max(200), tokenPrice).optional(),
    category_baselines: z.record(z.string().min(1).max(200), z.number().finite().min(0).max(100_000)).optional(),
    default_review_minutes: z.number().finite().min(0).max(10_000).optional(),
    partial_credit: z.number().finite().min(0).max(1).optional(),
    failure_rework_minutes: z.number().finite().min(0).max(10_000).optional(),
    platform_cost_monthly: z.number().finite().min(0).max(100_000_000).optional(),
  })
  .strict();

const labourRate = z.object({ key: z.string().trim().min(1).max(120), label: z.string().trim().max(120).default(''), loaded_hourly_usd: money });
const priceRow = z.object({ model: z.string().trim().min(1).max(120), input: money, output: money, cached_input: money });
const orgDefaultsBody = z
  .object({ labour_rates: z.array(labourRate).max(500), token_prices: z.array(priceRow).max(500) })
  .refine((v) => v.labour_rates.some((r) => r.key === 'default'), { message: 'A "default" labour rate is required', path: ['labour_rates'] });

const SCALAR_LABEL: Record<string, [string, string]> = {
  default_review_minutes: ['review time', ' min'],
  partial_credit: ['value of a partial result', ''],
  failure_rework_minutes: ['rework per failure', ' min'],
  platform_cost_monthly: ['platform cost', ' $/month'],
};

/** "review time 2 → 3 min; baseline for Leave request set to 15 min" */
export function describeChanges(before: ModelParams, after: ModelParams): string {
  const parts: string[] = [];
  for (const [k, [label, unit]] of Object.entries(SCALAR_LABEL)) {
    const b = before[k as keyof ModelParams] as number | undefined;
    const a = after[k as keyof ModelParams] as number | undefined;
    if (b !== a) parts.push(a === undefined ? `${label} reset to the default` : `${label} ${b ?? 'default'} → ${a}${unit}`);
  }
  const maps: [keyof ModelParams, string, string][] = [
    ['category_baselines', 'baseline for', ' min'],
    ['labour_rates', 'labour rate for', ' $/h'],
  ];
  for (const [k, label, unit] of maps) {
    const b = (before[k] ?? {}) as Record<string, number>;
    const a = (after[k] ?? {}) as Record<string, number>;
    for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
      if (b[key] === a[key]) continue;
      parts.push(a[key] === undefined ? `${label} ${key} removed` : `${label} ${key} set to ${a[key]}${unit}`);
    }
  }
  const pb = before.token_prices ?? {};
  const pa = after.token_prices ?? {};
  for (const m of new Set([...Object.keys(pb), ...Object.keys(pa)])) {
    if (JSON.stringify(pb[m]) !== JSON.stringify(pa[m])) parts.push(pa[m] ? `token price for ${m} changed` : `token price for ${m} removed`);
  }
  return parts.length ? parts.slice(0, 4).join('; ') + (parts.length > 4 ? `; and ${parts.length - 4} more` : '') : 'no changes';
}

function clean(p: ModelParams): ModelParams {
  const out: ModelParams = { ...p };
  for (const k of ['labour_rates', 'token_prices', 'category_baselines'] as const) {
    if (out[k] && Object.keys(out[k]!).length === 0) delete out[k];
  }
  return out;
}

export async function assumptionRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  /** The workspace's own values, what they resolve to, the inherited org defaults, and what the data contains. */
  app.get('/workspaces/:id/assumptions', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const ws = await findWorkspace(db, id);
    const [own, defaults, resolved] = await Promise.all([loadAssumptions(db, ws.id), loadOrgDefaults(db), workspaceParams(db, ws.id)]);
    // Counts cover the app's default period (the last 90 days, ending today UTC); every category is listed.
    const period = defaultPeriod();
    const inPeriod = sql`${records.occurredAt} >= ${`${period.from}T00:00:00Z`}::timestamptz and ${records.occurredAt} < ${`${addDays(period.to, 1)}T00:00:00Z`}::timestamptz`;
    const cats = await db
      .select({
        category: records.taskCategory,
        agent: sql<number>`count(*) filter (where ${datasets.kind} = 'agent_runs' and ${inPeriod})`.mapWith(Number),
        agentNoBaseline: sql<number>`count(*) filter (where ${datasets.kind} = 'agent_runs' and ${records.humanBaselineMinutes} is null and ${inPeriod})`.mapWith(Number),
        direct: sql<number>`count(*) filter (where ${datasets.kind} = 'direct_tasks' and ${inPeriod})`.mapWith(Number),
      })
      .from(records)
      .innerJoin(datasets, eq(datasets.id, records.datasetId))
      .where(eq(datasets.workspaceId, ws.id))
      .groupBy(records.taskCategory)
      .orderBy(asc(records.taskCategory));
    const models = await db
      .select({ model: records.model, n: sql<number>`count(*)`.mapWith(Number) })
      .from(records)
      .innerJoin(datasets, eq(datasets.id, records.datasetId))
      .where(eq(datasets.workspaceId, ws.id))
      .groupBy(records.model)
      .orderBy(asc(records.model));
    const medians = await directMedians(ws.id, period);
    return {
      workspace: { id: ws.id, name: ws.name, slug: ws.slug },
      period,
      params: own.params,
      resolved,
      updated_at: own.updatedAt?.toISOString() ?? null,
      org_defaults: { labour_rates: defaults?.labourRates ?? [], token_prices: defaults?.tokenPrices ?? [] },
      categories: cats.map((c) => ({
        name: c.category,
        agent_runs: c.agent,
        agent_runs_without_record_baseline: c.agentNoBaseline,
        direct_tasks: c.direct,
        direct_median_minutes: medians.get(c.category) ?? null,
      })),
      models: models.filter((m) => m.model).map((m) => ({ name: m.model!, records: m.n })),
    };
  });

  /** The app's default period: the last 90 days, ending today (UTC). */
  function defaultPeriod() {
    const to = new Date().toISOString().slice(0, 10);
    return { from: addDays(to, -89), to };
  }

  /** Median direct-task minutes per category, over the given period when there is one. */
  async function directMedians(workspaceId: string, period?: { from: string; to: string }): Promise<Map<string, number>> {
    const within = period
      ? sql` and ${records.occurredAt} >= ${`${period.from}T00:00:00Z`}::timestamptz and ${records.occurredAt} < ${`${addDays(period.to, 1)}T00:00:00Z`}::timestamptz`
      : sql``;
    const rows = await db
      .select({ category: records.taskCategory, minutes: records.durationMinutes })
      .from(records)
      .innerJoin(datasets, eq(datasets.id, records.datasetId))
      .where(sql`${datasets.workspaceId} = ${workspaceId} and ${datasets.kind} = 'direct_tasks' and ${records.durationMinutes} is not null${within}`);
    const by = new Map<string, number[]>();
    for (const r of rows) by.set(r.category, [...(by.get(r.category) ?? []), r.minutes!]);
    return new Map([...by].map(([k, v]) => [k, Math.round(median(v)! * 10) / 10]));
  }

  async function save(workspaceId: string, wsName: string, params: ModelParams, summary?: string) {
    const issues = validateParams(params);
    if (issues.length) throw badRequest(`${issues[0]!.path}: ${issues[0]!.message}`, { issues });
    const before = (await loadAssumptions(db, workspaceId)).params;
    const next = clean(params);
    await db
      .insert(assumptions)
      .values({ workspaceId, params: next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: assumptions.workspaceId, set: { params: next, updatedAt: new Date() } });
    invalidateWorkspace(workspaceId);
    logActivity({ workspace: wsName, kind: 'assumptions', summary: summary ?? `Updated ROI assumptions: ${describeChanges(before, next)}` });
    return next;
  }

  /** Replaces the workspace's assumptions. Takes effect immediately (there are no drafts or approvals). */
  app.put('/workspaces/:id/assumptions', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const body = z.object({ params: paramsBody }).parse(req.body);
    const ws = await findWorkspace(db, id);
    const params = await save(ws.id, ws.name, body.params);
    return { params, resolved: await workspaceParams(db, ws.id) };
  });

  /**
   * One-click fix for "no baseline": sets a category baseline, by default the median
   * duration of the workspace's direct tasks in that category.
   */
  app.post('/workspaces/:id/assumptions/baseline', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const body = z
      .object({
        category: z.string().trim().min(1).max(200),
        minutes: z.number().finite().min(0).max(100_000).optional(),
        /** The client passes the median it displayed (for its selected period) with this flag set. */
        from_median: z.boolean().optional(),
      })
      .parse(req.body);
    const ws = await findWorkspace(db, id);
    let minutes = body.minutes;
    let source = body.from_median ? ' (median of direct tasks)' : '';
    if (minutes === undefined) {
      const m = (await directMedians(ws.id, defaultPeriod())).get(body.category);
      if (m === undefined) throw badRequest(`There are no direct tasks in "${body.category}" to take a median from. Enter a baseline instead.`);
      minutes = m;
      source = ' (median of direct tasks)';
    }
    const own = (await loadAssumptions(db, ws.id)).params;
    const params = await save(
      ws.id,
      ws.name,
      { ...own, category_baselines: { ...(own.category_baselines ?? {}), [body.category]: minutes } },
      `Set the baseline for ${body.category} to ${minutes} min${source}`,
    );
    return { params, minutes };
  });

  app.get('/org-defaults', async () => {
    const row = await loadOrgDefaults(db);
    return { labour_rates: row?.labourRates ?? [], token_prices: row?.tokenPrices ?? [], updated_at: row?.updatedAt.toISOString() ?? null };
  });

  /** The single org-wide defaults record every workspace inherits from. */
  app.put('/org-defaults', async (req) => {
    const body = orgDefaultsBody.parse(req.body);
    const [row] = await db
      .insert(orgDefaults)
      .values({ id: 1, labourRates: body.labour_rates, tokenPrices: body.token_prices, updatedAt: new Date() })
      .onConflictDoUpdate({ target: orgDefaults.id, set: { labourRates: body.labour_rates, tokenPrices: body.token_prices, updatedAt: new Date() } })
      .returning();
    invalidateAll();
    logActivity({ workspace: null, kind: 'assumptions', summary: 'Updated org defaults (labour rates and token prices)' });
    return { labour_rates: row!.labourRates, token_prices: row!.tokenPrices, updated_at: row!.updatedAt.toISOString() };
  });
}
