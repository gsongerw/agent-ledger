import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, isNull, max, min, sql } from 'drizzle-orm';
import { parse as parseCsv } from 'csv-parse';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { datasets, records, users } from '../db/schema';
import { requireUser, type AuthUser } from '../context';
import { requireWorkspace, ROLE_RANK } from '../authz';
import { audit, changedFields } from '../audit';
import { AppError, badRequest, notFound } from '../errors';
import { pageList, pageQuery } from '../pagination';
import { invalidateWorkspace } from '../services/analysis';
import {
  applyMapping,
  fieldsFor,
  inferType,
  normalizeRecord,
  STANDARD_FIELDS,
  suggestMapping,
  toInsert,
  type FieldError,
} from '../services/records';
import type { DB } from '../db/client';

type Dataset = typeof datasets.$inferSelect;

export function serializeDataset(d: Dataset) {
  return {
    id: d.id,
    workspace_id: d.workspaceId,
    name: d.name,
    kind: d.kind,
    description: d.description,
    source_note: d.sourceNote,
    column_mapping: d.columnMapping,
    created_at: d.createdAt.toISOString(),
    updated_at: d.updatedAt.toISOString(),
    archived_at: d.archivedAt?.toISOString() ?? null,
  };
}

export async function datasetContext(db: DB, user: AuthUser, id: string, minRole: 'viewer' | 'editor' | 'admin') {
  const [d] = await db.select().from(datasets).where(eq(datasets.id, id));
  if (!d) throw notFound('Dataset');
  const { ws, role } = await requireWorkspace(db, user, d.workspaceId, minRole);
  if (d.archivedAt && minRole !== 'viewer') throw new AppError(409, 'archived', 'This dataset is archived and read-only');
  return { dataset: d, ws, role };
}

// --------------------------------------------------------------- uploads
interface StagedUpload {
  id: string;
  datasetId: string;
  userId: string;
  filename: string;
  columns: string[];
  rows: Record<string, string>[];
  createdAt: number;
}
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const MAX_ROWS = 200_000;
const staged = new Map<string, StagedUpload>();
function sweep() {
  const now = Date.now();
  for (const [k, v] of staged) if (now - v.createdAt > UPLOAD_TTL_MS) staged.delete(k);
}

function getStaged(uploadId: string, datasetId: string, userId: string): StagedUpload {
  sweep();
  const s = staged.get(uploadId);
  if (!s || s.datasetId !== datasetId || s.userId !== userId) {
    throw new AppError(410, 'upload_expired', 'This upload has expired. Choose the file again.');
  }
  return s;
}

const mappingSchema = z.record(z.enum(STANDARD_FIELDS), z.string().nullable());

function validateRows(rows: Record<string, string>[], mapping: Record<string, string | null>, kind: Dataset['kind']) {
  const errors: { row: number; field: string; column: string | null; value: string | null; message: string }[] = [];
  const rowErrors = new Map<number, FieldError[]>();
  let valid = 0;
  rows.forEach((row, i) => {
    const { errors: errs } = normalizeRecord(applyMapping(row, mapping), kind);
    if (errs.length === 0) valid += 1;
    else {
      rowErrors.set(i, errs);
      for (const e of errs) {
        if (errors.length < 500) {
          const column = mapping[e.field] ?? null;
          errors.push({ row: i + 1, field: e.field, column, value: column ? (row[column] ?? null) : null, message: e.message });
        }
      }
    }
  });
  return { valid_count: valid, error_count: rowErrors.size, errors, rowErrors };
}

function checkMapping(mapping: Record<string, string | null>, columns: string[], kind: Dataset['kind']) {
  for (const spec of fieldsFor(kind)) {
    const col = mapping[spec.key];
    if (spec.required[kind] && !col && !(spec.key === 'outcome' && kind === 'direct_tasks')) {
      throw badRequest(`Map a column to "${spec.label}" — it is required for this dataset kind`);
    }
    if (col && !columns.includes(col)) throw badRequest(`Column "${col}" is not in the uploaded file`);
  }
  const used = Object.values(mapping).filter(Boolean);
  if (new Set(used).size !== used.length) throw badRequest('Each column can feed only one field');
}

