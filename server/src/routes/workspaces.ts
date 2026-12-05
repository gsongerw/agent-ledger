import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { datasets, memberships, organizations, roiModels, roiModelVersions, users, workspaces, type WorkspaceRole } from '../db/schema';
import { requireUser } from '../context';
import { requireOrgAdmin, requireWorkspace, type Workspace } from '../authz';
import { audit, changedFields } from '../audit';
import { badRequest, conflict, notFound } from '../errors';
import { pageList, pageQuery } from '../pagination';
import { invalidateWorkspace } from '../services/analysis';
import type { DB } from '../db/client';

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
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

const role = z.enum(['viewer', 'editor', 'admin']);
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
    const stats = await workspaceStats(
      db,
      rows.map((r) => r.w.id),
    );
    return pageList(
      rows.map((r) => {
        const s = stats.get(r.w.id)!;
        return {
          ...serializeWorkspace(r.w),
          role: r.role,
          dataset_count: s.datasets,
          member_count: s.members,
          approved_version: s.approved,
          draft_version: s.draft,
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
    return {
      ...serializeWorkspace(ws),
      role,
      dataset_count: s.datasets,
      member_count: s.members,
      approved_version: s.approved,
      draft_version: s.draft,
    };
  });

  app.patch('/workspaces/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(500).optional(),
        business_unit: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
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

  app.post('/workspaces/:id/members', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z.object({ email, role, name: z.string().trim().min(1).max(120).optional() }).parse(req.body);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    const result = await db.transaction(async (tx) => {
      let [target] = await tx.select().from(users).where(eq(users.email, body.email));
      if (!target) {
        const name =
          body.name ??
          (body.email.split('@')[0] ?? body.email)
            .split(/[._-]+/)
            .filter(Boolean)
            .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
            .join(' ');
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
    const body = z.object({ role }).parse(req.body);
    const { ws } = await requireWorkspace(db, user, id, 'admin');
    return db.transaction(async (tx) => {
      const [m] = await tx
        .select({ m: memberships, u: users })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.userId, userId)));
      if (!m) throw notFound('Membership');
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
      if (m.m.role === 'admin') {
        const admins = await tx
          .select({ id: memberships.userId })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, ws.id), eq(memberships.role, 'admin')));
        if (admins.length <= 1) throw badRequest('A workspace needs at least one admin. Make someone else admin first.');
      }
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
