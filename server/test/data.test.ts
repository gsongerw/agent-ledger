/**
 * Datasets, the guided upload (preview → map → validate → import), records CRUD,
 * the issues filter and CSV export.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, multipart, Q, setupApp, type TestCtx } from './helpers';
import { parseNumber, suggestMapping } from '../src/services/records';
import { csvSafe, csvUnescape } from '../src/csv';

let ctx: TestCtx;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await setupApp();
  for (const w of (await call(ctx, 'GET', '/workspaces')).json().items) ids[w.slug] = w.id;
});
afterAll(() => ctx.close());

async function newDataset(slug: string, name: string, kind: 'agent_runs' | 'direct_tasks' = 'agent_runs') {
  const res = await call(ctx, 'POST', '/datasets', { workspace_id: ids[slug], name, kind });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; name: string };
}

async function upload(datasetId: string, csv: string, filename = 'file.csv') {
  const mp = multipart(filename, csv);
  const res = await call(ctx, 'POST', `/datasets/${datasetId}/upload/preview`, mp.payload, mp.headers);
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe('datasets list', () => {
  it('lists datasets across all workspaces, filterable by workspace', async () => {
    const all = (await call(ctx, 'GET', '/datasets')).json().items;
    expect(new Set(all.map((d: { workspace: { slug: string } }) => d.workspace.slug)).size).toBe(4);
    const fin = (await call(ctx, 'GET', '/datasets?workspace=finance-operations')).json().items;
    expect(fin.length).toBeGreaterThanOrEqual(2);
    expect(fin.every((d: { workspace: { slug: string } }) => d.workspace.slug === 'finance-operations')).toBe(true);
    expect(fin[0]).toMatchObject({ record_count: expect.any(Number), issue_count: expect.any(Number), first_at: expect.any(String), last_at: expect.any(String) });
  });

  it('validates new datasets', async () => {
    expect((await call(ctx, 'POST', '/datasets', { workspace_id: ids['finance-operations'], name: '', kind: 'agent_runs' })).statusCode).toBe(400);
    expect((await call(ctx, 'POST', '/datasets', { workspace_id: ids['finance-operations'], name: 'x', kind: 'bogus' })).statusCode).toBe(400);
    expect((await call(ctx, 'POST', '/datasets', { workspace_id: 'nope', name: 'x', kind: 'agent_runs' })).statusCode).toBe(404);
  });

  it('renames and deletes a dataset', async () => {
    const d = await newDataset('finance-operations', 'Temp');
    expect((await call(ctx, 'PATCH', `/datasets/${d.id}`, { name: 'Renamed' })).json().name).toBe('Renamed');
    expect((await call(ctx, 'DELETE', `/datasets/${d.id}`)).statusCode).toBe(200);
    expect((await call(ctx, 'GET', `/datasets/${d.id}`)).statusCode).toBe(404);
  });
});

describe('guided upload with a messy CSV', () => {
  const messy = [
    'When,Workflow,LLM,Input tokens,Output tokens,Result,Human minutes,Notes',
    '2026-11-20T09:00:00Z,Invoice matching,claude-haiku-4-5,"12,000",800,success,15,ok',
    '2026-11-21,Invoice matching,claude-haiku-4-5,9000,600,Succeeded,15,',
    '21/11/2026,Invoice matching,claude-haiku-4-5,9000,600,success,15,bad date',
    '2026-11-22,,claude-haiku-4-5,9000,600,success,15,no category',
    '2026-11-23,Invoice matching,mystery-model-9,9000,600,success,15,unpriced',
    '2026-11-24,Brand new category,claude-haiku-4-5,abc,600,maybe,,bad number and outcome',
  ].join('\n');

  it('suggests a mapping, reports row errors and warnings, imports the valid rows and changes the analysis', async () => {
    const before = (await call(ctx, 'GET', `/workspaces/finance-operations/analysis?${Q}`)).json();
    const ds = await newDataset('finance-operations', 'Messy import');
    const prev = await upload(ds.id, messy, 'messy.csv');
    expect(prev.columns.map((c: { name: string }) => c.name)).toContain('Workflow');
    expect(prev.mapping.occurred_at).toBe('When');
    const mapping = { ...prev.mapping, task_category: 'Workflow', model: 'LLM', tokens_in: 'Input tokens', tokens_out: 'Output tokens', outcome: 'Result', human_baseline_minutes: 'Human minutes' };
    const val = (await call(ctx, 'POST', `/datasets/${ds.id}/upload/validate`, { upload_id: prev.upload_id, mapping })).json();
    expect(val.validation.valid_count).toBe(3);
    expect(val.validation.error_count).toBe(3);
    const rows = new Set(val.validation.errors.map((e: { row: number }) => e.row));
    expect([...rows].sort()).toEqual([3, 4, 6]);
    expect(val.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'unpriced_model', value: 'mystery-model-9', count: 1 })]));

    const commit = await call(ctx, 'POST', `/datasets/${ds.id}/upload/commit`, { upload_id: prev.upload_id, mapping });
    expect(commit.json()).toMatchObject({ inserted: 3, rejected_count: 3 });
    const recs = (await call(ctx, 'GET', `/datasets/${ds.id}/records?sort=occurred_at:asc`)).json();
    expect(recs.total).toBe(3);
    expect(recs.items[0].tokens_in).toBe(12000);
    expect(recs.items[1].outcome).toBe('success');
    expect(recs.items[0].extra).toEqual({ Notes: 'ok' });

    const after = (await call(ctx, 'GET', `/workspaces/finance-operations/analysis?${Q}`)).json();
    expect(after.analysis.totals.runs).toBe(before.analysis.totals.runs + 3);
    const act = (await call(ctx, 'GET', '/activity')).json().items[0];
    expect(act.summary).toBe('Imported 3 records into "Messy import" from messy.csv; 3 rows skipped');

    // A second file for the same dataset re-uses the mapping.
    const again = await upload(ds.id, messy, 'messy2.csv');
    expect(again.mapping_source).toBe('remembered');
    expect(again.mapping.tokens_in).toBe('Input tokens');
  });

  it('refuses a commit whose required fields are unmapped, empty files and expired uploads', async () => {
    const ds = await newDataset('finance-operations', 'Unmapped');
    const prev = await upload(ds.id, messy);
    const bad = await call(ctx, 'POST', `/datasets/${ds.id}/upload/commit`, { upload_id: prev.upload_id, mapping: { ...prev.mapping, task_category: null } });
    expect(bad.statusCode).toBe(400);
    const mp = multipart('empty.csv', 'a,b\n');
    expect((await call(ctx, 'POST', `/datasets/${ds.id}/upload/preview`, mp.payload, mp.headers)).statusCode).toBe(400);
    const gone = await call(ctx, 'POST', `/datasets/${ds.id}/upload/validate`, { upload_id: '00000000-0000-4000-8000-000000000000', mapping: {} });
    expect(gone.statusCode).toBe(410);
  });

  it('serves a template with the standard headers', async () => {
    const ds = await newDataset('finance-operations', 'Template');
    const tpl = await call(ctx, 'GET', `/datasets/${ds.id}/template.csv`);
    expect(tpl.headers['content-type']).toContain('text/csv');
    expect(tpl.body.split('\n')[0]).toBe(
      'occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,tokens_cached,duration_minutes,outcome,human_baseline_minutes,review_minutes',
    );
    // Example rows use priced models and recent dates, so they import cleanly into the default period.
    const prices = (await call(ctx, 'GET', '/org-defaults')).json().token_prices.map((p: { model: string }) => p.model);
    const rows = tpl.body.trim().split('\n').slice(1).map((l: string) => l.split(','));
    for (const r of rows) {
      expect(prices).toContain(r[4]);
      expect(Date.now() - Date.parse(r[0]!)).toBeLessThan(7 * 86_400_000);
    }
    const direct = await newDataset('finance-operations', 'Template direct', 'direct_tasks');
    expect((await call(ctx, 'GET', `/datasets/${direct.id}/template.csv`)).body.split('\n')[0]).toBe('occurred_at,task_category,task_ref,actor,duration_minutes,outcome');
  });

  it('maps token columns written in any order or abbreviation', () => {
    const m = suggestMapping(['Date', 'Workflow', 'LLM', 'In tok', 'Output toks', 'tokens cached', 'Result'], 'agent_runs');
    expect(m).toMatchObject({ occurred_at: 'Date', task_category: 'Workflow', model: 'LLM', tokens_in: 'In tok', tokens_out: 'Output toks', tokens_cached: 'tokens cached', outcome: 'Result' });
    expect(suggestMapping(['when', 'category', 'tokens out', 'prompt tkns'], 'agent_runs')).toMatchObject({ tokens_out: 'tokens out', tokens_in: 'prompt tkns' });
  });

  it('parses thousands separators strictly and explains ambiguous commas', async () => {
    expect(parseNumber('1,500')).toBe(1500);
    expect(parseNumber('12,345,678.5')).toBe(12345678.5);
    expect(parseNumber('1,5')).toBeNull();
    expect(parseNumber('1.5')).toBe(1.5);
    const ds = await newDataset('finance-operations', 'Commas', 'direct_tasks');
    const prev = await upload(ds.id, 'occurred_at,task_category,duration_minutes\n2026-11-01,Invoice matching,"1,5"\n2026-11-02,Invoice matching,"1,500"');
    expect(prev.validation.error_count).toBe(1);
    expect(prev.validation.errors[0].message).toContain('ambiguous');
  });
});

describe('records: edit, add, delete, issues and export', () => {
  let dsId = '';
  beforeAll(async () => {
    dsId = (await newDataset('engineering-productivity', 'Issues')).id;
    const base = { tokens_in: 100, tokens_out: 10, outcome: 'success' };
    const rows = [
      { occurred_at: '2026-11-02', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', ...base },
      { occurred_at: '2026-11-03', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', ...base },
      { occurred_at: '2026-11-04', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', human_baseline_minutes: 10, ...base },
      { occurred_at: '2026-10-05', task_category: 'Code review', model: 'mystery-model', ...base },
      { occurred_at: '2026-10-06', task_category: 'Code review', model: 'claude-haiku-4-5', ...base, outcome: 'failed' },
    ];
    expect((await call(ctx, 'POST', `/datasets/${dsId}/records`, { records: rows })).statusCode).toBe(201);
  });

  it('filters by issue and date range and reports "N of M"', async () => {
    const all = (await call(ctx, 'GET', `/datasets/${dsId}/records?limit=1`)).json();
    expect(all).toMatchObject({ total: 5, total_all: 5 });
    const missing = (await call(ctx, 'GET', `/datasets/${dsId}/records?issue=missing_baseline`)).json();
    expect(missing).toMatchObject({ total: 2, total_all: 5 });
    expect(missing.items.every((r: { issues: string[] }) => r.issues.includes('missing_baseline'))).toBe(true);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?issue=unpriced_model`)).json().items.map((r: { model: string }) => r.model)).toEqual(['mystery-model']);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?issue=failed`)).json().total).toBe(1);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?issue=any`)).json().total).toBe(4);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?from=2026-11-01&to=2026-11-30`)).json().total).toBe(3);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?issue=bogus`)).statusCode).toBe(400);
    const list = (await call(ctx, 'GET', '/datasets?workspace=engineering-productivity')).json().items;
    expect(list.find((d: { id: string }) => d.id === dsId).issue_count).toBe(3);
  });

  it('edits a cell, validates edits, adds and deletes records', async () => {
    const rec = (await call(ctx, 'GET', `/datasets/${dsId}/records?issue=missing_baseline&limit=1`)).json().items[0];
    const edit = await call(ctx, 'PATCH', `/records/${rec.id}`, { human_baseline_minutes: 20 });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().human_baseline_minutes).toBe(20);
    expect((await call(ctx, 'GET', '/activity')).json().items[0].summary).toContain('Edited human_baseline_minutes');
    expect((await call(ctx, 'PATCH', `/records/${rec.id}`, { outcome: 'maybe' })).statusCode).toBe(400);
    expect((await call(ctx, 'PATCH', `/records/${rec.id}`, { occurred_at: '2026-02-30' })).statusCode).toBe(400);

    const added = await call(ctx, 'POST', `/datasets/${dsId}/records`, { occurred_at: '2026-11-10', task_category: 'Code review', model: 'claude-haiku-4-5', tokens_in: 5, tokens_out: 5, outcome: 'partial' });
    expect(added.statusCode).toBe(201);
    expect((await call(ctx, 'POST', `/datasets/${dsId}/records`, { task_category: 'x' })).statusCode).toBe(400);
    expect((await call(ctx, 'DELETE', `/records/${added.json().id}`)).statusCode).toBe(200);
    expect((await call(ctx, 'DELETE', `/records/${added.json().id}`)).statusCode).toBe(404);

    const two = (await call(ctx, 'GET', `/datasets/${dsId}/records?limit=2`)).json().items.map((r: { id: string }) => r.id);
    const del = await call(ctx, 'POST', `/datasets/${dsId}/records/bulk-delete`, { ids: two });
    expect(del.json().deleted_count).toBe(2);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records`)).json().total).toBe(3);
    // Undo restores them.
    const restore = await call(ctx, 'POST', `/datasets/${dsId}/records`, { records: del.json().deleted.map((r: Record<string, unknown>) => ({ ...r, id: undefined })) });
    expect(restore.statusCode).toBe(201);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records`)).json().total).toBe(5);
  });

  it('rejects NUL bytes, bad cursors and bad sorts with 400', async () => {
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?q=a%00b`)).statusCode).toBe(400);
    const huge = Buffer.from('1e30').toString('base64url');
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?cursor=${huge}`)).statusCode).toBe(400);
    expect((await call(ctx, 'GET', `/datasets/${dsId}/records?sort=extra`)).statusCode).toBe(400);
    expect((await call(ctx, 'POST', `/datasets/${dsId}/records`, { task_category: 'a\u0000b' })).statusCode).toBe(400);
  });
});

describe('CSV export', () => {
  it('escapes and unescapes formula cells symmetrically', () => {
    for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx']) {
      expect(csvSafe(v)).toBe(`'${v}`);
      expect(csvUnescape(String(csvSafe(v)))).toBe(v);
    }
    expect(csvSafe('plain')).toBe('plain');
    expect(csvSafe(-5)).toBe(-5);
  });

  it('exports dangerous cells prefixed, keeps extra columns, and re-imports unchanged', async () => {
    const ds = await newDataset('finance-operations', 'Données à risque');
    const csv = [
      'occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,outcome,Region',
      '2026-11-03T09:00:00Z,Invoice matching,"=HYPERLINK(""http://evil"")",@bot,claude-haiku-4-5,100,10,success,=EU',
      '2026-11-04T09:00:00Z,Invoice matching,+44,-cmd,claude-haiku-4-5,100,10,success,US',
    ].join('\n');
    const prev = await upload(ds.id, csv, 'risky.csv');
    await call(ctx, 'POST', `/datasets/${ds.id}/upload/commit`, { upload_id: prev.upload_id, mapping: prev.mapping });
    const exp = await call(ctx, 'GET', `/datasets/${ds.id}/export.csv`);
    expect(exp.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(exp.body).toContain("'@bot");
    expect(exp.body).toContain("'+44");
    expect(exp.body.split('\n')[0]).toContain(',Region');
    expect(exp.headers['content-disposition']).toContain('filename="donnees-a-risque.csv"');
    expect(exp.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('données-à-risque.csv')}`);

    const ds2 = await newDataset('finance-operations', 'Round trip');
    const prev2 = await upload(ds2.id, exp.body, 'back.csv');
    await call(ctx, 'POST', `/datasets/${ds2.id}/upload/commit`, { upload_id: prev2.upload_id, mapping: prev2.mapping });
    const strip = (r: Record<string, unknown>) => ({ ...r, id: undefined, dataset_id: undefined, issues: undefined });
    const a = (await call(ctx, 'GET', `/datasets/${ds.id}/records?sort=occurred_at:asc`)).json().items.map(strip);
    const b = (await call(ctx, 'GET', `/datasets/${ds2.id}/records?sort=occurred_at:asc`)).json().items.map(strip);
    expect(b).toEqual(a);
    expect(a[0].task_ref).toBe('=HYPERLINK("http://evil")');
    expect(a[0].extra).toEqual({ Region: '=EU' });

    const filtered = await call(ctx, 'GET', `/datasets/${ds.id}/export.csv?q=cmd`);
    expect(filtered.body.trim().split('\n')).toHaveLength(2);
    expect(filtered.headers['content-disposition']).toContain('-filtered');
  });
});
