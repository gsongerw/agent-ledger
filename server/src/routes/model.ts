import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { diffObjects, resolveParams, validateParams, type ModelParams } from '@agent-ledger/engine';
import { z } from 'zod';
import { roiModels, roiModelVersions, scenarios, users } from '../db/schema';
import { requireUser, type AuthUser } from '../context';
import { requireWorkspace, ROLE_RANK } from '../authz';
import { audit } from '../audit';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { invalidateWorkspace, latestOrgDefaults, orgDefaultsInput } from '../services/analysis';
import type { DB } from '../db/client';

const nonNeg = z.number().finite().min(0).max(1_000_000);
const key = z.string().trim().min(1).max(120);
const tokenPrice = z.object({ input: nonNeg, output: nonNeg, cached_input: nonNeg }).strict();

export const modelParamsSchema = z
  .object({
    labour_rates: z.record(key, nonNeg).optional(),
    token_prices: z.record(key, tokenPrice).optional(),
    category_baselines: z.record(key, nonNeg).optional(),
    default_review_minutes: nonNeg.optional(),
    partial_credit: z.number().min(0).max(1).optional(),
    failure_rework_minutes: nonNeg.optional(),
    platform_cost_monthly: nonNeg.optional(),
    adoption_multiplier: z.number().min(0).max(100).optional(),
  })
  .strict();

export const scenarioOverridesSchema = modelParamsSchema
  .extend({
    labour_rate_multiplier: z.number().min(0).max(10).optional(),
    token_price_multiplier: z.number().min(0).max(10).optional(),
  })
  .strict();

function checkParams(p: ModelParams) {
  const issues = validateParams(p);
  if (issues.length) throw badRequest(`${issues[0]!.path}: ${issues[0]!.message}`, issues);
}

/** Flattens an engine diff into before/after maps keyed by dotted path (for audit events). */
export function flatDiff(before: unknown, after: unknown) {
  const changes = diffObjects(before, after);
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const c of changes) {
    b[c.path] = c.before ?? null;
    a[c.path] = c.after ?? null;
  }
  return { changes, diff: { before: b, after: a } };
}

const author = alias(users, 'author');
const approver = alias(users, 'approver');

async function listVersions(db: DB, modelId: string) {
  const rows = await db
    .select({ v: roiModelVersions, author: { id: author.id, name: author.name }, approver: { id: approver.id, name: approver.name } })
    .from(roiModelVersions)
    .leftJoin(author, eq(author.id, roiModelVersions.createdBy))
    .leftJoin(approver, eq(approver.id, roiModelVersions.approvedBy))
    .where(eq(roiModelVersions.modelId, modelId))
    .orderBy(desc(roiModelVersions.version));
  return rows.map((r) => ({
    id: r.v.id,
    version: r.v.version,
    status: r.v.status,
    params: r.v.params,
    notes: r.v.notes,
    created_by: r.author?.id ? r.author : null,
    created_at: r.v.createdAt.toISOString(),
    approved_by: r.approver?.id ? r.approver : null,
    approved_at: r.v.approvedAt?.toISOString() ?? null,
  }));
}

function serializeScenario(s: typeof scenarios.$inferSelect, createdBy?: { id: string; name: string } | null) {
  return {
    id: s.id,
    model_id: s.modelId,
    name: s.name,
    overrides: s.overrides,
    created_by: createdBy ?? null,
    created_at: s.createdAt.toISOString(),
  };
}

async function versionContext(db: DB, user: AuthUser, vid: string, min: 'viewer' | 'editor' | 'admin') {
  const [row] = await db
    .select({ v: roiModelVersions, m: roiModels })
    .from(roiModelVersions)
    .innerJoin(roiModels, eq(roiModels.id, roiModelVersions.modelId))
    .where(eq(roiModelVersions.id, vid));
  if (!row) throw notFound('Model version');
  const { ws, role } = await requireWorkspace(db, user, row.m.workspaceId, min);
  return { version: row.v, model: row.m, ws, role };
}

async function scenarioContext(db: DB, user: AuthUser, sid: string) {
  const [row] = await db
    .select({ s: scenarios, m: roiModels })
    .from(scenarios)
    .innerJoin(roiModels, eq(roiModels.id, scenarios.modelId))
    .where(eq(scenarios.id, sid));
  if (!row) throw notFound('Scenario');
  const { ws } = await requireWorkspace(db, user, row.m.workspaceId, 'editor');
  return { scenario: row.s, model: row.m, ws };
}

