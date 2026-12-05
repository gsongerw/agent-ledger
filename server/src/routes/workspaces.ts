import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { auditEvents, datasets, memberships, organizations, records, roiModels, roiModelVersions, users, workspaces, type WorkspaceRole } from '../db/schema';
import { requireUser } from '../context';
import { requireOrgAdmin, requireWorkspace, type Workspace } from '../authz';
import { audit, changedFields } from '../audit';
import { badRequest, conflict, notFound } from '../errors';
import { pageList, pageQuery } from '../pagination';
import { analyzeWorkspace, invalidateWorkspace, parsePeriod } from '../services/analysis';
import type { DB, Executor } from '../db/client';

export function serializeWorkspace(w: Workspace) {
  return {
    id: w.id,
    name: w.name,
    slug: w.slug,
    description: w.description,
    business_unit: w.businessUnit,
    created_at: w.createdAt.toISOString(),
    archived_at: w.archivedAt?.toISOString() ?? null,
  };
}

export function slugify(s: string): string {
  const ascii = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  // Names in non-Latin scripts ("Ωmega", "財務") would lose letters or come out empty:
  // keep whatever ASCII survives and add a short random suffix so the URL stays unique and readable.
  const nonLatin = /\p{L}/u.test(s.replace(/\p{Script=Latin}/gu, ''));
  if (!nonLatin && ascii) return ascii;
  return `${ascii || 'ws'}-${randomBytes(4).toString('hex').slice(0, 6)}`;
}

const role = z.enum(['viewer', 'editor', 'admin']);

function nameFromEmail(e: string): string {
  return (e.split('@')[0] ?? e)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}
const email = z.string().trim().toLowerCase().email().max(254);

