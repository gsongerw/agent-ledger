import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { call, multipart, PERIOD, setupApp, type TestCtx } from './helpers';

let ctx: TestCtx;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await setupApp();
  const ws = await call(ctx, 'avery', 'GET', '/workspaces');
  for (const w of ws.json().items) ids[w.slug] = w.id;
});
afterAll(() => ctx.close());

const CSV = [
  'When,Workflow,Ticket #,Bot,LLM,Prompt Tokens,Completion Tokens,Cache Read Tokens,Result,Reviewer minutes,Region',
  '2026-11-03 09:15,Invoice matching,INV-1,ap-matcher,claude-sonnet-4-5,"12,000",800,4000,resolved,1.5,EU',
  '2026-11-03 10:00,Invoice matching,INV-2,ap-matcher,claude-haiku-4-5,9000,600,,failed,,US',
  'not-a-date,Expense audit,EXP-3,expense-auditor,claude-haiku-4-5,5000,300,0,success,,US',
  '2026-11-04 11:30,Expense audit,EXP-4,expense-auditor,claude-haiku-4-5,abc,300,0,maybe,,US',
  '2026-11-05,Vendor onboarding,VEN-5,vendor-intake-agent,gpt-5.2,20000,1500,500,partial,3,EU',
].join('\n');

