import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { diffObjects, resolveParams, validateParams, type ModelParams } from '@agent-ledger/engine';
import { z } from 'zod';
import { memberships, roiModels, roiModelVersions, scenarios, users } from '../db/schema';
import { requireUser, type AuthUser } from '../context';
import { requireWorkspace, ROLE_RANK, workspaceRole } from '../authz';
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
const submitter = alias(users, 'submitter');
const submittedTo = alias(users, 'submitted_to');

async function listVersions(db: DB, modelId: string) {
  const rows = await db
    .select({
      v: roiModelVersions,
      author: { id: author.id, name: author.name },
      approver: { id: approver.id, name: approver.name },
      submitter: { id: submitter.id, name: submitter.name },
      submittedTo: { id: submittedTo.id, name: submittedTo.name },
    })
    .from(roiModelVersions)
    .leftJoin(author, eq(author.id, roiModelVersions.createdBy))
    .leftJoin(approver, eq(approver.id, roiModelVersions.approvedBy))
    .leftJoin(submitter, eq(submitter.id, roiModelVersions.submittedBy))
    .leftJoin(submittedTo, eq(submittedTo.id, roiModelVersions.submittedTo))
    .where(eq(roiModelVersions.modelId, modelId))
    .orderBy(desc(roiModelVersions.version));
  const editorIds = [...new Set(rows.flatMap((r) => r.v.editorIds ?? []))];
  const names = new Map(
    editorIds.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, editorIds))).map((u) => [u.id, u.name]) : [],
  );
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
    approval_note: r.v.approvalNote,
    edited_by: (r.v.editorIds ?? []).map((id) => ({ id, name: names.get(id) ?? 'Unknown user' })),
    awaiting_approval: r.v.status === 'draft' && !!r.v.submittedAt,
    submitted_at: r.v.submittedAt?.toISOString() ?? null,
    submitted_by: r.submitter?.id ? r.submitter : null,
    submitted_to: r.submittedTo?.id ? r.submittedTo : null,
    submit_note: r.v.submitNote,
  }));
}

/** Users who may approve drafts in a workspace: its admins plus every org admin. */
export async function approversFor(db: DB, workspaceId: string) {
  const rows = await db
    .select({ id: users.id, name: users.name, orgRole: users.orgRole, role: memberships.role })
    .from(users)
    .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.workspaceId, workspaceId)))
    .where(or(eq(users.orgRole, 'admin'), eq(memberships.role, 'admin')))
    .orderBy(asc(users.name));
  return rows.map((r) => ({ id: r.id, name: r.name, org_admin: r.orgRole === 'admin' }));
}

