import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { call, setupApp, type TestCtx } from './helpers';

let ctx: TestCtx;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await setupApp();
  const ws = await call(ctx, 'avery', 'GET', '/workspaces');
  for (const w of ws.json().items) ids[w.slug] = w.id;
  const ds = await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/datasets`);
  ids.financeDataset = ds.json().items.find((d: { kind: string }) => d.kind === 'agent_runs').id;
  const rec = await call(ctx, 'avery', 'GET', `/datasets/${ids.financeDataset}/records?limit=1`);
  ids.financeRecord = rec.json().items[0].id;
  const model = await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/model`);
  ids.financeDraft = model.json().versions.find((v: { status: string }) => v.status === 'draft').id;
});
afterAll(() => ctx.close());

describe('health and auth', () => {
  it('healthz is public and returns 200', async () => {
    const res = await call(ctx, null, 'GET', '/healthz');
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('lists the five seeded personas for dev login', async () => {
    const res = await call(ctx, null, 'GET', '/auth/dev-users');
    expect(res.json().items.map((u: { name: string }) => u.name).sort()).toEqual([
      'Avery Chen',
      'Jordan Patel',
      'Morgan Lee',
      'Riley Brooks',
      'Sam Rivera',
    ]);
  });

  it('requires a session for API calls', async () => {
    const res = await call(ctx, null, 'GET', '/workspaces');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthenticated');
  });

  it('rejects a tampered session cookie', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: `al_session=${ctx.users.avery}.1` } });
    expect(res.statusCode).toBe(401);
  });

  it('session endpoint answers 200 for anonymous and signed-in users', async () => {
    const anon = await call(ctx, null, 'GET', '/auth/session');
    expect(anon.statusCode).toBe(200);
    expect(anon.json()).toMatchObject({ authenticated: false, user: null, auth_mode: 'dev' });
    const jordan = await call(ctx, 'jordan', 'GET', '/auth/session');
    expect(jordan.statusCode).toBe(200);
    expect(jordan.json()).toMatchObject({ authenticated: true, user: { email: 'jordan.patel@example.com' } });
    expect(jordan.json().memberships).toHaveLength(2);
  });

  it('each persona can sign in and sees their memberships', async () => {
    const expectations: Record<string, { org_role: string; workspaces: number }> = {
      avery: { org_role: 'admin', workspaces: 4 },
      jordan: { org_role: 'member', workspaces: 2 },
      sam: { org_role: 'member', workspaces: 1 },
      morgan: { org_role: 'member', workspaces: 4 },
      riley: { org_role: 'member', workspaces: 1 },
    };
    for (const [who, exp] of Object.entries(expectations)) {
      const res = await call(ctx, who, 'GET', '/auth/me');
      expect(res.statusCode).toBe(200);
      expect(res.json().user.org_role).toBe(exp.org_role);
      expect(res.json().memberships).toHaveLength(exp.workspaces);
      expect(res.json().auth_mode).toBe('dev');
    }
  });

  it('logout clears the cookie and revokes the session server-side', async () => {
    const cookie = await ctx.freshLogin('sam');
    const headers = { cookie, 'sec-fetch-site': 'same-origin' };
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers })).statusCode).toBe(200);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.find((c) => c.name === 'al_session')?.value).toBe('');
    // Replaying the old cookie no longer works.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers })).statusCode).toBe(401);
  });

  it('rejects cross-origin mutations (CSRF)', async () => {
    const res = await call(ctx, 'avery', 'PATCH', '/org', { name: 'Evil' }, { origin: 'https://evil.example', host: 'localhost:3000' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_rejected');
    const ok = await call(ctx, 'avery', 'PATCH', '/org', { name: 'Example Corp' }, { origin: 'http://localhost:3000', host: 'localhost:3000' });
    expect(ok.statusCode).toBe(200);
  });

  it('returns the documented error shape for validation errors', async () => {
    const res = await call(ctx, 'avery', 'POST', '/workspaces', { name: '' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: 'validation_error' });
    expect(res.json().error.details[0].path).toBe('name');
  });
});

