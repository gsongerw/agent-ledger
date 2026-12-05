import { and, eq, gte, ilike, inArray, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { addDays, resolveParams, UNKNOWN_MODEL_PRICE_KEY } from '@agent-ledger/engine';
import { z } from 'zod';
import type { DB } from '../db/client';
import { records } from '../db/schema';
import { isoDay } from '../validation';
import { badRequest } from '../errors';
import { latestOrgDefaults, orgDefaultsInput, resolveVersion } from './analysis';

export const ISSUES = ['missing_baseline', 'unpriced_model', 'failed', 'any'] as const;
export type Issue = (typeof ISSUES)[number];

/** Filters shared by the records grid, CSV export and "all matching" bulk actions. */
export const recordFilterQuery = z.object({
  category: z.string().max(200).optional(),
  outcome: z.enum(['success', 'partial', 'failed']).optional(),
  model: z.string().max(200).optional(),
  q: z.string().max(200).optional(),
  issue: z.enum(ISSUES).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  /** Model version the issue flags are computed against: approved (default), draft or a version id. */
  version: z.string().max(60).optional(),
  /** Alternative compact filter: `field:value,field:value` for category/outcome/model. */
  filter: z.string().max(500).optional(),
});
export type RecordFilter = z.infer<typeof recordFilterQuery>;

export interface IssueContext {
  /** Categories that have a category baseline in the model version. */
  baselineCategories: string[];
  /** Models with a token price (org defaults + version overrides). */
  pricedModels: string[];
  /** An "unknown" fallback price exists, so no model is unpriced. */
  hasFallback: boolean;
  version: number | null;
}

/** What "missing baseline" and "unpriced model" mean for a workspace, from its (approved) model version. */
export async function issueContext(db: DB, workspaceId: string, selector = 'approved'): Promise<IssueContext> {
  let version = await resolveVersion(db, workspaceId, selector);
  if (!version && selector === 'approved') version = await resolveVersion(db, workspaceId, 'draft');
  const params = resolveParams(orgDefaultsInput(await latestOrgDefaults(db)), version?.params ?? null);
  return {
    baselineCategories: Object.keys(params.category_baselines),
    pricedModels: Object.keys(params.token_prices).filter((m) => m !== UNKNOWN_MODEL_PRICE_KEY),
    hasFallback: !!params.token_prices[UNKNOWN_MODEL_PRICE_KEY],
    version: version?.version ?? null,
  };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

function missingBaseline(ctx: IssueContext): SQL {
  return ctx.baselineCategories.length
    ? and(isNull(records.humanBaselineMinutes), notInArray(records.taskCategory, ctx.baselineCategories))!
    : isNull(records.humanBaselineMinutes);
}
function unpricedModel(ctx: IssueContext): SQL {
  if (ctx.hasFallback) return sql`false`;
  return ctx.pricedModels.length ? or(isNull(records.model), notInArray(records.model, ctx.pricedModels))! : sql`true`;
}

export function recordConditions(datasetId: string, q: RecordFilter, ctx: IssueContext | null, kind: 'agent_runs' | 'direct_tasks'): SQL[] {
  const filters: Record<string, string | undefined> = { category: q.category, outcome: q.outcome, model: q.model };
  if (q.filter) {
    for (const part of q.filter.split(',')) {
      const [k, ...rest] = part.split(':');
      if (k && ['category', 'outcome', 'model'].includes(k)) filters[k] = rest.join(':');
    }
  }
  if (filters.outcome && !['success', 'partial', 'failed'].includes(filters.outcome)) throw badRequest('outcome must be success, partial or failed');
  const conds: SQL[] = [eq(records.datasetId, datasetId)];
  if (filters.category) conds.push(eq(records.taskCategory, filters.category));
  if (filters.outcome) conds.push(eq(records.outcome, filters.outcome as 'success'));
  if (filters.model) conds.push(eq(records.model, filters.model));
  if (q.from) conds.push(gte(records.occurredAt, new Date(`${q.from}T00:00:00Z`)));
  if (q.to) conds.push(lt(records.occurredAt, new Date(`${addDays(q.to, 1)}T00:00:00Z`)));
  if (q.from && q.to && q.from > q.to) throw badRequest('"from" must be on or before "to"');
  if (q.q?.trim()) {
    const term = `%${escapeLike(q.q.trim())}%`;
    conds.push(or(ilike(records.taskRef, term), ilike(records.actor, term), ilike(records.taskCategory, term), ilike(records.model, term))!);
  }
  if (q.issue) {
    const agent = kind === 'agent_runs' && ctx;
    const parts: Record<Exclude<Issue, 'any'>, SQL> = {
      missing_baseline: agent ? missingBaseline(ctx) : sql`false`,
      unpriced_model: agent ? unpricedModel(ctx) : sql`false`,
      failed: eq(records.outcome, 'failed'),
    };
    conds.push(q.issue === 'any' ? or(parts.missing_baseline, parts.unpriced_model, parts.failed)! : parts[q.issue]);
  }
  return conds;
}

/** Per-record issue flags for the grid's warning cells. */
export function recordIssues(
  r: { humanBaselineMinutes: number | null; taskCategory: string; model: string | null; outcome: string },
  ctx: IssueContext | null,
  kind: 'agent_runs' | 'direct_tasks',
): Exclude<Issue, 'any'>[] {
  const out: Exclude<Issue, 'any'>[] = [];
  if (kind === 'agent_runs' && ctx) {
    if (r.humanBaselineMinutes === null && !ctx.baselineCategories.includes(r.taskCategory)) out.push('missing_baseline');
    if (!ctx.hasFallback && (!r.model || !ctx.pricedModels.includes(r.model))) out.push('unpriced_model');
  }
  if (r.outcome === 'failed') out.push('failed');
  return out;
}

export { inArray };
