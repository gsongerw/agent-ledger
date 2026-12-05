import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { sessions, users } from '../db/schema';
import type { AuthUser } from '../context';
import { audit } from '../audit';

export const SESSION_COOKIE = 'al_session';

function toAuthUser(u: typeof users.$inferSelect): AuthUser {
  return { id: u.id, email: u.email, name: u.name, orgRole: u.orgRole };
}

/**
 * Creates a server-side session row and sets a signed cookie carrying its id.
 * Logout revokes the row, so a replayed cookie stops working; rows also expire.
 */
export async function setSession(app: FastifyInstance, reply: FastifyReply, userId: string): Promise<void> {
  const { db, config } = app.ctx;
  const expiresAt = new Date(Date.now() + config.sessionMaxAgeSeconds * 1000);
  const [row] = await db.insert(sessions).values({ userId, expiresAt }).returning({ id: sessions.id });
  reply.setCookie(SESSION_COOKIE, row!.id, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    signed: true,
    maxAge: config.sessionMaxAgeSeconds,
  });
}

function sessionIdFrom(req: FastifyRequest): string | null {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = req.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(unsigned.value) ? unsigned.value : null;
}

/** Revokes the current session server-side and clears the cookie. */
export async function clearSession(app: FastifyInstance, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const sid = sessionIdFrom(req);
  if (sid) await app.ctx.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, sid), isNull(sessions.revokedAt)));
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

const emailSchema = z.string().email().max(254);

/**
 * Reads the SSO header: first value only (a proxy must send exactly one), trimmed,
 * lower-cased and validated as an email; optionally restricted to allowed domains.
 */
export function emailFromHeader(raw: string | string[] | undefined, allowedDomains: string[]): string | null {
  const first = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim().toLowerCase();
  if (!first || !emailSchema.safeParse(first).success) return null;
  if (allowedDomains.length && !allowedDomains.includes(first.slice(first.lastIndexOf('@') + 1))) return null;
  return first;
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
 * - dev:    server-side session (cookie carries the signed session id) created by POST /auth/dev-login.
 * - header: trusts the SSO proxy header (X-Forwarded-Email by default) and
 *           auto-provisions unknown users as org members with no workspace access.
 */
export async function resolveSessionUser(app: FastifyInstance, req: FastifyRequest): Promise<AuthUser | null> {
  const { db, config } = app.ctx;
  if (config.authMode === 'header') {
    const email = emailFromHeader(req.headers[config.authHeader], config.allowedEmailDomains);
    if (!email) return null;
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

  const sid = sessionIdFrom(req);
  if (!sid) return null;
  const [row] = await db
    .select({ u: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sid), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
  return row ? toAuthUser(row.u) : null;
}