/** Four-eyes: the author and everyone who changed the draft's content may not approve it (org admins are exempt). */
function contributedTo(v: typeof roiModelVersions.$inferSelect, userId: string): boolean {
  return v.createdBy === userId || (v.editorIds ?? []).includes(userId);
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
      approvers: await approversFor(db, ws.id),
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
    const { ws } = await requireWorkspace(db, user, id, 'editor');
    const body = z.object({ params: modelParamsSchema, notes: z.string().trim().max(2000).default('') }).parse(req.body);
    checkParams(body.params);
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
    const { model, ws } = await versionContext(db, user, vid, 'editor');
    const body = z.object({ params: modelParamsSchema.optional(), notes: z.string().trim().max(2000).optional() }).parse(req.body);
    if (body.params) checkParams(body.params);
    await db.transaction(async (tx) => {
      // Lock the row and re-check its status inside the transaction so a concurrent
      // approve can never be followed by an edit of the now-approved version.
      const [version] = await tx.select().from(roiModelVersions).where(eq(roiModelVersions.id, vid)).for('update');
      if (!version) throw notFound('Model version');
      if (version.status !== 'draft') throw conflict(`v${version.version} is ${version.status}; only drafts can be edited`);
      const nextParams = body.params ?? version.params;
      const nextNotes = body.notes ?? version.notes;
      const { changes, diff } = flatDiff({ params: version.params, notes: version.notes }, { params: nextParams, notes: nextNotes });
      const paramChanges = changes.filter((c) => c.path.startsWith('params.'));
      const editors = version.editorIds ?? [];
      const nextEditors = paramChanges.length && !editors.includes(user.id) ? [...editors, user.id] : editors;
      const withdraw = paramChanges.length > 0 && !!version.submittedAt;
      const updated = await tx
        .update(roiModelVersions)
        .set({
          params: nextParams,
          notes: nextNotes,
          editorIds: nextEditors,
          ...(withdraw ? { submittedAt: null, submittedBy: null, submittedTo: null, submitNote: null } : {}),
        })
        .where(and(eq(roiModelVersions.id, vid), eq(roiModelVersions.status, 'draft')))
        .returning({ id: roiModelVersions.id });
      if (updated.length === 0) throw conflict(`v${version.version} is no longer a draft`);
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: vid,
        action: 'update',
        summary:
          (changes.length === 0
            ? `Saved draft v${version.version} (no changes)`
            : `Edited draft v${version.version}: ${changes
                .slice(0, 3)
                .map((c) => c.path.replace(/^params\./, ''))
                .join(', ')}${changes.length > 3 ? ` and ${changes.length - 3} more` : ''}`) + (withdraw ? ' (approval request withdrawn)' : ''),
        diff,
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  app.post('/model-versions/:vid/submit', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const { model, ws } = await versionContext(db, user, vid, 'editor');
    const body = z.object({ approver_id: z.string().uuid(), note: z.string().trim().max(2000).default('') }).parse(req.body);
    const target = (await approversFor(db, ws.id)).find((a) => a.id === body.approver_id);
    if (!target) throw badRequest('Choose a workspace admin or org admin as the approver');
    await db.transaction(async (tx) => {
      const [version] = await tx.select().from(roiModelVersions).where(eq(roiModelVersions.id, vid)).for('update');
      if (!version) throw notFound('Model version');
      if (version.status !== 'draft') throw conflict(`v${version.version} is ${version.status}; only drafts can be submitted`);
      if (contributedTo(version, target.id) && !target.org_admin) {
        throw badRequest(`${target.name} worked on this draft, so they cannot approve it. Choose someone else.`);
      }
      await tx
        .update(roiModelVersions)
        .set({ submittedAt: new Date(), submittedBy: user.id, submittedTo: target.id, submitNote: body.note || null })
        .where(eq(roiModelVersions.id, vid));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: vid,
        action: 'submit',
        summary: `Requested approval of draft v${version.version} from ${target.name}`,
        diff: {
          before: { awaiting_approval: !!version.submittedAt },
          after: { awaiting_approval: true, approver: target.name, ...(body.note ? { note: body.note } : {}) },
        },
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  app.post('/model-versions/:vid/withdraw', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const { model, ws } = await versionContext(db, user, vid, 'editor');
    await db.transaction(async (tx) => {
      const [version] = await tx.select().from(roiModelVersions).where(eq(roiModelVersions.id, vid)).for('update');
      if (!version) throw notFound('Model version');
      if (version.status !== 'draft' || !version.submittedAt) throw conflict(`v${version.version} is not awaiting approval`);
      await tx
        .update(roiModelVersions)
        .set({ submittedAt: null, submittedBy: null, submittedTo: null, submitNote: null })
        .where(eq(roiModelVersions.id, vid));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'model_version',
        entityId: vid,
        action: 'withdraw',
        summary: `Withdrew the approval request for draft v${version.version}`,
        diff: { before: { awaiting_approval: true }, after: { awaiting_approval: false } },
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  app.post('/model-versions/:vid/approve', async (req) => {
    const user = requireUser(req);
    const { vid } = z.object({ vid: z.string().uuid() }).parse(req.params);
    const { model, ws } = await versionContext(db, user, vid, 'admin');
    const body = z
      .object({ note: z.string().trim().min(1, 'Add an approval note: what you checked and why it is OK').max(2000) })
      .parse(req.body ?? {});
    await db.transaction(async (tx) => {
      // Serialize approvals per model (and against edits of this version) with row locks;
      // re-read the version inside the transaction.
      await tx.select({ id: roiModels.id }).from(roiModels).where(eq(roiModels.id, model.id)).for('update');
      const [version] = await tx.select().from(roiModelVersions).where(eq(roiModelVersions.id, vid)).for('update');
      if (!version) throw notFound('Model version');
      if (version.status !== 'draft') throw conflict(`v${version.version} is already ${version.status}`);
      if (user.orgRole !== 'admin' && contributedTo(version, user.id)) {
        throw forbidden(
          version.createdBy === user.id
            ? 'You authored this draft, so someone else must approve it (org admins are exempt)'
            : 'You edited this draft, so someone else must approve it (org admins are exempt)',
        );
      }
      const superseded = await tx
        .update(roiModelVersions)
        .set({ status: 'superseded' })
        .where(and(eq(roiModelVersions.modelId, model.id), eq(roiModelVersions.status, 'approved')))
        .returning({ id: roiModelVersions.id, version: roiModelVersions.version });
      const approved = await tx
        .update(roiModelVersions)
        .set({ status: 'approved', approvedBy: user.id, approvedAt: new Date(), approvalNote: body.note })
        .where(and(eq(roiModelVersions.id, vid), eq(roiModelVersions.status, 'draft')))
        .returning({ id: roiModelVersions.id });
      if (approved.length === 0) throw conflict(`v${version.version} is no longer a draft`);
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
        diff: { before: { status: 'draft' }, after: { status: 'approved', note: body.note } },
      });
    });
    invalidateWorkspace(ws.id);
    return (await listVersions(db, model.id)).find((v) => v.id === vid);
  });

  /** Drafts awaiting approval in every workspace the user can see (Overview banner, sidebar, Workspaces list). */
  app.get('/approvals', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select({ v: roiModelVersions, wsId: roiModels.workspaceId, to: { id: submittedTo.id, name: submittedTo.name }, by: { id: submitter.id, name: submitter.name } })
      .from(roiModelVersions)
      .innerJoin(roiModels, eq(roiModels.id, roiModelVersions.modelId))
      .leftJoin(submittedTo, eq(submittedTo.id, roiModelVersions.submittedTo))
      .leftJoin(submitter, eq(submitter.id, roiModelVersions.submittedBy))
      .where(and(eq(roiModelVersions.status, 'draft'), sql`${roiModelVersions.submittedAt} is not null`))
      .orderBy(asc(roiModelVersions.submittedAt));
    const items = [];
    for (const r of rows) {
      const role = await workspaceRole(db, user, r.wsId);
      if (!role) continue;
      const { ws } = await requireWorkspace(db, user, r.wsId, 'viewer');
      if (ws.archivedAt) continue;
      items.push({
        version_id: r.v.id,
        version: r.v.version,
        workspace: { id: ws.id, slug: ws.slug, name: ws.name },
        submitted_at: r.v.submittedAt!.toISOString(),
        submitted_by: r.by?.id ? r.by : null,
        submitted_to: r.to?.id ? r.to : null,
        note: r.v.submitNote,
        for_me: r.v.submittedTo === user.id,
        can_approve: role === 'admin' && (user.orgRole === 'admin' || !contributedTo(r.v, user.id)),
      });
    }
    return { items };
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
    const { ws } = await requireWorkspace(db, user, id, 'editor');
    const body = z.object({ name: z.string().trim().min(1).max(80), overrides: scenarioOverridesSchema }).parse(req.body);
    checkParams(body.overrides);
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
    const { scenario, ws } = await scenarioContext(db, user, sid);
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), overrides: scenarioOverridesSchema.optional() }).parse(req.body);
    if (body.overrides) checkParams(body.overrides);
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
