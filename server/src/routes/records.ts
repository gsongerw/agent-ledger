import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { datasets, records } from '../db/schema';
import { requireUser } from '../context';
import { audit } from '../audit';
import { badRequest, notFound } from '../errors';
import { decodeCursor, pageOf } from '../pagination';
import { invalidateWorkspace } from '../services/analysis';
import { normalizeRecord, serializeRecord, toInsert, type RecordValues } from '../services/records';
import { datasetContext } from './datasets';
import { issueContext, recordConditions, recordFilterQuery, recordIssues } from '../services/recordFilter';

const SORTABLE = {
  occurred_at: records.occurredAt,
  task_category: records.taskCategory,
  task_ref: records.taskRef,
  actor: records.actor,
  model: records.model,
  tokens_in: records.tokensIn,
  tokens_out: records.tokensOut,
  tokens_cached: records.tokensCached,
  duration_minutes: records.durationMinutes,
  outcome: records.outcome,
  human_baseline_minutes: records.humanBaselineMinutes,
  review_minutes: records.reviewMinutes,
} as const;

const listQuery = recordFilterQuery.extend({
  cursor: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(200),
  sort: z
    .string()
    .regex(/^[a-z_]+(:(asc|desc))?$/)
    .optional(),
});

/** Selects records either by explicit ids or by "everything matching this filter". */
const selection = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(5000) }),
  z.object({ filter: recordFilterQuery }),
]);

const recordBody = z.record(z.string(), z.unknown());

function describe(v: RecordValues | ReturnType<typeof serializeRecord>) {
  return `${v.task_category}${v.task_ref ? ` (${v.task_ref})` : ''}`;
}