function previewPayload(s: StagedUpload, mapping: Record<string, string | null>, kind: Dataset['kind']) {
  const v = validateRows(s.rows, mapping, kind);
  return {
    upload_id: s.id,
    filename: s.filename,
    row_count: s.rows.length,
    columns: s.columns.map((name) => {
      const samples = s.rows.slice(0, 50).map((r) => r[name] ?? '');
      return { name, inferred_type: inferType(samples), samples: samples.filter((x) => x !== '').slice(0, 3) };
    }),
    fields: fieldsFor(kind).map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      required: f.required[kind] && !(f.key === 'outcome' && kind === 'direct_tasks'),
    })),
    mapping,
    rows: s.rows.slice(0, 20).map((raw, i) => ({ row: i + 1, raw, errors: v.rowErrors.get(i) ?? [] })),
    validation: { valid_count: v.valid_count, error_count: v.error_count, errors: v.errors },
  };
}

async function readUpload(req: FastifyRequest, limitBytes: number): Promise<{ filename: string; columns: string[]; rows: Record<string, string>[] }> {
  const file = await req.file();
  if (!file) throw badRequest('Attach a CSV or JSON file in the "file" field');
  const filename = file.filename || 'upload';
  const isJson = /\.json$/i.test(filename) || file.mimetype === 'application/json';
  if (isJson) {
    const buf = await file.toBuffer();
    if (file.file.truncated || buf.length > limitBytes) throw new AppError(413, 'file_too_large', 'Uploads are limited to 20 MB');
    let parsed: unknown;
    try {
      parsed = JSON.parse(buf.toString('utf8'));
    } catch {
      throw badRequest('The file is not valid JSON');
    }
    const arr = Array.isArray(parsed) ? parsed : (parsed as { records?: unknown }).records;
    if (!Array.isArray(arr)) throw badRequest('JSON must be an array of objects, or an object with a "records" array');
    if (arr.length > MAX_ROWS) throw badRequest(`Uploads are limited to ${MAX_ROWS.toLocaleString()} rows`);
    const columns = new Set<string>();
    const rows: Record<string, string>[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const row: Record<string, string> = {};
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        columns.add(k);
        row[k] = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      }
      rows.push(row);
    }
    return { filename, columns: [...columns], rows };
  }
  // CSV: parsed as a stream so large files never sit in memory as one string.
  const parser = file.file.pipe(
    parseCsv({ columns: (header: string[]) => header.map((h) => h.trim()), bom: true, skip_empty_lines: true, trim: true, relax_column_count: true }),
  );
  const rows: Record<string, string>[] = [];
  let columns: string[] = [];
  try {
    for await (const rec of parser as AsyncIterable<Record<string, string>>) {
      if (rows.length === 0) columns = Object.keys(rec);
      rows.push(rec);
      if (rows.length > MAX_ROWS) throw badRequest(`Uploads are limited to ${MAX_ROWS.toLocaleString()} rows`);
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw badRequest(`Could not parse the CSV: ${(e as Error).message}`);
  }
  if (file.file.truncated) throw new AppError(413, 'file_too_large', 'Uploads are limited to 20 MB');
  return { filename, columns, rows };
}

