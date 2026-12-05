import type { FastifyInstance } from 'fastify';
import { asc, desc, eq, inArray, isNull, and } from 'drizzle-orm';
import { sumTotals, monthsInPeriod, previousPeriod, type ComparisonRow } from '@agent-ledger/engine';
import { z } from 'zod';
import { organizations, orgDefaults, users, workspaces, memberships } from '../db/schema';
import { requireUser } from '../context';
import { requireOrgAdmin } from '../authz';
import { audit, changedFields } from '../audit';
import { notFound } from '../errors';
import { analyzeWorkspace, invalidateAll, latestOrgDefaults, parsePeriod, periodQuery } from '../services/analysis';

const labourRate = z.object({
  key: z.string().trim().min(1).max(120),
  label: z.string().trim().max(120).default(''),
  loaded_hourly_usd: z.number().finite().min(0).max(10_000),
});
const tokenPrice = z.object({
  model: z.string().trim().min(1).max(120),
  input: z.number().finite().min(0).max(10_000),
  output: z.number().finite().min(0).max(10_000),
  cached_input: z.number().finite().min(0).max(10_000),
});
export const orgDefaultsBody = z
  .object({ labour_rates: z.array(labourRate).max(500), token_prices: z.array(tokenPrice).max(500) })
  .superRefine((v, ctx) => {
    if (!v.labour_rates.some((r) => r.key === 'default')) {
      ctx.addIssue({ code: 'custom', path: ['labour_rates'], message: 'A "default" labour rate is required' });
    }
    const keys = new Set<string>();
    v.labour_rates.forEach((r, i) => {
      if (keys.has(r.key)) ctx.addIssue({ code: 'custom', path: ['labour_rates', i, 'key'], message: `Duplicate rate "${r.key}"` });
      keys.add(r.key);
    });
    const models = new Set<string>();
    v.token_prices.forEach((p, i) => {
      if (models.has(p.model)) ctx.addIssue({ code: 'custom', path: ['token_prices', i, 'model'], message: `Duplicate model "${p.model}"` });
      models.add(p.model);
    });
  });

export async function orgRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/org', async (req) => {
    requireUser(req);
    const [org] = await db.select().from(organizations).limit(1);
    if (!org) throw notFound('Organization');
    return { id: org.id, name: org.name, created_at: org.createdAt.toISOString() };
  });

  app.patch('/org', async (req) => {
    const user = requireUser(req);
    requireOrgAdmin(user);
    const body = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    return db.transaction(async (tx) => {
      const [org] = await tx.select().from(organizations).limit(1);
      if (!org) throw notFound('Organization');
      const [updated] = await tx.update(organizations).set({ name: body.name }).where(eq(organizations.id, org.id)).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: null,
        entityType: 'organization',
        entityId: org.id,
        action: 'update',
        summary: `Renamed organization to "${body.name}"`,
        diff: changedFields({ name: org.name }, { name: body.name }),
      });
      return { id: updated!.id, name: updated!.name, created_at: updated!.createdAt.toISOString() };
    });
  });

  app.get('/org/defaults', async (req) => {
    requireUser(req);
    const row = await latestOrgDefaults(db);
    const history = await db
      .select({ id: orgDefaults.id, version: orgDefaults.version, updatedAt: orgDefaults.updatedAt, by: users.name })
      .from(orgDefaults)
      .leftJoin(users, eq(users.id, orgDefaults.updatedBy))
      .orderBy(desc(orgDefaults.version));
    let updatedByName: string | null = null;
    if (row?.updatedBy) {
      const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, row.updatedBy));
      updatedByName = u?.name ?? null;
    }
    return {
      version: row?.version ?? 0,
      labour_rates: row?.labourRates ?? [],
      token_prices: row?.tokenPrices ?? [],
      updated_by: updatedByName,
      updated_at: row?.updatedAt.toISOString() ?? null,
      history: history.map((h) => ({ id: h.id, version: h.version, updated_at: h.updatedAt.toISOString(), updated_by: h.by })),
    };
  });

  app.put('/org/defaults', async (req) => {
    const user = requireUser(req);
    requireOrgAdmin(user);
    const body = orgDefaultsBody.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(orgDefaults).orderBy(desc(orgDefaults.version)).limit(1).for('update');
      const version = (prev?.version ?? 0) + 1;
      const [row] = await tx
        .insert(orgDefaults)
        .values({ version, labourRates: body.labour_rates, tokenPrices: body.token_prices, updatedBy: user.id })
        .returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: null,
        entityType: 'org_defaults',
        entityId: row!.id,
        action: 'update',
        summary: `Published org defaults v${version}`,
        diff: {
          before: prev ? { labour_rates: prev.labourRates, token_prices: prev.tokenPrices } : null,
          after: { labour_rates: body.labour_rates, token_prices: body.token_prices },
        },
      });
      return row!;
    });
    invalidateAll();
    return {
      version: result.version,
      labour_rates: result.labourRates,
      token_prices: result.tokenPrices,
      updated_by: user.name,
      updated_at: result.updatedAt.toISOString(),
    };
  });

  app.get('/org/rollup', async (req) => {
    const user = requireUser(req);
    const period = parsePeriod(periodQuery.parse(req.query));
    let visible;
    if (user.orgRole === 'admin') {
      visible = await db.select().from(workspaces).where(isNull(workspaces.archivedAt)).orderBy(asc(workspaces.name));
    } else {
      const ids = (await db.select({ id: memberships.workspaceId }).from(memberships).where(eq(memberships.userId, user.id))).map(
        (m) => m.id,
      );
      visible = ids.length
        ? await db
            .select()
            .from(workspaces)
            .where(and(inArray(workspaces.id, ids), isNull(workspaces.archivedAt)))
            .orderBy(asc(workspaces.name))
        : [];
    }

    const rows = await Promise.all(visible.map((ws) => analyzeWorkspace(db, ws, { period, versionSelector: 'approved' })));
    const ok = rows.filter((r) => r.status === 'ok');
    const months = monthsInPeriod(period).reduce((s, m) => s + m.fraction, 0);
    const totals = sumTotals(
      ok.map((r) => r.analysis!.totals),
      months,
    );
    const prevPeriod = previousPeriod(period);
    const prevMonths = monthsInPeriod(prevPeriod).reduce((s, m) => s + m.fraction, 0);
    const previousTotals = sumTotals(
      ok.map((r) => r.previous_totals!),
      prevMonths,
    );
    const comparison: (ComparisonRow & { workspace_id: string; workspace_name: string })[] = [];
    for (const r of ok) {
      for (const c of r.analysis!.comparison) comparison.push({ ...c, workspace_id: r.workspace.id, workspace_name: r.workspace.name });
    }
    const byId = new Map(visible.map((w) => [w.id, w]));
    return {
      period,
      previous_period: prevPeriod,
      totals,
      previous_totals: previousTotals,
      included_workspaces: ok.length,
      workspaces: rows.map((r) => ({
        workspace: { ...r.workspace, business_unit: byId.get(r.workspace.id)?.businessUnit ?? '' },
        status: r.status === 'ok' ? 'ok' : 'no_approved_model',
        model_version: r.model_version,
        totals: r.analysis?.totals ?? null,
        previous_totals: r.previous_totals,
        warnings: r.analysis?.warnings ?? [],
        data: r.data,
      })),
      comparison,
    };
  });
}
