import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { users } from '../db/schema';
import type { AuthUser } from '../context';
import { audit } from '../audit';

export const SESSION_COOKIE = 'al_session';
const SESSION_MAX_AGE_S = 60 * 60 * 24 * 7;

function toAuthUser(u: typeof users.$inferSelect): AuthUser {
  return { id: u.id, email: u.email, name: u.name, orgRole: u.orgRole };
}

export function setSession(app: FastifyInstance, reply: FastifyReply, userId: string): void {
  const issued = Math.floor(Date.now() / 1000);
  reply.setCookie(SESSION_COOKIE, `${userId}.${issued}`, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: app.ctx.config.cookieSecure,
    signed: true,
    maxAge: SESSION_MAX_AGE_S,
  });
}

export function clearSession(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/**
 * Resolves the signed-in user.
 * - dev:    signed session cookie set by POST /auth/dev-login.
 * - header: trusts the SSO proxy header (X-Forwarded-Email by default) and
 *           auto-provisions unknown users as org members with no workspace access.
 */
export async function resolveSessionUser(app: FastifyInstance, req: FastifyRequest): Promise<AuthUser | null> {
  const { db, config } = app.ctx;
  if (config.authMode === 'header') {
    const raw = req.headers[config.authHeader];
    const email = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
    if (!email || !email.includes('@')) return null;
    const [existing] = await db.select().from(users).where(eq(users.email, email));
    if (existing) return toAuthUser(existing);
    return db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ email, name: nameFromEmail(email), orgRole: 'member' })
        .onConflictDoNothing()
        .returning();
      if (!created) {
        const [again] = await tx.select().from(users).where(eq(users.email, email));
        return again ? toAuthUser(again) : null;
      }
      await audit(tx, {
        actorUserId: created.id,
        workspaceId: null,
        entityType: 'user',
        entityId: created.id,
        action: 'provision',
        summary: `Auto-provisioned ${email} from SSO header`,
        diff: { after: { email, name: created.name, org_role: 'member' } },
      });
      return toAuthUser(created);
    });
  }

  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = req.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  const [userId] = unsigned.value.split('.');
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  return u ? toAuthUser(u) : null;
}