describe('viewer cannot edit (A4)', () => {
  const cases: [string, 'POST' | 'PATCH' | 'PUT' | 'DELETE', () => string, unknown][] = [
    ['create dataset', 'POST', () => `/workspaces/${ids['finance-operations']}/datasets`, { name: 'x', kind: 'agent_runs' }],
    ['edit dataset', 'PATCH', () => `/datasets/${ids.financeDataset}`, { name: 'x' }],
    ['archive dataset', 'DELETE', () => `/datasets/${ids.financeDataset}`, undefined],
    ['add record', 'POST', () => `/datasets/${ids.financeDataset}/records`, { occurred_at: '2026-11-01', task_category: 'x' }],
    ['edit record', 'PATCH', () => `/records/${ids.financeRecord}`, { task_category: 'x' }],
    ['delete record', 'DELETE', () => `/records/${ids.financeRecord}`, undefined],
    ['bulk delete', 'POST', () => `/datasets/${ids.financeDataset}/records/bulk-delete`, { ids: [ids.financeRecord] }],
    ['create draft', 'POST', () => `/workspaces/${ids['finance-operations']}/model/versions`, { params: {} }],
    ['edit draft', 'PATCH', () => `/model-versions/${ids.financeDraft}`, { notes: 'x' }],
    ['approve', 'POST', () => `/model-versions/${ids.financeDraft}/approve`, undefined],
    ['create scenario', 'POST', () => `/workspaces/${ids['finance-operations']}/model/scenarios`, { name: 'x', overrides: {} }],
    ['add member', 'POST', () => `/workspaces/${ids['finance-operations']}/members`, { email: 'a@example.com', role: 'viewer' }],
    ['edit workspace', 'PATCH', () => `/workspaces/${ids['finance-operations']}`, { name: 'xx' }],
    ['org defaults', 'PUT', () => '/org/defaults', { labour_rates: [{ key: 'default', loaded_hourly_usd: 1 }], token_prices: [] }],
    ['create workspace', 'POST', () => '/workspaces', { name: 'New ws' }],
    ['create user', 'POST', () => '/users', { email: 'b@example.com', name: 'B' }],
  ];
  for (const [label, method, url, body] of cases) {
    it(`viewer gets 403 on ${label}`, async () => {
      const res = await call(ctx, 'morgan', method, url(), body);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('forbidden');
    });
  }

  it('viewer can read analysis, datasets and the model', async () => {
    for (const url of [
      `/workspaces/${ids['finance-operations']}/analysis`,
      `/workspaces/${ids['finance-operations']}/datasets`,
      `/workspaces/${ids['finance-operations']}/model`,
      `/datasets/${ids.financeDataset}/records?limit=5`,
    ]) {
      expect((await call(ctx, 'morgan', 'GET', url)).statusCode).toBe(200);
    }
    const model = await call(ctx, 'morgan', 'GET', `/workspaces/${ids['finance-operations']}/model`);
    expect(model.json().permissions).toMatchObject({ can_edit: false, can_approve: false });
  });

  it('non-members get 403 on workspaces they do not belong to', async () => {
    const res = await call(ctx, 'sam', 'GET', `/workspaces/${ids['hr-service-delivery']}/analysis`);
    expect(res.statusCode).toBe(403);
  });

  it('editor cannot approve or manage members; admin-only org endpoints are protected', async () => {
    expect((await call(ctx, 'sam', 'POST', `/model-versions/${ids.financeDraft}/approve`)).statusCode).toBe(403);
    expect((await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/members`, { email: 'c@example.com', role: 'viewer' })).statusCode).toBe(403);
    expect((await call(ctx, 'sam', 'GET', '/users')).statusCode).toBe(403);
    expect((await call(ctx, 'sam', 'GET', '/audit')).statusCode).toBe(403);
  });

  it('nothing was written by rejected calls', async () => {
    const [row] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events where actor_user_id = ${ctx.users.morgan}`);
    expect(Number(row!.n)).toBe(0);
  });
});

describe('header auth mode', () => {
  it('trusts X-Forwarded-Email and auto-provisions a member with no access', async () => {
    const h = await setupApp({ authMode: 'header', seed: false });
    try {
      const anon = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
      expect(anon.statusCode).toBe(401);
      expect((await h.app.inject({ method: 'GET', url: '/api/v1/auth/dev-users' })).statusCode).toBe(404);
      const res = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-forwarded-email': 'New.Person@Example.com' } });
      expect(res.statusCode).toBe(200);
      expect(res.json().user).toMatchObject({ email: 'new.person@example.com', name: 'New Person', org_role: 'member' });
      expect(res.json().memberships).toEqual([]);
      const ws = await h.app.inject({ method: 'GET', url: '/api/v1/workspaces', headers: { 'x-forwarded-email': 'new.person@example.com' } });
      expect(ws.json().items).toEqual([]);
      const existing = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-forwarded-email': 'avery.chen@example.com' } });
      expect(existing.json().user.org_role).toBe('admin');
    } finally {
      await h.close();
    }
  });
});
