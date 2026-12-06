import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { datasets, records } from '../db/schema';
import { badRequest, notFound } from '../errors';
import { findDataset } from '../lookup';
import { decodeCursor, pageOf } from '../pagination';
import { invalidateWorkspace } from '../services/analysis';
import { normalizeRecord, serializeRecord, toInsert, type RecordValues } from '../services/records';
import type { DB } from '../db/client';
import { logActivity } from '../services/activity';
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


const recordBody = z.record(z.string(), z.unknown());

function describe(v: RecordValues | ReturnType<typeof serializeRecord>) {
  return `${v.task_category}${v.task_ref ? ` (${v.task_ref})` : ''}`;
}

const touch = (db: DB, id: string) => db.update(datasets).set({ updatedAt: new Date() }).where(eq(datasets.id, id));

export async function recordRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/datasets/:id/records', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await findDataset(db, id);
    const q = listQuery.parse(req.query);
    const ctx = dataset.kind === 'agent_runs' ? await issueContext(db, ws.id) : null;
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
    return { ...page, total, total_all: all };
  });

  /** Creates one record, or many with `{records: [...]}` (used for undo of deletes). */
  app.post('/datasets/:id/records', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await findDataset(db, id);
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
    const created = await db
      .insert(records)
      .values(values.map((v) => toInsert(id, v)))
      .returning();
    await touch(db, id);
    logActivity({
      workspace: ws.name,
      kind: 'records',
      summary: isBatch ? `Restored ${created.length.toLocaleString('en-US')} records in "${dataset.name}"` : `Added record ${describe(values[0]!)} to "${dataset.name}"`,
    });
    invalidateWorkspace(ws.id);
    reply.status(201);
    return isBatch ? { items: created.map(serializeRecord) } : serializeRecord(created[0]!);
  });

  app.patch('/records/:rid', async (req) => {
    const { rid } = z.object({ rid: z.string().uuid() }).parse(req.params);
    const [row] = await db.select().from(records).where(eq(records.id, rid));
    if (!row) throw notFound('Record');
    const { dataset, ws } = await findDataset(db, row.datasetId);
    const patch = recordBody.parse(req.body);
    const before = serializeRecord(row);
    const merged: Record<string, unknown> = { ...before, ...patch };
    const { value, errors } = normalizeRecord(merged, dataset.kind);
    if (!value) throw badRequest(errors[0]!.message, { errors });
    const [u] = await db
      .update(records)
      .set({ ...toInsert(row.datasetId, value), datasetId: row.datasetId })
      .where(eq(records.id, rid))
      .returning();
    const updated = serializeRecord(u!);
    const changed = (Object.keys(updated) as (keyof typeof updated)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(updated[k]));
    await touch(db, row.datasetId);
    logActivity({ workspace: ws.name, kind: 'records', summary: `Edited ${changed.join(', ') || 'nothing'} on record ${describe(updated)} in "${dataset.name}"` });
    invalidateWorkspace(ws.id);
    return updated;
  });

  app.delete('/records/:rid', async (req) => {
    const { rid } = z.object({ rid: z.string().uuid() }).parse(req.params);
    const [row] = await db.select().from(records).where(eq(records.id, rid));
    if (!row) throw notFound('Record');
    const { dataset, ws } = await findDataset(db, row.datasetId);
    const before = serializeRecord(row);
    await db.delete(records).where(eq(records.id, rid));
    await touch(db, row.datasetId);
    logActivity({ workspace: ws.name, kind: 'records', summary: `Deleted record ${describe(before)} from "${dataset.name}"` });
    invalidateWorkspace(ws.id);
    return { deleted: before };
  });

  /** Deletes selected records (`{ids}`), returning them so the UI can offer undo. */
  app.post('/datasets/:id/records/bulk-delete', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await findDataset(db, id);
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(5000) }).parse(req.body);
    const deleted = await db
      .delete(records)
      .where(and(eq(records.datasetId, id), inArray(records.id, body.ids)))
      .returning();
    await touch(db, id);
    invalidateWorkspace(ws.id);
    logActivity({ workspace: ws.name, kind: 'records', summary: `Deleted ${deleted.length.toLocaleString('en-US')} record${deleted.length === 1 ? '' : 's'} from "${dataset.name}"` });
    return { deleted_count: deleted.length, deleted: deleted.map(serializeRecord) };
  });
}