async function requireModel(db: DB, workspaceId: string) {
  const [m] = await db.select().from(roiModels).where(eq(roiModels.workspaceId, workspaceId));
  if (!m) throw notFound('ROI model');
  return m;
}

export async function modelRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/workspaces/:id/model', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws, role } = await requireWorkspace(db, user, id, 'viewer');
    const model = await requireModel(db, ws.id);
    const versions = await listVersions(db, model.id);
    const sc = await db
      .select({ s: scenarios, by: { id: users.id, name: users.name } })
      .from(scenarios)
      .leftJoin(users, eq(users.id, scenarios.createdBy))
      .where(eq(scenarios.modelId, model.id))
      .orderBy(asc(scenarios.createdAt));
    const defaults = await latestOrgDefaults(db);
    return {
      model: { id: model.id, name: model.name, workspace_id: ws.id },
      versions,
      approved_version_id: versions.find((v) => v.status === 'approved')?.id ?? null,
      scenarios: sc.map((r) => serializeScenario(r.s, r.by?.id ? r.by : null)),
      org_defaults: {
        version: defaults?.version ?? 0,
        labour_rates: defaults?.labourRates ?? [],
        token_prices: defaults?.tokenPrices ?? [],
      },
      permissions: {
        can_edit: ROLE_RANK[role] >= ROLE_RANK.editor && !ws.archivedAt,
        can_approve: role === 'admin' && !ws.archivedAt,
        can_self_approve: user.orgRole === 'admin',
      },
    };
  });

  app.post('/workspaces/:id/model/versions', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z.object({ params: modelParamsSchema, notes: z.string().trim().max(2000).default('') }).parse(req.body);
    checkParams(body.params);
    const { ws } = await requireWorkspace(db, user, id, 'editor');
    const model = await requireModel(db, ws.id);
    const created = await db.transaction(async (tx) => {
      const [last] = await tx
        .select({ version: roiModelVersions.version })
        .from(roiModelVersions)
        .where(eq(roiModelVersions.modelId, model.id))
        .orderBy(desc(roiModelVersions.version))
        .limit(1)
        .for('update');
      const version = (last?.version ?? 0) + 1;
      const [v] = await tx
        .insert(roiModelVersions)
        .values({ modelId: model.id, version, status: 'draft', params: body.params, notes: body.notes, createdBy: user.id })
        .returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: v!.id,
        action: 'create',
        summary: `Created draft v${version} of the ${ws.name} ROI model`,
        diff: { after: { version, status: 'draft', notes: body.notes, params: body.params } },
      });
      return v!;
    });
    invalidateWorkspace(ws.id);
    reply.status(201);
    return (await listVersions(db, model.id)).find((v) => v.id === created.id);
  });

  app.patch('/model-versions/:vid', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const body = z.object({ params: modelParamsSchema.optional(), notes: z.string().trim().max(2000).optional() }).parse(req.body);
    if (body.params) checkParams(body.params);
    const { version, model, ws } = await versionContext(db, user, vid, 'editor');
    if (version.status !== 'draft') throw conflict(`v${version.version} is ${version.status}; only drafts can be edited`);
    await db.transaction(async (tx) => {
      const nextParams = body.params ?? version.params;
      const nextNotes = body.notes ?? version.notes;
      await tx.update(roiModelVersions).set({ params: nextParams, notes: nextNotes }).where(eq(roiModelVersions.id, vid));
      const { changes, diff } = flatDiff({ params: version.params, notes: version.notes }, { params: nextParams, notes: nextNotes });
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: vid,
        action: 'update',
        summary:
          changes.length === 0
            ? `Saved draft v${version.version} (no changes)`
            : `Edited draft v${version.version}: ${changes
                .slice(0, 3)
                .map((c) => c.path.replace(/^params\./, ''))
                .join(', ')}${changes.length > 3 ? ` and ${changes.length - 3} more` : ''}`,
        diff,
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  app.post('/model-versions/:vid/approve', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const body = z.object({ notes: z.string().trim().max(2000).optional() }).optional().parse(req.body ?? undefined);
    const { version, model, ws } = await versionContext(db, user, vid, 'admin');
    if (version.status !== 'draft') throw conflict(`v${version.version} is already ${version.status}`);
    if (version.createdBy === user.id && user.orgRole !== 'admin') {
      throw forbidden('You authored this draft, so someone else must approve it (org admins are exempt)');
    }
    await db.transaction(async (tx) => {
      const superseded = await tx
        .update(roiModelVersions)
        .set({ status: 'superseded' })
        .where(and(eq(roiModelVersions.modelId, model.id), eq(roiModelVersions.status, 'approved')))
        .returning({ id: roiModelVersions.id, version: roiModelVersions.version });
      await tx
        .update(roiModelVersions)
        .set({ status: 'approved', approvedBy: user.id, approvedAt: new Date(), notes: body?.notes ?? version.notes })
        .where(eq(roiModelVersions.id, vid));
      for (const s of superseded) {
        await audit(tx, {
          actorUserId: user.id,
          workspaceId: ws.id,
          entityType: 'model_version',
          entityId: s.id,
          action: 'supersede',
          summary: `v${s.version} superseded by v${version.version}`,
          diff: { before: { status: 'approved' }, after: { status: 'superseded' } },
        });
      }
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: vid,
        action: 'approve',
        summary: `Approved v${version.version} of the ${ws.name} ROI model${superseded[0] ? ` (supersedes v${superseded[0].version})` : ''}`,
        diff: { before: { status: 'draft' }, after: { status: 'approved' } },
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  app.get('/model-versions/:vid/diff', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const { against } = z.object({ against: z.string().uuid() }).parse(req.query);
    const { version, model } = await versionContext(db, user, vid, 'viewer');
    const [other] = await db.select().from(roiModelVersions).where(eq(roiModelVersions.id, against));
    if (!other || other.modelId !== model.id) throw notFound('Comparison version');
    const defaults = orgDefaultsInput(await latestOrgDefaults(db));
    const from = resolveParams(defaults, other.params);
    const to = resolveParams(defaults, version.params);
    const summary = (v: typeof version) => ({ id: v.id, version: v.version, status: v.status, notes: v.notes });
    return {
      from: summary(other),
      to: summary(version),
      changes: diffObjects(from, to),
      stored_changes: diffObjects(other.params, version.params),
    };
  });

  // -------------------------------------------------------------- scenarios

  app.post('/workspaces/:id/model/scenarios', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z.object({ name: z.string().trim().min(1).max(80), overrides: scenarioOverridesSchema }).parse(req.body);
    checkParams(body.overrides);
    const { ws } = await requireWorkspace(db, user, id, 'editor');
    const model = await requireModel(db, ws.id);
    const created = await db.transaction(async (tx) => {
      const [s] = await tx.insert(scenarios).values({ modelId: model.id, name: body.name, overrides: body.overrides, createdBy: user.id }).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'scenario',
        entityId: s!.id,
        action: 'create',
        summary: `Created scenario "${body.name}"`,
        diff: { after: { name: body.name, overrides: body.overrides } },
      });
      return s!;
    });
    reply.status(201);
    return serializeScenario(created, { id: user.id, name: user.name });
  });

  app.patch('/scenarios/:sid', async (req) => {
    const user = requireUser(req);
    const { sid } = z.object({ sid: z.string().uuid() }).parse(req.params);
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), overrides: scenarioOverridesSchema.optional() }).parse(req.body);
    if (body.overrides) checkParams(body.overrides);
    const { scenario, ws } = await scenarioContext(db, user, sid);
    const updated = await db.transaction(async (tx) => {
      const next = { name: body.name ?? scenario.name, overrides: body.overrides ?? scenario.overrides };
      const [s] = await tx.update(scenarios).set(next).where(eq(scenarios.id, sid)).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'scenario',
        entityId: sid,
        action: 'update',
        summary: `Updated scenario "${next.name}"`,
        diff: flatDiff({ name: scenario.name, overrides: scenario.overrides }, next).diff,
      });
      return s!;
    });
    invalidateWorkspace(ws.id);
    return serializeScenario(updated);
  });

  app.delete('/scenarios/:sid', async (req) => {
    const user = requireUser(req);
    const { sid } = z.object({ sid: z.string().uuid() }).parse(req.params);
    const { scenario, ws } = await scenarioContext(db, user, sid);
    await db.transaction(async (tx) => {
      await tx.delete(scenarios).where(eq(scenarios.id, sid));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'scenario',
        entityId: sid,
        action: 'delete',
        summary: `Deleted scenario "${scenario.name}"`,
        diff: { before: { name: scenario.name, overrides: scenario.overrides }, after: null },
      });
    });
    invalidateWorkspace(ws.id);
    return { ok: true };
  });
}