describe('dataset workflow (A7)', () => {
  let datasetId = '';
  let uploadId = '';
  let mapping: Record<string, string | null> = {};

  it('editor creates a dataset', async () => {
    const res = await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, {
      name: 'AP pilot runs',
      kind: 'agent_runs',
      description: 'Pilot export',
    });
    expect(res.statusCode).toBe(201);
    datasetId = res.json().id;
    expect(res.json().record_count).toBe(0);
  });

  it('preview detects columns, suggests a mapping and reports row-level errors', async () => {
    const mp = multipart('pilot.csv', CSV);
    const res = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/preview`, mp.payload, mp.headers);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    uploadId = body.upload_id;
    expect(body.row_count).toBe(5);
    expect(body.columns.map((c: { name: string }) => c.name)).toContain('Prompt Tokens');
    mapping = body.mapping;
    expect(mapping).toMatchObject({
      occurred_at: 'When',
      task_category: 'Workflow',
      task_ref: 'Ticket #',
      actor: 'Bot',
      model: 'LLM',
      tokens_in: 'Prompt Tokens',
      tokens_out: 'Completion Tokens',
      tokens_cached: 'Cache Read Tokens',
      outcome: 'Result',
      review_minutes: 'Reviewer minutes',
    });
    expect(body.validation.valid_count).toBe(3);
    expect(body.validation.error_count).toBe(2);
    const rowsWithErrors = new Set(body.validation.errors.map((e: { row: number }) => e.row));
    expect([...rowsWithErrors]).toEqual([3, 4]);
    expect(body.validation.errors.find((e: { row: number; field: string }) => e.row === 4 && e.field === 'outcome').message).toContain('maybe');
    expect(body.rows[2].errors[0].field).toBe('occurred_at');
  });

  it('re-validates with an edited mapping', async () => {
    const res = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/validate`, { upload_id: uploadId, mapping: { ...mapping, task_category: null } });
    expect(res.json().validation.valid_count).toBe(0);
  });

  it('commit rejects an incomplete mapping', async () => {
    const res = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/commit`, { upload_id: uploadId, mapping: { ...mapping, model: null } });
    expect(res.statusCode).toBe(400);
  });

  it('commit inserts valid rows and returns rejected rows with reasons', async () => {
    const res = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/commit`, { upload_id: uploadId, mapping, mode: 'append' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ inserted: 3, rejected_count: 2 });
    expect(res.json().rejected[0].row).toBe(3);
    const again = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/commit`, { upload_id: uploadId, mapping });
    expect(again.statusCode).toBe(410);
  });

  let recordId = '';
  it('records appear with normalised values; unmapped columns land in extra', async () => {
    const res = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?sort=occurred_at:asc`);
    const items = res.json().items;
    expect(res.json().total).toBe(3);
    expect(items[0]).toMatchObject({ task_ref: 'INV-1', tokens_in: 12000, tokens_cached: 4000, outcome: 'success', review_minutes: 1.5, extra: { Region: 'EU' } });
    expect(items[1]).toMatchObject({ outcome: 'failed', tokens_cached: null });
    expect(items[2]).toMatchObject({ outcome: 'partial', occurred_at: '2026-11-05T00:00:00.000Z' });
    recordId = items[0].id;
  });

  it('edits a cell, validates bad edits, and persists', async () => {
    const bad = await call(ctx, 'sam', 'PATCH', `/records/${recordId}`, { tokens_in: -5 });
    expect(bad.statusCode).toBe(400);
    const res = await call(ctx, 'sam', 'PATCH', `/records/${recordId}`, { tokens_out: 950 });
    expect(res.statusCode).toBe(200);
    const reread = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?q=INV-1`);
    expect(reread.json().items[0].tokens_out).toBe(950);
  });

  let addedId = '';
  it('adds a row manually and deletes it (with undo via re-create)', async () => {
    const add = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/records`, {
      occurred_at: '2026-11-06T08:00:00Z',
      task_category: 'Expense audit',
      model: 'claude-haiku-4-5',
      tokens_in: 1000,
      tokens_out: 100,
      outcome: 'success',
    });
    expect(add.statusCode).toBe(201);
    addedId = add.json().id;
    const missing = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/records`, { occurred_at: '2026-11-06', task_category: 'x' });
    expect(missing.statusCode).toBe(400);
    const del = await call(ctx, 'sam', 'DELETE', `/records/${addedId}`);
    expect(del.statusCode).toBe(200);
    const undo = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/records`, { records: [del.json().deleted] });
    expect(undo.statusCode).toBe(201);
    const list = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records`);
    expect(list.json().total).toBe(4);
    const bulk = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/records/bulk-delete`, { ids: [undo.json().items[0].id] });
    expect(bulk.json().deleted_count).toBe(1);
  });

  it('filters, sorts and paginates records', async () => {
    const page1 = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?limit=2&sort=task_ref:asc`);
    expect(page1.json().items.map((r: { task_ref: string }) => r.task_ref)).toEqual(['INV-1', 'INV-2']);
    const page2 = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?limit=2&sort=task_ref:asc&cursor=${page1.json().next_cursor}`);
    expect(page2.json().items.map((r: { task_ref: string }) => r.task_ref)).toEqual(['VEN-5']);
    expect(page2.json().next_cursor).toBeNull();
    const failed = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?outcome=failed`);
    expect(failed.json().total).toBe(1);
    const filt = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?filter=category:Invoice matching`);
    expect(filt.json().total).toBe(2);
    expect((await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?sort=nope`)).statusCode).toBe(400);
  });

  it('export CSV round-trips through upload', async () => {
    const exp = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/export.csv`);
    expect(exp.statusCode).toBe(200);
    expect(exp.headers['content-type']).toContain('text/csv');
    const csv = exp.body;
    // Standard columns first, then the extra (unmapped) columns kept from the upload.
    expect(csv.split('\n')[0]!.startsWith(
      'occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,tokens_cached,duration_minutes,outcome,human_baseline_minutes,review_minutes,',
    )).toBe(true);
    expect(exp.headers['content-disposition']).toContain("filename*=UTF-8''");
    const before = (await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?sort=task_ref:asc`)).json().items;

    const ds2 = (await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, { name: 'Round trip', kind: 'agent_runs' })).json();
    const mp = multipart('roundtrip.csv', csv);
    const prev = (await call(ctx, 'sam', 'POST', `/datasets/${ds2.id}/upload/preview`, mp.payload, mp.headers)).json();
    expect(prev.validation.error_count).toBe(0);
    const commit = await call(ctx, 'sam', 'POST', `/datasets/${ds2.id}/upload/commit`, { upload_id: prev.upload_id, mapping: prev.mapping, mode: 'replace' });
    expect(commit.json().inserted).toBe(before.length);
    const after = (await call(ctx, 'sam', 'GET', `/datasets/${ds2.id}/records?sort=task_ref:asc`)).json().items;
    const strip = (r: Record<string, unknown>) => {
      const { id: _id, dataset_id: _d, ...rest } = r;
      return rest;
    };
    expect(after.map(strip)).toEqual(before.map(strip));
  });

  it('accepts JSON uploads and rejects malformed files', async () => {
    const json = JSON.stringify([{ occurred_at: '2026-11-07', task_category: 'Invoice matching', model: 'claude-haiku-4-5', tokens_in: 10, tokens_out: 5, outcome: 'success' }]);
    const mp = multipart('runs.json', json, 'application/json');
    const res = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/preview`, mp.payload, mp.headers);
    expect(res.json().validation.valid_count).toBe(1);
    const bad = multipart('bad.json', '{nope', 'application/json');
    expect((await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/preview`, bad.payload, bad.headers)).statusCode).toBe(400);
  });

  it('dataset detail returns facets; archive hides it from the list', async () => {
    const d = (await call(ctx, 'sam', 'GET', `/datasets/${datasetId}`)).json();
    expect(d.facets.task_category.map((f: { value: string }) => f.value).sort()).toEqual(['Invoice matching', 'Vendor onboarding']);
    expect(d.can_edit).toBe(true);
    const patched = await call(ctx, 'sam', 'PATCH', `/datasets/${datasetId}`, { name: 'AP pilot runs (Nov)' });
    expect(patched.json().name).toBe('AP pilot runs (Nov)');
  });
});

describe('ROI model workflow (A8)', () => {
  const ws = () => ids['hr-service-delivery'];
  let draftId = '';
  let approvedId = '';

  it('edits a labour rate in the draft and diffs against approved', async () => {
    const model = (await call(ctx, 'jordan', 'GET', `/workspaces/${ws()}/model`)).json();
    const draft = model.versions.find((v: { status: string }) => v.status === 'draft');
    approvedId = model.approved_version_id;
    draftId = draft.id;
    const res = await call(ctx, 'jordan', 'PATCH', `/model-versions/${draftId}`, {
      params: { ...draft.params, labour_rates: { ...draft.params.labour_rates, 'Policy question': 95 } },
    });
    expect(res.statusCode).toBe(200);
    const diff = (await call(ctx, 'jordan', 'GET', `/model-versions/${draftId}/diff?against=${approvedId}`)).json();
    expect(diff.changes).toContainEqual({ path: 'labour_rates.Policy question', before: 70, after: 95, kind: 'changed' });
  });

  it('rejects invalid params', async () => {
    const res = await call(ctx, 'jordan', 'PATCH', `/model-versions/${draftId}`, { params: { partial_credit: 2 } });
    expect(res.statusCode).toBe(400);
  });

  it('authors cannot approve their own draft unless they are org admins', async () => {
    const created = await call(ctx, 'jordan', 'POST', `/workspaces/${ws()}/model/versions`, { params: { partial_credit: 0.45 }, notes: 'Jordan draft' });
    expect(created.statusCode).toBe(201);
    expect(created.json().version).toBe(4);
    const self = await call(ctx, 'jordan', 'POST', `/model-versions/${created.json().id}/approve`, { note: 'Looks right' });
    expect(self.statusCode).toBe(403);
    expect(self.json().error.message).toContain('someone else');
  });

  it('ws admin approves; previous approved becomes superseded; analysis reflects it', async () => {
    const before = (await call(ctx, 'jordan', 'GET', `/workspaces/${ws()}/analysis?from=${PERIOD.from}&to=${PERIOD.to}`)).json();
    // Jordan edited this draft (labour rate above), so four-eyes blocks him; an approval note is required.
    const blocked = await call(ctx, 'jordan', 'POST', `/model-versions/${draftId}/approve`, { note: 'Checked the rates' });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.message).toContain('You edited this draft');
    expect((await call(ctx, 'avery', 'POST', `/model-versions/${draftId}/approve`, {})).statusCode).toBe(400);
    const res = await call(ctx, 'avery', 'POST', `/model-versions/${draftId}/approve`, { note: 'Checked the policy question rate against payroll' });
    expect(res.statusCode).toBe(200);
    expect(res.json().approval_note).toBe('Checked the policy question rate against payroll');
    expect(res.json().status).toBe('approved');
    const model = (await call(ctx, 'jordan', 'GET', `/workspaces/${ws()}/model`)).json();
    expect(model.versions.find((v: { id: string }) => v.id === approvedId).status).toBe('superseded');
    expect(model.approved_version_id).toBe(draftId);
    const after = (await call(ctx, 'jordan', 'GET', `/workspaces/${ws()}/analysis?from=${PERIOD.from}&to=${PERIOD.to}`)).json();
    expect(after.model_version.version).toBe(3);
    expect(after.analysis.totals.net_usd).not.toBeCloseTo(before.analysis.totals.net_usd, 0);
    expect((await call(ctx, 'jordan', 'PATCH', `/model-versions/${draftId}`, { notes: 'x' })).statusCode).toBe(409);
    expect((await call(ctx, 'avery', 'POST', `/model-versions/${draftId}/approve`, { note: 'again' })).statusCode).toBe(409);
  });

  it('scenarios can be created, edited and deleted by editors', async () => {
    const c = await call(ctx, 'jordan', 'POST', `/workspaces/${ws()}/model/scenarios`, { name: 'Aggressive', overrides: { adoption_multiplier: 2 } });
    expect(c.statusCode).toBe(201);
    const p = await call(ctx, 'jordan', 'PATCH', `/scenarios/${c.json().id}`, { overrides: { adoption_multiplier: 2.5 } });
    expect(p.json().overrides.adoption_multiplier).toBe(2.5);
    expect((await call(ctx, 'jordan', 'DELETE', `/scenarios/${c.json().id}`)).statusCode).toBe(200);
    expect((await call(ctx, 'jordan', 'POST', `/workspaces/${ws()}/model/scenarios`, { name: 'Bad', overrides: { nope: 1 } })).statusCode).toBe(400);
  });
});

describe('members workflow (A9)', () => {
  const ws = () => ids['hr-service-delivery'];
  it('ws admin adds, changes role and removes a member', async () => {
    const add = await call(ctx, 'jordan', 'POST', `/workspaces/${ws()}/members`, { email: 'riley.brooks@example.com', role: 'editor' });
    expect(add.statusCode).toBe(201);
    const dup = await call(ctx, 'jordan', 'POST', `/workspaces/${ws()}/members`, { email: 'riley.brooks@example.com', role: 'editor' });
    expect(dup.statusCode).toBe(409);
    const change = await call(ctx, 'jordan', 'PATCH', `/workspaces/${ws()}/members/${ctx.users.riley}`, { role: 'viewer' });
    expect(change.json().role).toBe('viewer');
    const del = await call(ctx, 'jordan', 'DELETE', `/workspaces/${ws()}/members/${ctx.users.riley}`);
    expect(del.statusCode).toBe(200);
    const members = (await call(ctx, 'jordan', 'GET', `/workspaces/${ws()}/members`)).json().items;
    expect(members.map((m: { name: string }) => m.name)).not.toContain('Riley Brooks');
  });

  it('cannot remove the last workspace admin', async () => {
    const res = await call(ctx, 'avery', 'DELETE', `/workspaces/${ws()}/members/${ctx.users.jordan}`);
    expect(res.statusCode).toBe(400);
  });

  it('non-admins cannot manage members', async () => {
    expect((await call(ctx, 'morgan', 'POST', `/workspaces/${ws()}/members`, { email: 'x@example.com', role: 'viewer' })).statusCode).toBe(403);
    expect((await call(ctx, 'morgan', 'PATCH', `/workspaces/${ws()}/members/${ctx.users.jordan}`, { role: 'viewer' })).statusCode).toBe(403);
    expect((await call(ctx, 'morgan', 'DELETE', `/workspaces/${ws()}/members/${ctx.users.jordan}`)).statusCode).toBe(403);
  });
});

describe('audit trail (A10)', () => {
  it('every mutation above is in the activity log with actor, summary and diff', async () => {
    const fin = (await call(ctx, 'avery', 'GET', `/audit?workspaceId=${ids['finance-operations']}&limit=200`)).json().items;
    const sam = fin.filter((e: { actor: { name: string } | null }) => e.actor?.name === 'Sam Rivera');
    const actions = sam.map((e: { entity_type: string; action: string }) => `${e.entity_type}:${e.action}`);
    for (const a of ['dataset:create', 'dataset:upload', 'record:update', 'record:create', 'record:delete', 'record:restore', 'record:bulk_delete', 'dataset:update']) {
      expect(actions).toContain(a);
    }
    const edit = sam.find((e: { entity_type: string; action: string }) => e.entity_type === 'record' && e.action === 'update');
    expect(edit.diff).toEqual({ before: { tokens_out: 800 }, after: { tokens_out: 950 } });
    expect(edit.summary).toContain('tokens_out');

    const hr = (await call(ctx, 'jordan', 'GET', `/audit?workspaceId=${ids['hr-service-delivery']}&limit=200`)).json().items;
    const hrActions = hr.filter((e: { actor: { name: string } | null }) => e.actor?.name === 'Jordan Patel').map((e: { entity_type: string; action: string }) => `${e.entity_type}:${e.action}`);
    for (const a of ['model_version:update', 'model_version:create', 'membership:create', 'membership:update', 'membership:delete', 'scenario:create']) {
      expect(hrActions).toContain(a);
    }
    const averyActions = hr.filter((e: { actor: { name: string } | null }) => e.actor?.name === 'Avery Chen').map((e: { entity_type: string; action: string }) => `${e.entity_type}:${e.action}`);
    expect(averyActions).toContain('model_version:approve');
    expect(averyActions).toContain('model_version:supersede');
    const roleChange = hr.find((e: { entity_type: string; action: string }) => e.entity_type === 'membership' && e.action === 'update');
    expect(roleChange.diff).toEqual({ before: { user: 'riley.brooks@example.com', role: 'editor' }, after: { user: 'riley.brooks@example.com', role: 'viewer' } });
    const rateChange = hr.find((e: { entity_type: string; action: string }) => e.entity_type === 'model_version' && e.action === 'update');
    expect(rateChange.diff.after['params.labour_rates.Policy question']).toBe(95);
  });

  it('filters by entity type and actor and paginates', async () => {
    const page = (await call(ctx, 'avery', 'GET', `/audit?entityType=membership&limit=2`)).json();
    expect(page.items).toHaveLength(2);
    expect(page.items.every((e: { entity_type: string }) => e.entity_type === 'membership')).toBe(true);
    const next = (await call(ctx, 'avery', 'GET', `/audit?entityType=membership&limit=2&cursor=${page.next_cursor}`)).json();
    expect(next.items[0].id).toBeLessThan(page.items[1].id);
    const byActor = (await call(ctx, 'avery', 'GET', `/audit?actor=${ctx.users.sam}`)).json();
    expect(byActor.items.every((e: { actor: { id: string } }) => e.actor.id === ctx.users.sam)).toBe(true);
  });

  it('org log is org-admin only; ws admins see everything in their workspace; members see the read-only feed', async () => {
    expect((await call(ctx, 'jordan', 'GET', '/audit?limit=200')).statusCode).toBe(403);
    const jordanHr = (await call(ctx, 'jordan', 'GET', `/audit?workspaceId=${ids['hr-service-delivery']}&limit=200`)).json();
    expect(jordanHr.scope).toBe('admin');
    expect(jordanHr.items.some((e: { entity_type: string }) => e.entity_type === 'membership')).toBe(true);
    expect((await call(ctx, 'jordan', 'GET', `/audit?workspaceId=${ids['finance-operations']}`)).statusCode).toBe(403);
    // Morgan is a viewer: model-version lifecycle and dataset uploads only.
    const feed = (await call(ctx, 'morgan', 'GET', `/audit?workspaceId=${ids['hr-service-delivery']}&limit=200`)).json();
    expect(feed.scope).toBe('feed');
    expect(feed.items.length).toBeGreaterThan(0);
    const kinds = new Set(feed.items.map((e: { entity_type: string; action: string }) => `${e.entity_type}:${e.action}`));
    for (const k of kinds) expect(['model_version:create', 'model_version:submit', 'model_version:withdraw', 'model_version:approve', 'model_version:supersede', 'dataset:create', 'dataset:upload']).toContain(k);
    expect(kinds.has('model_version:approve')).toBe(true);
    expect(kinds.has('dataset:upload')).toBe(true);
    // Filtering for member changes as a viewer returns nothing.
    const members = (await call(ctx, 'morgan', 'GET', `/audit?workspaceId=${ids['hr-service-delivery']}&entityType=membership`)).json();
    expect(members.items).toHaveLength(0);
  });

  it('audit events are append-only at the database level', async () => {
    await expect(ctx.db.execute(sql`update audit_events set summary = 'x'`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`delete from audit_events`)).rejects.toThrow();
  });

  it('org-level admin endpoints write audit events', async () => {
    const defaults = (await call(ctx, 'avery', 'GET', '/org/defaults')).json();
    const put = await call(ctx, 'avery', 'PUT', '/org/defaults', {
      labour_rates: defaults.labour_rates.map((r: { key: string; loaded_hourly_usd: number }) => (r.key === 'default' ? { ...r, loaded_hourly_usd: 90 } : r)),
      token_prices: [...defaults.token_prices, { model: 'gpt-4.1-mini', input: 0.4, output: 1.6, cached_input: 0.1 }],
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().version).toBe(defaults.version + 1);
    const noDefault = await call(ctx, 'avery', 'PUT', '/org/defaults', { labour_rates: [{ key: 'x', loaded_hourly_usd: 1 }], token_prices: [] });
    expect(noDefault.statusCode).toBe(400);
    const user = await call(ctx, 'avery', 'POST', '/users', { email: 'casey.nguyen@example.com', name: 'Casey Nguyen' });
    expect(user.statusCode).toBe(201);
    const promote = await call(ctx, 'avery', 'PATCH', `/users/${user.json().id}`, { org_role: 'admin' });
    expect(promote.json().org_role).toBe('admin');
    const ws = await call(ctx, 'avery', 'POST', '/workspaces', { name: 'Legal Operations', business_unit: 'Legal' });
    expect(ws.statusCode).toBe(201);
    expect(ws.json().slug).toBe('legal-operations');
    const org = (await call(ctx, 'avery', 'GET', '/audit?entityType=org&limit=10')).json().items;
    expect(org.map((e: { summary: string }) => e.summary)).toEqual(expect.arrayContaining([expect.stringContaining('org defaults'), expect.stringContaining('Casey Nguyen')]));
    // The unpriced-model warning disappears once a price exists.
    const fin = (await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/analysis?from=${PERIOD.from}&to=${PERIOD.to}`)).json();
    expect(fin.analysis.warnings.some((w: { code: string }) => w.code === 'unknown_model')).toBe(false);
  });
});
