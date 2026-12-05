import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gte, inArray, isNull, lt, type SQL } from 'drizzle-orm';
import { addDays } from '@agent-ledger/engine';
import { z } from 'zod';
import { auditEvents, memberships, users, workspaces } from '../db/schema';
import { requireUser } from '../context';
import { forbidden } from '../errors';
import { findWorkspace } from '../authz';

const dayRe = /^\d{4}-\d{2}-\d{2}$/;

export async function auditRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  /**
   * Audit log. Org admins see everything; workspace admins see events of the
   * workspaces they administer. Paginated newest-first by event id.
   */
  app.get('/audit', async (req) => {
    const user = requireUser(req);
    const q = z
      .object({
        workspaceId: z.string().optional(),
        actor: z.string().uuid().optional(),
        entityType: z.string().max(40).optional(),
        from: z.string().regex(dayRe).optional(),
        to: z.string().regex(dayRe).optional(),
        cursor: z.string().regex(/^\d+$/).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(req.query);

    const conds: SQL[] = [];
    let workspaceId: string | null = null;
    if (q.workspaceId) workspaceId = (await findWorkspace(db, q.workspaceId)).id;

    if (user.orgRole !== 'admin') {
      const adminOf = (
        await db
          .select({ id: memberships.workspaceId })
          .from(memberships)
          .where(and(eq(memberships.userId, user.id), eq(memberships.role, 'admin')))
      ).map((r) => r.id);
      if (workspaceId) {
        if (!adminOf.includes(workspaceId)) throw forbidden('Only workspace admins can view the activity log');
      } else {
        if (adminOf.length === 0) throw forbidden('Only workspace and organization admins can view the audit log');
        conds.push(inArray(auditEvents.workspaceId, adminOf));
      }
    }
    if (workspaceId) conds.push(eq(auditEvents.workspaceId, workspaceId));
    if (q.actor) conds.push(eq(auditEvents.actorUserId, q.actor));
    if (q.entityType === 'org') conds.push(isNull(auditEvents.workspaceId));
    else if (q.entityType) conds.push(eq(auditEvents.entityType, q.entityType));
    if (q.from) conds.push(gte(auditEvents.at, new Date(`${q.from}T00:00:00Z`)));
    if (q.to) conds.push(lt(auditEvents.at, new Date(`${addDays(q.to, 1)}T00:00:00Z`)));
    if (q.cursor) conds.push(lt(auditEvents.id, Number(q.cursor)));

    const rows = await db
      .select({
        e: auditEvents,
        actor: { id: users.id, name: users.name, email: users.email },
        ws: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .leftJoin(workspaces, eq(workspaces.id, auditEvents.workspaceId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditEvents.id))
      .limit(q.limit + 1);
    const items = rows.slice(0, q.limit).map((r) => ({
      id: r.e.id,
      at: r.e.at.toISOString(),
      actor: r.actor?.id ? r.actor : null,
      workspace: r.ws?.id ? r.ws : null,
      entity_type: r.e.entityType,
      entity_id: r.e.entityId,
      action: r.e.action,
      summary: r.e.summary,
      diff: r.e.diff,
    }));
    return { items, next_cursor: rows.length > q.limit ? String(items[items.length - 1]!.id) : null };
  });

}