async function workspaceStats(db: DB, ids: string[]) {
  if (ids.length === 0) return new Map<string, { datasets: number; members: number; approved: number | null; draft: number | null }>();
  const ds = await db
    .select({ ws: datasets.workspaceId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(datasets)
    .where(and(inArray(datasets.workspaceId, ids), isNull(datasets.archivedAt)))
    .groupBy(datasets.workspaceId);
  const ms = await db
    .select({ ws: memberships.workspaceId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(memberships)
    .where(inArray(memberships.workspaceId, ids))
    .groupBy(memberships.workspaceId);
  const vs = await db
    .select({ ws: roiModels.workspaceId, status: roiModelVersions.status, version: sql<number>`max(${roiModelVersions.version})`.mapWith(Number) })
    .from(roiModelVersions)
    .innerJoin(roiModels, eq(roiModels.id, roiModelVersions.modelId))
    .where(inArray(roiModels.workspaceId, ids))
    .groupBy(roiModels.workspaceId, roiModelVersions.status);
  const out = new Map<string, { datasets: number; members: number; approved: number | null; draft: number | null }>();
  for (const id of ids) out.set(id, { datasets: 0, members: 0, approved: null, draft: null });
  for (const d of ds) out.get(d.ws)!.datasets = d.n;
  for (const m of ms) out.get(m.ws)!.members = m.n;
  for (const v of vs) {
    if (v.status === 'approved') out.get(v.ws)!.approved = v.version;
    if (v.status === 'draft') out.get(v.ws)!.draft = v.version;
  }
  return out;
}

/** Locks the workspace's admin memberships and refuses to remove or demote the last one. */
async function assertNotLastAdmin(tx: Executor, workspaceId: string) {
  const admins = await tx
    .select({ id: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, 'admin')))
    .for('update');
  if (admins.length <= 1) throw badRequest('A workspace needs at least one admin. Make someone else admin first.');
}

export interface SetupStep {
  key: 'admin' | 'agent_dataset' | 'agent_data' | 'direct_data' | 'draft' | 'approved';
  label: string;
  done: boolean;
  optional: boolean;
}

/** Workspace setup checklist, computed from real state (never stored). */
async function setupFor(db: DB, ids: string[]): Promise<Map<string, SetupStep[]>> {
  const out = new Map<string, SetupStep[]>();
  if (ids.length === 0) return out;
  const admins = await db
    .select({ ws: memberships.workspaceId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(memberships)
    .where(and(inArray(memberships.workspaceId, ids), eq(memberships.role, 'admin')))
    .groupBy(memberships.workspaceId);
  const ds = await db
    .select({
      ws: datasets.workspaceId,
      kind: datasets.kind,
      n: sql<number>`count(distinct ${datasets.id})`.mapWith(Number),
      records: sql<number>`count(${records.id})`.mapWith(Number),
    })
    .from(datasets)
    .leftJoin(records, eq(records.datasetId, datasets.id))
    .where(and(inArray(datasets.workspaceId, ids), isNull(datasets.archivedAt)))
    .groupBy(datasets.workspaceId, datasets.kind);
  const vs = await db
    .select({ ws: roiModels.workspaceId, status: roiModelVersions.status, n: sql<number>`count(*)`.mapWith(Number) })
    .from(roiModelVersions)
    .innerJoin(roiModels, eq(roiModels.id, roiModelVersions.modelId))
    .where(inArray(roiModels.workspaceId, ids))
    .groupBy(roiModels.workspaceId, roiModelVersions.status);
  for (const id of ids) {
    const agent = ds.find((d) => d.ws === id && d.kind === 'agent_runs');
    const direct = ds.find((d) => d.ws === id && d.kind === 'direct_tasks');
    const versions = vs.filter((v) => v.ws === id);
    out.set(id, [
      { key: 'admin', label: 'Add a workspace admin', done: admins.some((a) => a.ws === id && a.n > 0), optional: false },
      { key: 'agent_dataset', label: 'Create an agent-runs dataset', done: !!agent && agent.n > 0, optional: false },
      { key: 'agent_data', label: 'Upload and map agent runs', done: !!agent && agent.records > 0, optional: false },
      { key: 'direct_data', label: 'Add direct-task data to compare against', done: !!direct && direct.records > 0, optional: true },
      { key: 'draft', label: 'Draft an ROI model', done: versions.length > 0, optional: false },
      { key: 'approved', label: 'Approve the ROI model', done: versions.some((v) => v.status !== 'draft'), optional: false },
    ]);
  }
  return out;
}

async function lastActivity(db: DB, ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ ws: auditEvents.workspaceId, at: sql<string>`max(${auditEvents.at})` })
    .from(auditEvents)
    .where(inArray(auditEvents.workspaceId, ids))
    .groupBy(auditEvents.workspaceId);
  return new Map(rows.map((r) => [r.ws!, new Date(r.at).toISOString()]));
}

async function pendingApprovals(db: DB, ids: string[]) {
  if (ids.length === 0) return new Map<string, { version: number; submitted_to: string | null }>();
  const rows = await db
    .select({ ws: roiModels.workspaceId, version: roiModelVersions.version, to: users.name })
    .from(roiModelVersions)
    .innerJoin(roiModels, eq(roiModels.id, roiModelVersions.modelId))
    .leftJoin(users, eq(users.id, roiModelVersions.submittedTo))
    .where(and(inArray(roiModels.workspaceId, ids), eq(roiModelVersions.status, 'draft'), sql`${roiModelVersions.submittedAt} is not null`));
  return new Map(rows.map((r) => [r.ws, { version: r.version, submitted_to: r.to }]));
}

export async function workspaceRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/workspaces', async (req) => {
    const user = requireUser(req);
    const q = pageQuery.extend({ includeArchived: z.enum(['true', 'false', '1', '0']).optional() }).parse(req.query);
    const includeArchived = q.includeArchived === 'true' || q.includeArchived === '1';
    let rows: { w: Workspace; role: WorkspaceRole }[];
    if (user.orgRole === 'admin') {
      rows = (await db.select().from(workspaces).orderBy(asc(workspaces.name))).map((w) => ({ w, role: 'admin' as const }));
    } else {
      rows = await db
        .select({ w: workspaces, role: memberships.role })
        .from(memberships)
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(eq(memberships.userId, user.id))
        .orderBy(asc(workspaces.name));
    }
    if (!includeArchived) rows = rows.filter((r) => !r.w.archivedAt);
    const ids = rows.map((r) => r.w.id);
    const stats = await workspaceStats(db, ids);
    const setup = await setupFor(db, ids);
    const activity = await lastActivity(db, ids);
    const pending = await pendingApprovals(db, ids);
    const period = parsePeriod({});
    const nets = new Map<string, { net_usd: number; roi_ratio: number | null } | null>();
    for (const r of rows) {
      if (r.w.archivedAt) continue;
      const a = await analyzeWorkspace(db, r.w, { period, versionSelector: 'approved' });
      nets.set(r.w.id, a.analysis ? { net_usd: a.analysis.totals.net_usd, roi_ratio: a.analysis.totals.roi_ratio } : null);
    }
    return pageList(
      rows.map((r) => {
        const s = stats.get(r.w.id)!;
        const steps = setup.get(r.w.id)!;
        return {
          ...serializeWorkspace(r.w),
          role: r.role,
          dataset_count: s.datasets,
          member_count: s.members,
          approved_version: s.approved,
          draft_version: s.draft,
          setup: { done: steps.filter((x) => x.done).length, total: steps.length, steps },
          last_activity_at: activity.get(r.w.id) ?? null,
          pending_approval: pending.get(r.w.id) ?? null,
          last_90d: nets.get(r.w.id) ?? null,
        };
      }),
      q,
    );
  });

  app.post('/workspaces', async (req, reply) => {
    const user = requireUser(req);
    requireOrgAdmin(user);
    const body = z
      .object({
        name: z.string().trim().min(2).max(80),
        slug: z
          .string()
          .trim()
          .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes')
          .max(60)
          .optional(),
        description: z.string().trim().max(500).default(''),
        business_unit: z.string().trim().max(80).default(''),
        /** Optional first workspace admin (an existing user, or a new one invited by email). */
        admin_email: email.optional(),
      })
      .parse(req.body);
    const slug = body.slug ?? slugify(body.name);
    if (!slug) throw badRequest('Workspace name must contain letters or numbers');
    const created = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organizations).limit(1);
      if (!org) throw notFound('Organization');
      const [exists] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
      if (exists) throw conflict(`A workspace with the URL "${slug}" already exists`);
      const [ws] = await tx
        .insert(workspaces)
        .values({ orgId: org.id, name: body.name, slug, description: body.description, businessUnit: body.business_unit })
        .returning();
      const [model] = await tx.insert(roiModels).values({ workspaceId: ws!.id, name: 'Primary ROI model' }).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws!.id,
        entityType: 'workspace',
        entityId: ws!.id,
        action: 'create',
        summary: `Created workspace ${body.name}`,
        diff: { after: serializeWorkspace(ws!) },
      });
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws!.id,
        entityType: 'roi_model',
        entityId: model!.id,
        action: 'create',
        summary: `Created ROI model for ${body.name}`,
        diff: { after: { name: model!.name } },
      });
      if (body.admin_email) {
        let [admin] = await tx.select().from(users).where(eq(users.email, body.admin_email));
        if (!admin) {
          [admin] = await tx.insert(users).values({ email: body.admin_email, name: nameFromEmail(body.admin_email), orgRole: 'member' }).returning();
          await audit(tx, {
            actorUserId: user.id,
            workspaceId: ws!.id,
            entityType: 'user',
            entityId: admin!.id,
            action: 'create',
            summary: `Invited new user ${body.admin_email}`,
            diff: { after: { email: body.admin_email, name: admin!.name, org_role: 'member' } },
          });
        }
        await tx.insert(memberships).values({ workspaceId: ws!.id, userId: admin!.id, role: 'admin' });
        await audit(tx, {
          actorUserId: user.id,
          workspaceId: ws!.id,
          entityType: 'membership',
          entityId: admin!.id,
          action: 'create',
          summary: `Added ${admin!.name} to ${body.name} as admin`,
          diff: { after: { user: admin!.email, role: 'admin' } },
        });
      }
      return ws!;
    });
    reply.status(201);
    return { ...serializeWorkspace(created), role: 'admin' };
  });

  app.get('/workspaces/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws, role } = await requireWorkspace(db, user, id, 'viewer');
    const s = (await workspaceStats(db, [ws.id])).get(ws.id)!;
    const steps = (await setupFor(db, [ws.id])).get(ws.id)!;
    return {
      ...serializeWorkspace(ws),
      role,
      dataset_count: s.datasets,
      member_count: s.members,
      approved_version: s.approved,
      draft_version: s.draft,
      setup: { done: steps.filter((x) => x.done).length, total: steps.length, steps },
      pending_approval: (await pendingApprovals(db, [ws.id])).get(ws.id) ?? null,
    };
  });

  app.patch('/workspaces/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const body = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(500).optional(),
        business_unit: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(workspaces)
        .set({ name: body.name ?? ws.name, description: body.description ?? ws.description, businessUnit: body.business_unit ?? ws.businessUnit })
        .where(eq(workspaces.id, ws.id))
        .returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'workspace',
        entityId: ws.id,
        action: 'update',
        summary: `Updated workspace settings for ${u!.name}`,
        diff: changedFields(
          { name: ws.name, description: ws.description, business_unit: ws.businessUnit },
          { name: body.name, description: body.description, business_unit: body.business_unit },
        ),
      });
      return u!;
    });
    invalidateWorkspace(ws.id);
    return serializeWorkspace(updated);
  });

  app.post('/workspaces/:id/archive', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx.update(workspaces).set({ archivedAt: new Date() }).where(eq(workspaces.id, ws.id)).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'workspace',
        entityId: ws.id,
        action: 'archive',
        summary: `Archived workspace ${ws.name}`,
        diff: { before: { archived_at: null }, after: { archived_at: u!.archivedAt?.toISOString() } },
      });
      return u!;
    });
    invalidateWorkspace(ws.id);
    return serializeWorkspace(updated);
  });

  // ---------------------------------------------------------------- members

  app.get('/workspaces/:id/members', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'viewer');
    const q = pageQuery.parse(req.query);
    const rows = await db
      .select({ m: memberships, u: users })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, ws.id))
      .orderBy(asc(users.name));
    return pageList(
      rows.map((r) => ({
        user_id: r.u.id,
        name: r.u.name,
        email: r.u.email,
        org_role: r.u.orgRole,
        role: r.m.role,
        added_at: r.m.createdAt.toISOString(),
      })),
      q,
    );
  });

  /** Org users who are not yet members (for the add-member combobox). Workspace admins only. */
  app.get('/workspaces/:id/member-candidates', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const rows = await db
      .select({ id: users.id, name: users.name, email: users.email, member: memberships.userId })
      .from(users)
      .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.workspaceId, ws.id)))
      .orderBy(asc(users.name));
    return { items: rows.filter((r) => !r.member).map((r) => ({ id: r.id, name: r.name, email: r.email })) };
  });

  app.post('/workspaces/:id/members', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const body = z.object({ email, role, name: z.string().trim().min(1).max(120).optional() }).parse(req.body);
    const result = await db.transaction(async (tx) => {
      let [target] = await tx.select().from(users).where(eq(users.email, body.email));
      if (!target) {
        const name = body.name ?? nameFromEmail(body.email);
        [target] = await tx.insert(users).values({ email: body.email, name, orgRole: 'member' }).returning();
        await audit(tx, {
          actorUserId: user.id,
          workspaceId: ws.id,
          entityType: 'user',
          entityId: target!.id,
          action: 'create',
          summary: `Invited new user ${body.email}`,
          diff: { after: { email: body.email, name, org_role: 'member' } },
        });
      }
      const [existing] = await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, target!.id)));
      if (existing) throw conflict(`${target!.name} is already a member of ${ws.name}`);
      await tx.insert(memberships).values({ workspaceId: ws.id, userId: target!.id, role: body.role });
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'membership',
        entityId: target!.id,
        action: 'create',
        summary: `Added ${target!.name} to ${ws.name} as ${body.role}`,
        diff: { after: { user: target!.email, role: body.role } },
      });
      return target!;
    });
    reply.status(201);
    return { user_id: result.id, name: result.name, email: result.email, org_role: result.orgRole, role: body.role };
  });

  app.patch('/workspaces/:id/members/:userId', async (req) => {
    const user = requireUser(req);
    const { id, userId } = z.object({ id: z.string().min(1), userId: z.string().uuid() }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const body = z.object({ role }).parse(req.body);
    return db.transaction(async (tx) => {
      const [m] = await tx
        .select({ m: memberships, u: users })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, userId)));
      if (!m) throw notFound('Membership');
      if (m.m.role === 'admin' && body.role !== 'admin') await assertNotLastAdmin(tx, ws.id);
      await tx
        .update(memberships)
        .set({ role: body.role })
        .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, userId)));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'membership',
        entityId: userId,
        action: 'update',
        summary: `Changed ${m.u.name}'s role in ${ws.name} from ${m.m.role} to ${body.role}`,
        diff: { before: { user: m.u.email, role: m.m.role }, after: { user: m.u.email, role: body.role } },
      });
      return { user_id: userId, name: m.u.name, email: m.u.email, org_role: m.u.orgRole, role: body.role };
    });
  });

  app.delete('/workspaces/:id/members/:userId', async (req) => {
    const user = requireUser(req);
    const { id, userId } = z.object({ id: z.string().min(1), userId: z.string().uuid() }).parse(req.params);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    await db.transaction(async (tx) => {
      const [m] = await tx
        .select({ m: memberships, u: users })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, userId)));
      if (!m) throw notFound('Membership');
      if (m.m.role === 'admin') await assertNotLastAdmin(tx, ws.id);
      await tx.delete(memberships).where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, userId)));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'membership',
        entityId: userId,
        action: 'delete',
        summary: `Removed ${m.u.name} from ${ws.name}`,
        diff: { before: { user: m.u.email, role: m.m.role }, after: null },
      });
    });
    return { ok: true };
  });
}
