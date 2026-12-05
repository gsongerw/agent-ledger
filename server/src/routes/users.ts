import type { FastifyInstance } from 'fastify';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { memberships, users } from '../db/schema';
import { requireUser } from '../context';
import { requireOrgAdmin } from '../authz';
import { audit, changedFields } from '../audit';
import { badRequest, conflict, notFound } from '../errors';
import { pageList, pageQuery } from '../pagination';

export function serializeUser(u: typeof users.$inferSelect, workspaceCount?: number) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    org_role: u.orgRole,
    created_at: u.createdAt.toISOString(),
    ...(workspaceCount !== undefined ? { workspace_count: workspaceCount } : {}),
  };
}

const email = z.string().trim().toLowerCase().email().max(254);

export async function userRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/users', async (req) => {
    const user = requireUser(req);
    requireOrgAdmin(user);
    const q = pageQuery.extend({ q: z.string().optional() }).parse(req.query);
    const rows = await db
      .select({ u: users, count: sql<number>`(select count(*) from ${memberships} where ${memberships.userId} = ${users.id})`.mapWith(Number) })
      .from(users)
      .orderBy(asc(users.name));
    const term = q.q?.toLowerCase();
    const filtered = term ? rows.filter((r) => r.u.name.toLowerCase().includes(term) || r.u.email.includes(term)) : rows;
    return pageList(
      filtered.map((r) => serializeUser(r.u, r.count)),
      q,
    );
  });

  app.post('/users', async (req, reply) => {
    const actor = requireUser(req);
    requireOrgAdmin(actor);
    const body = z
      .object({ email, name: z.string().trim().min(1).max(120), org_role: z.enum(['admin', 'member']).default('member') })
      .parse(req.body);
    const created = await db.transaction(async (tx) => {
      const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.email, body.email));
      if (exists) throw conflict(`A user with email ${body.email} already exists`);
      const [u] = await tx.insert(users).values({ email: body.email, name: body.name, orgRole: body.org_role }).returning();
      await audit(tx, {
        actorUserId: actor.id,
        workspaceId: null,
        entityType: 'user',
        entityId: u!.id,
        action: 'create',
        summary: `Added user ${body.name} (${body.email}) as org ${body.org_role}`,
        diff: { after: { email: body.email, name: body.name, org_role: body.org_role } },
      });
      return u!;
    });
    reply.status(201);
    return serializeUser(created, 0);
  });

  app.patch('/users/:id', async (req) => {
    const actor = requireUser(req);
    requireOrgAdmin(actor);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({ name: z.string().trim().min(1).max(120).optional(), org_role: z.enum(['admin', 'member']).optional() })
      .parse(req.body);
    return db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, id)).for('update');
      if (!u) throw notFound('User');
      if (body.org_role === 'member' && u.orgRole === 'admin') {
        const [{ admins } = { admins: 0 }] = await tx
          .select({ admins: sql<number>`count(*)`.mapWith(Number) })
          .from(users)
          .where(eq(users.orgRole, 'admin'));
        if (admins <= 1) throw badRequest('The organization needs at least one admin');
      }
      const [updated] = await tx
        .update(users)
        .set({ name: body.name ?? u.name, orgRole: body.org_role ?? u.orgRole })
        .where(eq(users.id, id))
        .returning();
      const diff = changedFields({ name: u.name, org_role: u.orgRole }, { name: body.name, org_role: body.org_role });
      await audit(tx, {
        actorUserId: actor.id,
        workspaceId: null,
        entityType: 'user',
        entityId: id,
        action: 'update',
        summary:
          body.org_role && body.org_role !== u.orgRole
            ? `Changed ${u.name}'s org role from ${u.orgRole} to ${body.org_role}`
            : `Updated user ${u.name}`,
        diff,
      });
      return serializeUser(updated!);
    });
  });
}
