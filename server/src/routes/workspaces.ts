import type { FastifyInstance } from 'fastify';
import { asc, count, eq, sql } from 'drizzle-orm';
import { monthsInPeriod, previousPeriod, sumTotals, usefulnessShare, type ComparisonRow, type Usefulness } from '@agent-ledger/engine';
import { z } from 'zod';
import { datasets, records, workspaces } from '../db/schema';
import { findWorkspace, type Workspace } from '../lookup';
import { analyzeWorkspace, parsePeriod, periodQuery } from '../services/analysis';

export function serializeWorkspace(w: Workspace) {
  return { id: w.id, name: w.name, slug: w.slug, description: w.description, business_unit: w.businessUnit, created_at: w.createdAt.toISOString() };
}

export async function workspaceRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/workspaces', async () => {
    const rows = await db.select().from(workspaces).orderBy(asc(workspaces.name));
    const ds = await db
      .select({ ws: datasets.workspaceId, n: count() })
      .from(datasets)
      .groupBy(datasets.workspaceId);
    const recs = await db
      .select({ ws: datasets.workspaceId, n: sql<number>`count(${records.id})`.mapWith(Number) })
      .from(datasets)
      .leftJoin(records, eq(records.datasetId, datasets.id))
      .groupBy(datasets.workspaceId);
    return {
      items: rows.map((w) => ({
        ...serializeWorkspace(w),
        dataset_count: ds.find((d) => d.ws === w.id)?.n ?? 0,
        record_count: recs.find((r) => r.ws === w.id)?.n ?? 0,
      })),
    };
  });

  app.get('/workspaces/:id', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    return serializeWorkspace(await findWorkspace(db, id));
  });

  /** Share of runs in Useful categories across workspaces (null without runs). */
  const shareOf = (us: Usefulness[]) => {
    const total = us.reduce((s, u) => s + u.total_runs, 0);
    return total > 0 ? us.reduce((s, u) => s + u.useful_runs, 0) / total : null;
  };

  /** Org overview: every workspace's analysis for the period, summed, plus the agent-vs-direct rows of all of them. */
  app.get('/overview', async (req) => {
    const period = parsePeriod(periodQuery.parse(req.query));
    const all = await db.select().from(workspaces).orderBy(asc(workspaces.name));
    const rows = await Promise.all(all.map((ws) => analyzeWorkspace(db, ws, period)));
    const months = monthsInPeriod(period).reduce((s, m) => s + m.fraction, 0);
    const prev = previousPeriod(period);
    const prevMonths = monthsInPeriod(prev).reduce((s, m) => s + m.fraction, 0);
    const totals = sumTotals(
      rows.map((r) => r.analysis.totals),
      months,
    );
    const comparison: (ComparisonRow & { workspace_id: string; workspace_name: string; workspace_slug: string })[] = rows.flatMap((r) =>
      r.analysis.comparison.map((c) => ({ ...c, workspace_id: r.workspace.id, workspace_name: r.workspace.name, workspace_slug: r.workspace.slug })),
    );
    return {
      period,
      previous_period: prev,
      totals,
      previous_totals: sumTotals(
        rows.map((r) => r.previous_totals),
        prevMonths,
      ),
      usefulness: usefulnessShare(comparison, totals.runs),
      previous_usefulness_share: shareOf(rows.map((r) => r.previous_usefulness)),
      workspaces: rows.map((r) => ({
        workspace: r.workspace,
        totals: r.analysis.totals,
        previous_totals: r.previous_totals,
        usefulness: r.analysis.usefulness,
        previous_usefulness: r.previous_usefulness,
        warnings: r.analysis.warnings,
        data: r.data,
      })),
      comparison,
    };
  });
}