export async function recordRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/datasets/:id/records', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await datasetContext(db, user, id, 'viewer');
    const q = listQuery.parse(req.query);
    const ctx = dataset.kind === 'agent_runs' ? await issueContext(db, ws.id, q.version) : null;
    const conds = recordConditions(id, q, ctx, dataset.kind);
    const [field, dir] = (q.sort ?? 'occurred_at:desc').split(':') as [string, string | undefined];
    const col = SORTABLE[field as keyof typeof SORTABLE];
    if (!col) throw badRequest(`Cannot sort by "${field}"`);
    const order = dir === 'asc' ? asc(col) : desc(col);
    const where = and(...conds);
    const offset = decodeCursor(q.cursor);
    const rows = await db
      .select()
      .from(records)
      .where(where)
      .orderBy(order, asc(records.id))
      .limit(q.limit + 1)
      .offset(offset);
    const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)`.mapWith(Number) }).from(records).where(where);
    const [{ all } = { all: 0 }] =
      conds.length > 1
        ? await db.select({ all: sql<number>`count(*)`.mapWith(Number) }).from(records).where(eq(records.datasetId, id))
        : [{ all: total }];
    const page = pageOf(
      rows.map((r) => ({ ...serializeRecord(r), issues: recordIssues(r, ctx, dataset.kind) })),
      offset,
      q.limit,
    );
    return { ...page, total, total_all: all, issue_context: ctx ? { version: ctx.version } : null };
  });

  async function selectIds(datasetId: string, wsId: string, kind: 'agent_runs' | 'direct_tasks', sel: z.infer<typeof selection>) {
    if ('ids' in sel) return and(eq(records.datasetId, datasetId), inArray(records.id, sel.ids))!;
    const ctx = kind === 'agent_runs' ? await issueContext(db, wsId, sel.filter.version) : null;
    return and(...recordConditions(datasetId, sel.filter, ctx, kind))!;
  }

  /** Sets one field (category, outcome or human baseline) on selected records, or on all records matching a filter. */
  app.post('/datasets/:id/records/bulk-update', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const body = z
      .object({
        selection,
        set: z
          .object({
            task_category: z.string().trim().min(1).max(200).optional(),
            outcome: z.enum(['success', 'partial', 'failed']).optional(),
            human_baseline_minutes: z.number().finite().min(0).max(100_000).nullable().optional(),
          })
          .strict()
          .refine((v) => Object.keys(v).length === 1, 'Set exactly one field'),
      })
      .parse(req.body);
    if (dataset.kind === 'direct_tasks' && 'human_baseline_minutes' in body.set) throw badRequest('Direct tasks have no human baseline');
    const where = await selectIds(id, ws.id, dataset.kind, body.selection);
    const [field, value] = Object.entries(body.set)[0]!;
    const column = { task_category: 'taskCategory', outcome: 'outcome', human_baseline_minutes: 'humanBaselineMinutes' }[field] as
      | 'taskCategory'
      | 'outcome'
      | 'humanBaselineMinutes';
    const label = { task_category: 'category', outcome: 'outcome', human_baseline_minutes: 'human baseline' }[field]!;
    const result = await db.transaction(async (tx) => {
      const before = await tx.select().from(records).where(where).for('update');
      if (before.length > 50_000) throw badRequest('That matches more than 50,000 records. Narrow the filter first.');
      if (before.length === 0) return 0;
      await tx
        .update(records)
        .set({ [column]: value } as Partial<typeof records.$inferInsert>)
        .where(where);
      await tx.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, id));
      const n = before.length;
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'record',
        entityId: id,
        action: 'bulk_update',
        summary: `Set ${label} to ${value === null ? 'empty' : JSON.stringify(value)} on ${n.toLocaleString('en-US')} record${n === 1 ? '' : 's'} in "${dataset.name}"`,
        diff: {
          before: { count: n, values: before.slice(0, 50).map((r) => ({ id: r.id, task_ref: r.taskRef, [field]: r[column] })) },
          after: { count: n, [field]: value },
        },
      });
      return n;
    });
    if (result) invalidateWorkspace(ws.id);
    return { updated_count: result };
  });

  /** Creates one record, or many with `{records: [...]}` (used for undo of deletes). */
  app.post('/datasets/:id/records', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const body = z.union([z.object({ records: z.array(recordBody).min(1).max(5000) }), recordBody]).parse(req.body);
    const isBatch = Array.isArray((body as { records?: unknown }).records);
    const inputs = isBatch ? (body as { records: Record<string, unknown>[] }).records : [body];
    const values: RecordValues[] = [];
    for (const [i, raw] of inputs.entries()) {
      const { value, errors } = normalizeRecord(raw, dataset.kind);
      if (!value) {
        throw badRequest(inputs.length > 1 ? `Record ${i + 1}: ${errors[0]!.message}` : errors[0]!.message, { errors, index: i });
      }
      values.push(value);
    }
    const created = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(records)
        .values(values.map((v) => toInsert(id, v)))
        .returning();
      await tx.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, id));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'record',
        entityId: isBatch ? id : rows[0]!.id,
        action: isBatch ? 'restore' : 'create',
        summary: !isBatch
            ? `Added record ${describe(values[0]!)} to "${dataset.name}"`
            : `Restored ${rows.length.toLocaleString('en-US')} record${rows.length === 1 ? '' : 's'} in "${dataset.name}"`,
        diff: { after: isBatch ? { count: rows.length, records: rows.slice(0, 50).map(serializeRecord) } : serializeRecord(rows[0]!) },
      });
      return rows;
    });
    invalidateWorkspace(ws.id);
    reply.status(201);
    return isBatch ? { items: created.map(serializeRecord) } : serializeRecord(created[0]!);
  });

  app.patch('/records/:rid', async (req) => {
    const user = requireUser(req);
    const { rid } = z.object({ rid: z.string().uuid() }).parse(req.params);
    const [row] = await db.select().from(records).where(eq(records.id, rid));
    if (!row) throw notFound('Record');
    const { dataset, ws } = await datasetContext(db, user, row.datasetId, 'editor');
    const patch = recordBody.parse(req.body);
    const before = serializeRecord(row);
    const merged: Record<string, unknown> = { ...before, ...patch };
    const { value, errors } = normalizeRecord(merged, dataset.kind);
    if (!value) throw badRequest(errors[0]!.message, { errors });
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(records)
        .set({ ...toInsert(row.datasetId, value), datasetId: row.datasetId })
        .where(eq(records.id, rid))
        .returning();
      const after = serializeRecord(u!);
      const b: Record<string, unknown> = {};
      const a: Record<string, unknown> = {};
      for (const k of Object.keys(after) as (keyof typeof after)[]) {
        if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
          b[k] = before[k];
          a[k] = after[k];
        }
      }
      await tx.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, row.datasetId));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'record',
        entityId: rid,
        action: 'update',
        summary: `Edited ${Object.keys(a).join(', ') || 'nothing'} on record ${describe(after)} in "${dataset.name}"`,
        diff: { before: b, after: a },
      });
      return after;
    });
    invalidateWorkspace(ws.id);
    return updated;
  });

  app.delete('/records/:rid', async (req) => {
    const user = requireUser(req);
    const { rid } = z.object({ rid: z.string().uuid() }).parse(req.params);
    const [row] = await db.select().from(records).where(eq(records.id, rid));
    if (!row) throw notFound('Record');
    const { dataset, ws } = await datasetContext(db, user, row.datasetId, 'editor');
    const before = serializeRecord(row);
    await db.transaction(async (tx) => {
      await tx.delete(records).where(eq(records.id, rid));
      await tx.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, row.datasetId));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'record',
        entityId: rid,
        action: 'delete',
        summary: `Deleted record ${describe(before)} from "${dataset.name}"`,
        diff: { before, after: null },
      });
    });
    invalidateWorkspace(ws.id);
    return { deleted: before };
  });

  app.post('/datasets/:id/records/bulk-delete', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const body = z.union([selection, z.object({ selection })]).parse(req.body);
    const sel = 'selection' in body ? body.selection : body;
    const where = await selectIds(id, ws.id, dataset.kind, sel);
    const deleted = await db.transaction(async (tx) => {
      const rows = await tx.delete(records).where(where).returning();
      if (rows.length > 5000) throw badRequest('Delete at most 5,000 records at a time. Narrow the filter first.');
      await tx.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, id));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'record',
        entityId: id,
        action: 'bulk_delete',
        summary: `Deleted ${rows.length.toLocaleString('en-US')} record${rows.length === 1 ? '' : 's'} from "${dataset.name}"`,
        diff: { before: { count: rows.length, records: rows.slice(0, 50).map(serializeRecord) }, after: null },
      });
      return rows;
    });
    invalidateWorkspace(ws.id);
    return { deleted_count: deleted.length, deleted: deleted.map(serializeRecord) };
  });

}
