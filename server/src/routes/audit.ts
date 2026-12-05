import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gte, ilike, inArray, isNull, lt, or, type SQL } from 'drizzle-orm';
import { addDays } from '@agent-ledger/engine';
import { z } from 'zod';
import { auditEvents, users, workspaces } from '../db/schema';
import { requireUser, type AuthUser } from '../context';
import { badRequest, forbidden } from '../errors';
import { findWorkspace, workspaceRole } from '../authz';
import { isoDay } from '../validation';
import { attachmentHeader, safeStringifier } from '../csv';


/**
 * What viewers and editors may read in a workspace's activity feed: model-version
 * lifecycle events and dataset uploads. Member, user and org-default changes, and
 * record-level edits, stay admin-only.
 */
export const FEED_EVENTS: { entityType: string; actions: string[] }[] = [
  { entityType: 'model_version', actions: ['create', 'submit', 'withdraw', 'approve', 'supersede'] },
  { entityType: 'dataset', actions: ['create', 'upload'] },
];

const auditQuery = z.object({
  workspaceId: z.string().max(80).optional(),
  actor: z.string().uuid().optional(),
  entityType: z.string().max(40).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  q: z.string().max(200).optional(),
  cursor: z.string().regex(/^\d{1,15}$/, 'Invalid cursor').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export async function auditRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  /** Builds the WHERE clause and visibility scope for /audit and /audit/export.csv. */
  async function scope(user: AuthUser, q: z.infer<typeof auditQuery>) {
    const conds: SQL[] = [];
    let scopeName: 'org' | 'admin' | 'feed' = 'org';
    let workspaceId: string | null = null;
    if (q.workspaceId) {
      const ws = await findWorkspace(db, q.workspaceId);
      workspaceId = ws.id;
      const role = await workspaceRole(db, user, ws.id);
      if (!role) throw forbidden('You are not a member of this workspace');
      if (role !== 'admin') {
        scopeName = 'feed';
        conds.push(or(...FEED_EVENTS.map((f) => and(eq(auditEvents.entityType, f.entityType), inArray(auditEvents.action, f.actions))!))!);
      } else scopeName = 'admin';
      conds.push(eq(auditEvents.workspaceId, workspaceId));
    } else {
      // The organization-wide audit log is for org admins only.
      if (user.orgRole !== 'admin') throw forbidden('Only organization admins can view the organization audit log');
    }
    if (q.from && q.to && q.from > q.to) throw badRequest('"from" must be on or before "to"');
    if (q.actor) conds.push(eq(auditEvents.actorUserId, q.actor));
    if (q.entityType === 'org') conds.push(isNull(auditEvents.workspaceId));
    else if (q.entityType) conds.push(eq(auditEvents.entityType, q.entityType));
    if (q.from) conds.push(gte(auditEvents.at, new Date(`${q.from}T00:00:00Z`)));
    if (q.to) conds.push(lt(auditEvents.at, new Date(`${addDays(q.to, 1)}T00:00:00Z`)));
    if (q.q?.trim()) conds.push(ilike(auditEvents.summary, `%${escapeLike(q.q.trim())}%`));
    return { conds, scopeName };
  }

  function select(where: SQL | undefined) {
    return db
      .select({
        e: auditEvents,
        actor: { id: users.id, name: users.name, email: users.email },
        ws: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .leftJoin(workspaces, eq(workspaces.id, auditEvents.workspaceId))
      .where(where)
      .orderBy(desc(auditEvents.id));
  }

  /**
   * Audit log, newest first by event id.
   * - With workspaceId: workspace admins (and org admins) see every event; viewers and
   *   editors see the read-only feed (model versions, dataset uploads).
   * - Without: the organization-wide log, org admins only.
   */
  app.get('/audit', async (req) => {
    const user = requireUser(req);
    const q = auditQuery.parse(req.query);
    const { conds, scopeName } = await scope(user, q);
    if (q.cursor) conds.push(lt(auditEvents.id, Number(q.cursor)));
    const rows = await select(conds.length ? and(...conds) : undefined).limit(q.limit + 1);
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
    return { items, next_cursor: rows.length > q.limit ? String(items[items.length - 1]!.id) : null, scope: scopeName };
  });

  /** The same filters as /audit, as a CSV download (up to 50,000 events). */
  app.get('/audit/export.csv', async (req, reply) => {
    const user = requireUser(req);
    const q = auditQuery.parse(req.query);
    const { conds } = await scope(user, q);
    const rows = await select(conds.length ? and(...conds) : undefined).limit(50_000);
    const stringifier = safeStringifier(['at', 'workspace', 'actor', 'actor_email', 'entity_type', 'action', 'summary', 'diff']);
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', attachmentHeader(`audit-log-${new Date().toISOString().slice(0, 10)}`));
    for (const r of rows) {
      stringifier.write({
        at: r.e.at.toISOString(),
        workspace: r.ws?.name ?? '',
        actor: r.actor?.name ?? '',
        actor_email: r.actor?.email ?? '',
        entity_type: r.e.entityType,
        action: r.e.action,
        summary: r.e.summary,
        diff: r.e.diff ? JSON.stringify(r.e.diff) : '',
      });
    }
    stringifier.end();
    return reply.send(stringifier);
  });
}
