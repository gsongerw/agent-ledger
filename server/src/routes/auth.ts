import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { memberships, users, workspaces } from '../db/schema';
import { requireUser, type AuthUser } from '../context';
import { AppError, notFound } from '../errors';
import { clearSession, setSession } from '../services/session';
import type { DB } from '../db/client';

export async function effectiveMemberships(db: DB, user: AuthUser) {
  if (user.orgRole === 'admin') {
    const all = await db.select().from(workspaces).orderBy(asc(workspaces.name));
    return all.map((w) => ({ workspace_id: w.id, slug: w.slug, name: w.name, role: 'admin' as const, archived: !!w.archivedAt }));
  }
  const rows = await db
    .select({ w: workspaces, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, user.id))
    .orderBy(asc(workspaces.name));
  return rows.map((r) => ({ workspace_id: r.w.id, slug: r.w.slug, name: r.w.name, role: r.role, archived: !!r.w.archivedAt }));
}

export async function authRoutes(app: FastifyInstance) {
  const { db, config } = app.ctx;

  app.get('/auth/dev-users', async () => {
    if (config.authMode !== 'dev') throw new AppError(404, 'not_found', 'Development login is disabled');
    const all = await db.select().from(users).orderBy(asc(users.name));
    const ms = await db
      .select({ userId: memberships.userId, role: memberships.role, name: workspaces.name })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId));
    return {
      items: all.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        org_role: u.orgRole,
        memberships: ms.filter((m) => m.userId === u.id).map((m) => ({ workspace: m.name, role: m.role })),
      })),
    };
  });

  app.post('/auth/dev-login', async (req, reply) => {
    if (config.authMode !== 'dev') throw new AppError(404, 'not_found', 'Development login is disabled');
    const body = z.object({ userId: z.string().uuid() }).parse(req.body);
    const [u] = await db.select().from(users).where(eq(users.id, body.userId));
    if (!u) throw notFound('User');
    await setSession(app, reply, u.id);
    return { user: { id: u.id, email: u.email, name: u.name, org_role: u.orgRole } };
  });

  app.post('/auth/logout', async (req, reply) => {
    await clearSession(app, req, reply);
    return { ok: true };
  });

  /** Like /auth/me but 200 for anonymous visitors, so the web app can check the session without a failed request. */
  app.get('/auth/session', async (req) => {
    const user = req.user;
    if (!user) return { authenticated: false, user: null, memberships: [], auth_mode: config.authMode, demo_mode: config.demoMode };
    return {
      authenticated: true,
      user: { id: user.id, email: user.email, name: user.name, org_role: user.orgRole },
      memberships: await effectiveMemberships(db, user),
      auth_mode: config.authMode,
      demo_mode: config.demoMode,
    };
  });

  app.get('/auth/me', async (req) => {
    const user = requireUser(req);
    return {
      user: { id: user.id, email: user.email, name: user.name, org_role: user.orgRole },
      memberships: await effectiveMemberships(db, user),
      auth_mode: config.authMode,
    };
  });
}