export async function datasetRoutes(app: FastifyInstance) {
  const { db, config } = app.ctx;

  app.get('/workspaces/:id/datasets', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const q = pageQuery.extend({ includeArchived: z.enum(['true', 'false', '1', '0']).optional() }).parse(req.query);
    const { ws } = await requireWorkspace(db, user, id, 'viewer');
    const rows = await db
      .select({
        d: datasets,
        owner: { id: users.id, name: users.name },
        count: sql<number>`(select count(*) from ${records} where ${records.datasetId} = ${datasets.id})`.mapWith(Number),
        firstAt: sql<string | null>`(select min(${records.occurredAt}) from ${records} where ${records.datasetId} = ${datasets.id})`,
        lastAt: sql<string | null>`(select max(${records.occurredAt}) from ${records} where ${records.datasetId} = ${datasets.id})`,
      })
      .from(datasets)
      .leftJoin(users, eq(users.id, datasets.createdBy))
      .where(
        q.includeArchived === 'true' || q.includeArchived === '1'
          ? eq(datasets.workspaceId, ws.id)
          : and(eq(datasets.workspaceId, ws.id), isNull(datasets.archivedAt)),
      )
      .orderBy(asc(datasets.name));
    return pageList(
      rows.map((r) => ({
        ...serializeDataset(r.d),
        owner: r.owner?.id ? r.owner : null,
        record_count: r.count,
        first_at: r.firstAt ? new Date(r.firstAt).toISOString() : null,
        last_at: r.lastAt ? new Date(r.lastAt).toISOString() : null,
      })),
      q,
    );
  });

  app.post('/workspaces/:id/datasets', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        kind: z.enum(['agent_runs', 'direct_tasks']),
        description: z.string().trim().max(1000).default(''),
        source_note: z.string().trim().max(500).default(''),
      })
      .parse(req.body);
    const { ws } = await requireWorkspace(db, user, id, 'editor');
    const created = await db.transaction(async (tx) => {
      const [d] = await tx
        .insert(datasets)
        .values({ workspaceId: ws.id, name: body.name, kind: body.kind, description: body.description, sourceNote: body.source_note, createdBy: user.id })
        .returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'dataset',
        entityId: d!.id,
        action: 'create',
        summary: `Created dataset "${body.name}" (${body.kind === 'agent_runs' ? 'agent runs' : 'direct tasks'})`,
        diff: { after: { name: body.name, kind: body.kind, description: body.description, source_note: body.source_note } },
      });
      return d!;
    });
    reply.status(201);
    return { ...serializeDataset(created), owner: { id: user.id, name: user.name }, record_count: 0, first_at: null, last_at: null };
  });

  app.get('/datasets/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws, role } = await datasetContext(db, user, id, 'viewer');
    const [stats] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number), first: min(records.occurredAt), last: max(records.occurredAt) })
      .from(records)
      .where(eq(records.datasetId, id));
    const facet = async (col: typeof records.taskCategory | typeof records.model | typeof records.outcome) =>
      (
        await db
          .select({ value: col, n: sql<number>`count(*)`.mapWith(Number) })
          .from(records)
          .where(eq(records.datasetId, id))
          .groupBy(col)
          .orderBy(desc(sql`count(*)`))
      )
        .filter((r) => r.value !== null)
        .map((r) => ({ value: r.value as string, count: r.n }));
    const [owner] = dataset.createdBy ? await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, dataset.createdBy)) : [];
    return {
      ...serializeDataset(dataset),
      owner: owner ?? null,
      workspace: { id: ws.id, slug: ws.slug, name: ws.name },
      record_count: stats?.n ?? 0,
      first_at: stats?.first ? new Date(stats.first).toISOString() : null,
      last_at: stats?.last ? new Date(stats.last).toISOString() : null,
      facets: { task_category: await facet(records.taskCategory), model: await facet(records.model), outcome: await facet(records.outcome) },
      fields: fieldsFor(dataset.kind).map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required[dataset.kind] })),
      can_edit: ROLE_RANK[role] >= ROLE_RANK.editor && !dataset.archivedAt && !ws.archivedAt,
    };
  });

  app.patch('/datasets/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().max(1000).optional(),
        source_note: z.string().trim().max(500).optional(),
      })
      .parse(req.body);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const updated = await db.transaction(async (tx) => {
      const [d] = await tx
        .update(datasets)
        .set({
          name: body.name ?? dataset.name,
          description: body.description ?? dataset.description,
          sourceNote: body.source_note ?? dataset.sourceNote,
          updatedAt: new Date(),
        })
        .where(eq(datasets.id, id))
        .returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'dataset',
        entityId: id,
        action: 'update',
        summary: `Updated dataset "${d!.name}"`,
        diff: changedFields(
          { name: dataset.name, description: dataset.description, source_note: dataset.sourceNote },
          { name: body.name, description: body.description, source_note: body.source_note },
        ),
      });
      return d!;
    });
    return serializeDataset(updated);
  });

  app.delete('/datasets/:id', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const updated = await db.transaction(async (tx) => {
      const [d] = await tx.update(datasets).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(datasets.id, id)).returning();
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'dataset',
        entityId: id,
        action: 'archive',
        summary: `Archived dataset "${dataset.name}"`,
        diff: { before: { archived_at: null }, after: { archived_at: d!.archivedAt?.toISOString() } },
      });
      return d!;
    });
    invalidateWorkspace(ws.id);
    return serializeDataset(updated);
  });

  app.post('/datasets/:id/upload/preview', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset } = await datasetContext(db, user, id, 'editor');
    const parsed = await readUpload(req, config.uploadLimitBytes);
    if (parsed.rows.length === 0) throw badRequest('The file has no data rows');
    sweep();
    const s: StagedUpload = { id: randomUUID(), datasetId: id, userId: user.id, createdAt: Date.now(), ...parsed };
    staged.set(s.id, s);
    return previewPayload(s, suggestMapping(s.columns, dataset.kind), dataset.kind);
  });

  app.post('/datasets/:id/upload/validate', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ upload_id: z.string().uuid(), mapping: mappingSchema }).parse(req.body);
    const { dataset } = await datasetContext(db, user, id, 'editor');
    const s = getStaged(body.upload_id, id, user.id);
    return previewPayload(s, body.mapping, dataset.kind);
  });

  app.post('/datasets/:id/upload/commit', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({ upload_id: z.string().uuid(), mapping: mappingSchema, mode: z.enum(['append', 'replace']).default('append') })
      .parse(req.body);
    const { dataset, ws } = await datasetContext(db, user, id, 'editor');
    const s = getStaged(body.upload_id, id, user.id);
    checkMapping(body.mapping, s.columns, dataset.kind);

    const valid: ReturnType<typeof toInsert>[] = [];
    const rejected: { row: number; errors: FieldError[] }[] = [];
    s.rows.forEach((row, i) => {
      const { value, errors } = normalizeRecord(applyMapping(row, body.mapping), dataset.kind);
      if (value) valid.push(toInsert(id, value));
      else rejected.push({ row: i + 1, errors });
    });

    const result = await db.transaction(async (tx) => {
      let removed = 0;
      if (body.mode === 'replace') {
        const del = await tx.delete(records).where(eq(records.datasetId, id)).returning({ id: records.id });
        removed = del.length;
      }
      for (let i = 0; i < valid.length; i += 1000) await tx.insert(records).values(valid.slice(i, i + 1000));
      await tx.update(datasets).set({ columnMapping: body.mapping, updatedAt: new Date() }).where(eq(datasets.id, id));
      await audit(tx, {
        actorUserId: user.id,
        workspaceId: ws.id,
        entityType: 'dataset',
        entityId: id,
        action: 'upload',
        summary: `Uploaded ${valid.length.toLocaleString('en-US')} records to "${dataset.name}" from ${s.filename} (${body.mode}${
          body.mode === 'replace' ? `, replaced ${removed.toLocaleString('en-US')}` : ''
        })${rejected.length ? `; ${rejected.length.toLocaleString('en-US')} rows rejected` : ''}`,
        diff: {
          before: { column_mapping: dataset.columnMapping, ...(body.mode === 'replace' ? { records: removed } : {}) },
          after: { column_mapping: body.mapping, filename: s.filename, mode: body.mode, inserted: valid.length, rejected: rejected.length },
        },
      });
      return { removed };
    });
    staged.delete(s.id);
    invalidateWorkspace(ws.id);
    return { inserted: valid.length, replaced: result.removed, rejected_count: rejected.length, rejected: rejected.slice(0, 200) };
  });

  app.get('/datasets/:id/export.csv', async (req, reply) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { dataset } = await datasetContext(db, user, id, 'viewer');
    const fields = fieldsFor(dataset.kind).map((f) => f.key);
    const { stringify } = await import('csv-stringify');
    const stringifier = stringify({ header: true, columns: fields });
    const filename = `${dataset.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'dataset'}.csv`;
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${filename}"`);
    (async () => {
      const pageSize = 5000;
      for (let offset = 0; ; offset += pageSize) {
        const rows = await db
          .select()
          .from(records)
          .where(eq(records.datasetId, id))
          .orderBy(asc(records.occurredAt), asc(records.id))
          .limit(pageSize)
          .offset(offset);
        for (const r of rows) {
          stringifier.write({
            occurred_at: r.occurredAt.toISOString(),
            task_category: r.taskCategory,
            task_ref: r.taskRef ?? '',
            actor: r.actor ?? '',
            model: r.model ?? '',
            tokens_in: r.tokensIn ?? '',
            tokens_out: r.tokensOut ?? '',
            tokens_cached: r.tokensCached ?? '',
            duration_minutes: r.durationMinutes ?? '',
            outcome: r.outcome,
            human_baseline_minutes: r.humanBaselineMinutes ?? '',
            review_minutes: r.reviewMinutes ?? '',
          });
        }
        if (rows.length < pageSize) break;
      }
      stringifier.end();
    })().catch((e) => stringifier.destroy(e as Error));
    return reply.send(stringifier);
  });

}
