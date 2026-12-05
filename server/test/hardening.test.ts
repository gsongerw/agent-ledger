/**
 * Round-2 regressions: validator defects 1–16, the security findings, the
 * governance decision (read-only feed for members) and the new workflows
 * (approval requests, bulk edit, setup checklist, upload warnings).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { generateSampleData } from '@agent-ledger/seed';
import { call, multipart, PERIOD, setupApp, type TestCtx } from './helpers';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { emailFromHeader } from '../src/services/session';
import { parseNumber } from '../src/services/records';
import { csvSafe, csvUnescape } from '../src/csv';
import { seedDatabase } from '../src/services/seed';

let ctx: TestCtx;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await setupApp();
  const ws = await call(ctx, 'avery', 'GET', '/workspaces');
  for (const w of ws.json().items) ids[w.slug] = w.id;
});
afterAll(() => ctx.close());

async function model(slug: string) {
  return (await call(ctx, 'avery', 'GET', `/workspaces/${ids[slug]}/model`)).json() as {
    versions: { id: string; version: number; status: string; params: Record<string, unknown>; awaiting_approval: boolean; edited_by: { name: string }[] }[];
    approvers: { id: string; name: string }[];
  };
}

describe('defect 1: four-eyes covers editors, not just the author', () => {
  it('a workspace admin who edited a draft cannot approve it', async () => {
    const draft = (await model('engineering-productivity')).versions.find((v) => v.status === 'draft')!;
    const edit = await call(ctx, 'riley', 'PATCH', `/model-versions/${draft.id}`, { params: { ...draft.params, partial_credit: 0.42 } });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().edited_by.map((u: { name: string }) => u.name)).toContain('Riley Brooks');
    const approve = await call(ctx, 'riley', 'POST', `/model-versions/${draft.id}/approve`, { note: 'ok' });
    expect(approve.statusCode).toBe(403);
    expect(approve.json().error.message).toContain('You edited this draft');
  });

  it('editing only the notes does not make you an editor of the content', async () => {
    const created = await call(ctx, 'avery', 'POST', `/workspaces/${ids['hr-service-delivery']}/model/versions`, { params: { partial_credit: 0.5 }, notes: 'n' });
    const v = created.json();
    await call(ctx, 'jordan', 'PATCH', `/model-versions/${v.id}`, { notes: 'Typo fix' });
    const res = await call(ctx, 'jordan', 'POST', `/model-versions/${v.id}/approve`, { note: 'Reviewed' });
    expect(res.statusCode).toBe(200);
  });
});

describe('defect 2: PATCH/approve races', () => {
  it('a concurrent PATCH never modifies an approved version', async () => {
    for (let i = 0; i < 12; i++) {
      const created = (
        await call(ctx, 'avery', 'POST', `/workspaces/${ids['customer-support']}/model/versions`, { params: { partial_credit: 0.5 }, notes: `race ${i}` })
      ).json();
      const [patch, approve] = await Promise.all([
        call(ctx, 'avery', 'PATCH', `/model-versions/${created.id}`, { params: { partial_credit: 0.31 } }),
        call(ctx, 'avery', 'POST', `/model-versions/${created.id}/approve`, { note: 'race' }),
      ]);
      expect(approve.statusCode).toBe(200);
      expect([200, 409]).toContain(patch.statusCode);
      const [row] = await ctx.db.execute<{ status: string; params: { partial_credit: number } }>(
        sql`select status, params from roi_model_versions where id = ${created.id}`,
      );
      expect(row!.status).toBe('approved');
      // Either the edit landed first (and was approved with it) or it was refused.
      expect(row!.params.partial_credit).toBe(patch.statusCode === 200 ? 0.31 : 0.5);
      if (patch.statusCode === 200) {
        const order = await ctx.db.execute<{ action: string }>(
          sql`select action from audit_events where entity_id = ${created.id} and action in ('update','approve') order by id`,
        );
        expect(order.map((r) => r.action)).toEqual(['update', 'approve']);
      }
    }
  });

  it('double approval and racing approvals leave exactly one approved version', async () => {
    const a = (await call(ctx, 'avery', 'POST', `/workspaces/${ids['customer-support']}/model/versions`, { params: {}, notes: 'a' })).json();
    const b = (await call(ctx, 'avery', 'POST', `/workspaces/${ids['customer-support']}/model/versions`, { params: {}, notes: 'b' })).json();
    const results = await Promise.all([
      call(ctx, 'avery', 'POST', `/model-versions/${a.id}/approve`, { note: 'x' }),
      call(ctx, 'avery', 'POST', `/model-versions/${a.id}/approve`, { note: 'x' }),
      call(ctx, 'avery', 'POST', `/model-versions/${b.id}/approve`, { note: 'y' }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 409]);
    const approved = (await model('customer-support')).versions.filter((v) => v.status === 'approved');
    expect(approved).toHaveLength(1);
  });
});

describe('defect 3: CSV formula injection', () => {
  it('escapes and unescapes cells symmetrically', () => {
    for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx']) {
      expect(csvSafe(v)).toBe(`'${v}`);
      expect(csvUnescape(String(csvSafe(v)))).toBe(v);
    }
    expect(csvSafe('plain')).toBe('plain');
    expect(csvSafe(-5)).toBe(-5);
    expect(csvUnescape("'quoted but harmless")).toBe("'quoted but harmless");
  });

  let datasetId = '';
  it('exports dangerous cells prefixed and re-imports them unchanged (with extra columns)', async () => {
    const ds = await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, { name: 'Données à risque', kind: 'agent_runs' });
    datasetId = ds.json().id;
    const csv = [
      'occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,outcome,Region',
      '2026-11-03T09:00:00Z,Invoice matching,"=HYPERLINK(""http://evil"")",@bot,claude-haiku-4-5,100,10,success,=EU',
      '2026-11-04T09:00:00Z,Invoice matching,+44,-cmd,claude-haiku-4-5,100,10,success,US',
    ].join('\n');
    const mp = multipart('risky.csv', csv);
    const prev = (await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/preview`, mp.payload, mp.headers)).json();
    await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/upload/commit`, { upload_id: prev.upload_id, mapping: prev.mapping });
    const exp = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/export.csv`);
    expect(exp.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(exp.body).toContain("'@bot");
    expect(exp.body).toContain("'+44");
    expect(exp.body).toContain("'-cmd");
    expect(exp.body.split('\n')[0]).toContain(',Region');
    expect(exp.body).toContain("'=EU");
    // RFC 5987 filename keeps the accents; the ASCII fallback is clean.
    expect(exp.headers['content-disposition']).toContain('filename="donnees-a-risque.csv"');
    expect(exp.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('données-à-risque.csv')}`);

    const ds2 = (await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, { name: 'Round trip 2', kind: 'agent_runs' })).json();
    const mp2 = multipart('back.csv', exp.body);
    const prev2 = (await call(ctx, 'sam', 'POST', `/datasets/${ds2.id}/upload/preview`, mp2.payload, mp2.headers)).json();
    await call(ctx, 'sam', 'POST', `/datasets/${ds2.id}/upload/commit`, { upload_id: prev2.upload_id, mapping: prev2.mapping });
    const strip = (r: Record<string, unknown>) => ({ ...r, id: undefined, dataset_id: undefined, issues: undefined });
    const a = (await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records?sort=occurred_at:asc`)).json().items.map(strip);
    const b = (await call(ctx, 'sam', 'GET', `/datasets/${ds2.id}/records?sort=occurred_at:asc`)).json().items.map(strip);
    expect(b).toEqual(a);
    expect(a[0].task_ref).toBe('=HYPERLINK("http://evil")');
    expect(a[0].extra).toEqual({ Region: '=EU' });
  });

  it('the audit CSV export is escaped too and respects scope', async () => {
    const res = await call(ctx, 'avery', 'GET', `/audit/export.csv?workspaceId=${ids['finance-operations']}&q=HYPERLINK`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect((await call(ctx, 'sam', 'GET', '/audit/export.csv')).statusCode).toBe(403);
  });

  it('exports a filtered subset and an explicit selection', async () => {
    const filtered = await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/export.csv?q=cmd`);
    expect(filtered.body.trim().split('\n')).toHaveLength(2);
    expect(filtered.headers['content-disposition']).toContain('-filtered');
    const rec = (await call(ctx, 'sam', 'GET', `/datasets/${datasetId}/records`)).json().items[0];
    const sel = await call(ctx, 'sam', 'POST', `/datasets/${datasetId}/export.csv`, { ids: [rec.id] });
    expect(sel.body.trim().split('\n')).toHaveLength(2);
  });
});

describe('defect 4: last admin cannot be demoted', () => {
  it('PATCH refuses to demote the only workspace admin', async () => {
    const res = await call(ctx, 'jordan', 'PATCH', `/workspaces/${ids['hr-service-delivery']}/members/${ctx.users.jordan}`, { role: 'editor' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('at least one admin');
  });
});

describe('defect 7: bad params are 400, never 500', () => {
  it.each([
    ['/audit?from=2026-13-45'],
    ['/audit?from=2026-02-30'],
    ['/audit?cursor=99999999999999999999'],
    [`/workspaces/finance-operations/analysis?from=2026-02-30&to=2026-03-10`],
    [`/workspaces/finance-operations/analysis?from=2026-03-10&to=2026-03-01`],
    ['/org/rollup?from=1999-01-01&to=2026-01-01'],
  ])('%s', async (url) => {
    const res = await call(ctx, 'avery', 'GET', url);
    expect(res.statusCode).toBe(400);
  });

  it('NUL bytes and absurd cursors in record queries and bodies', async () => {
    const ds = (await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/datasets`)).json().items[0];
    expect((await call(ctx, 'avery', 'GET', `/datasets/${ds.id}/records?q=a%00b`)).statusCode).toBe(400);
    expect((await call(ctx, 'avery', 'GET', `/datasets/${ds.id}/records?category=%00`)).statusCode).toBe(400);
    const huge = Buffer.from('1e30').toString('base64url');
    expect((await call(ctx, 'avery', 'GET', `/datasets/${ds.id}/records?cursor=${huge}`)).statusCode).toBe(400);
    expect((await call(ctx, 'avery', 'POST', `/datasets/${ds.id}/records`, { task_category: 'a\u0000b' })).statusCode).toBe(400);
  });
});

describe('defect 8: authorize before validating', () => {
  it('a viewer gets 403 (not 400) for invalid bodies', async () => {
    const hr = ids['hr-service-delivery'];
    const draft = (await model('hr-service-delivery')).versions[0]!;
    const attempts: [string, string, unknown][] = [
      ['POST', `/workspaces/${hr}/model/versions`, { params: { nope: 1 } }],
      ['POST', `/workspaces/${hr}/model/scenarios`, { name: '' }],
      ['POST', `/workspaces/${hr}/datasets`, { kind: 'bogus' }],
      ['POST', `/workspaces/${hr}/members`, { email: 'not-an-email' }],
      ['PATCH', `/workspaces/${hr}`, { name: 'x' }],
      ['PATCH', `/model-versions/${draft.id}`, { params: 'bad' }],
      ['POST', `/model-versions/${draft.id}/submit`, {}],
    ];
    for (const [method, url, body] of attempts) {
      const res = await call(ctx, 'morgan', method as 'POST', url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe('defect 9: comma decimals', () => {
  it('parses thousands separators strictly and refuses ambiguous commas', () => {
    expect(parseNumber('1,500')).toBe(1500);
    expect(parseNumber('12,345,678.5')).toBe(12345678.5);
    expect(parseNumber('1,5')).toBeNull();
    expect(parseNumber('1,5000')).toBeNull();
    expect(parseNumber('1.5')).toBe(1.5);
  });
  it('explains the ambiguity in row errors', async () => {
    const ds = (await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, { name: 'Commas', kind: 'direct_tasks' })).json();
    const mp = multipart('c.csv', 'occurred_at,task_category,duration_minutes\n2026-11-01,Invoice matching,"1,5"\n2026-11-02,Invoice matching,"1,500"');
    const prev = (await call(ctx, 'sam', 'POST', `/datasets/${ds.id}/upload/preview`, mp.payload, mp.headers)).json();
    expect(prev.validation.error_count).toBe(1);
    expect(prev.validation.errors[0].message).toContain('ambiguous');
  });
});

describe('defect 13: non-Latin workspace names', () => {
  it('keeps the readable part and adds a short suffix', async () => {
    const omega = await call(ctx, 'avery', 'POST', '/workspaces', { name: 'Ωmega' });
    expect(omega.statusCode).toBe(201);
    expect(omega.json().slug).toMatch(/^mega-[0-9a-f]{6}$/);
    const cjk = await call(ctx, 'avery', 'POST', '/workspaces', { name: '財務チーム' });
    expect(cjk.json().slug).toMatch(/^ws-[0-9a-f]{6}$/);
    expect((await call(ctx, 'avery', 'GET', `/workspaces/${cjk.json().slug}`)).json().name).toBe('財務チーム');
    const latin = await call(ctx, 'avery', 'POST', '/workspaces', { name: 'Café Ops' });
    expect(latin.json().slug).toBe('cafe-ops');
  });
});

describe('defect 15: period counts', () => {
  it('reports runs and direct tasks inside the selected period next to lifetime totals', async () => {
    const a = (await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/analysis?from=${PERIOD.from}&to=${PERIOD.to}`)).json();
    expect(a.data.period_agent_runs).toBe(a.analysis.totals.runs);
    expect(a.data.period_direct_tasks).toBe(a.analysis.direct.tasks);
    expect(a.data.agent_runs).toBeGreaterThan(a.data.period_agent_runs);
    expect(a.trend.granularity).toBe('week');
    expect(a.trend.buckets.length).toBeGreaterThanOrEqual(6);
    expect(a.trend.buckets.some((b: { in_period: boolean }) => !b.in_period)).toBe(true);
  });
});

describe('security: sessions', () => {
  it('expired sessions are rejected', async () => {
    const cookie = await ctx.freshLogin('morgan');
    const headers = { cookie };
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers })).statusCode).toBe(200);
    await ctx.db.execute(
      sql`update sessions set expires_at = now() - interval '1 second' where id = (select id from sessions where user_id = ${ctx.users.morgan} order by created_at desc limit 1)`,
    );
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers })).statusCode).toBe(401);
  });
});

describe('security: CSRF', () => {
  it('rejects writes with neither Origin nor Sec-Fetch-Site, or a cross-site fetch', async () => {
    const cookie = await ctx.login('avery');
    const bare = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/org', payload: { name: 'Example Corp' }, headers: { cookie } });
    expect(bare.statusCode).toBe(403);
    expect(bare.json().error.code).toBe('csrf_rejected');
    const cross = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/org', payload: { name: 'Example Corp' }, headers: { cookie, 'sec-fetch-site': 'cross-site' } });
    expect(cross.statusCode).toBe(403);
    const ok = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/org', payload: { name: 'Example Corp' }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect(ok.statusCode).toBe(200);
    // Reads are not affected.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/org', headers: { cookie } })).statusCode).toBe(200);
  });

  it('ignores X-Forwarded-Host unless TRUST_PROXY is on', async () => {
    const cookie = await ctx.login('avery');
    const spoof = { cookie, origin: 'https://evil.example', host: 'localhost:3000', 'x-forwarded-host': 'evil.example' };
    const res = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/org', payload: { name: 'Example Corp' }, headers: spoof });
    expect(res.statusCode).toBe(403);
    const trusted = await buildApp({ config: { ...loadConfig(), trustProxy: true, webDist: null }, db: ctx.db });
    const viaProxy = await trusted.inject({
      method: 'PATCH',
      url: '/api/v1/org',
      payload: { name: 'Example Corp' },
      headers: { cookie, origin: 'https://ledger.example', host: 'internal:3000', 'x-forwarded-host': 'ledger.example' },
    });
    expect(viaProxy.statusCode).toBe(200);
    await trusted.close();
  });
});

describe('security: header auth', () => {
  it('takes the first value, validates the email and honours the domain allow-list', () => {
    expect(emailFromHeader('Ann@Example.com, eve@evil.test', [])).toBe('ann@example.com');
    expect(emailFromHeader(['bob@example.com', 'eve@evil.test'], [])).toBe('bob@example.com');
    expect(emailFromHeader('not-an-email', [])).toBeNull();
    expect(emailFromHeader('a@b', [])).toBeNull();
    expect(emailFromHeader('x@evil.test', ['example.com'])).toBeNull();
    expect(emailFromHeader('x@example.com', ['example.com'])).toBe('x@example.com');
  });

  it('does not provision users from invalid or disallowed headers', async () => {
    const h = await buildApp({ config: { ...loadConfig(), authMode: 'header', allowedEmailDomains: ['example.com'], webDist: null }, db: ctx.db });
    const bad = await h.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-forwarded-email': '<script>@nope' } });
    expect(bad.statusCode).toBe(401);
    const outside = await h.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-forwarded-email': 'mallory@evil.test' } });
    expect(outside.statusCode).toBe(401);
    const multi = await h.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-forwarded-email': 'avery.chen@example.com, mallory@evil.test' } });
    expect(multi.json().user.email).toBe('avery.chen@example.com');
    const [row] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from users where email like '%evil.test' or email like '%nope'`);
    expect(Number(row!.n)).toBe(0);
    await h.close();
  });
});

describe('security: production guard', () => {
  const base = { DATABASE_URL: 'postgres://x', NODE_ENV: 'production' };
  it('refuses dev auth or a default secret in production unless explicitly allowed', () => {
    expect(() => loadConfig({ ...base, AUTH_MODE: 'dev', SESSION_SECRET: 'a'.repeat(40) })).toThrow(/AUTH_MODE=dev/);
    expect(() => loadConfig({ ...base, AUTH_MODE: 'header', SESSION_SECRET: 'local-compose-secret-replace-me-before-sharing' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...base, AUTH_MODE: 'header' })).toThrow(/SESSION_SECRET/);
    expect(loadConfig({ ...base, AUTH_MODE: 'header', SESSION_SECRET: 'f'.repeat(64) }).demoMode).toBe(false);
    const demo = loadConfig({ ...base, AUTH_MODE: 'dev', SESSION_SECRET: 'local-compose-secret-replace-me-before-sharing', ALLOW_DEV_AUTH_IN_PRODUCTION: 'true' });
    expect(demo.demoMode).toBe(true);
    expect(loadConfig({ DATABASE_URL: 'postgres://x', AUTH_MODE: 'dev' }).demoMode).toBe(false);
  });

  it('the session endpoint tells the UI to show the demo banner', async () => {
    const app = await buildApp({ config: { ...loadConfig(), demoMode: true, webDist: null }, db: ctx.db });
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/session' })).json().demo_mode).toBe(true);
    await app.close();
  });
});

describe('approval requests', () => {
  it('lists the seeded Engineering request; Riley sees it as his', async () => {
    const res = (await call(ctx, 'riley', 'GET', '/approvals')).json();
    // Riley edited the Engineering draft above, which withdrew the seeded request.
    expect(res.items.find((i: { workspace: { slug: string } }) => i.workspace.slug === 'engineering-productivity')).toBeUndefined();
    const m = await model('engineering-productivity');
    expect(m.versions.find((v) => v.status === 'draft')!.awaiting_approval).toBe(false);
  });

  it('an editor requests approval from an eligible admin; edits withdraw it; approve needs a note', async () => {
    const hr = ids['hr-service-delivery'];
    const v = (await call(ctx, 'avery', 'POST', `/workspaces/${hr}/model/versions`, { params: { partial_credit: 0.44 }, notes: 'For Jordan' })).json();
    const m = await model('hr-service-delivery');
    expect(m.approvers.map((a) => a.name)).toEqual(expect.arrayContaining(['Avery Chen', 'Jordan Patel']));
    expect((await call(ctx, 'morgan', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.jordan })).statusCode).toBe(403);
    expect((await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.sam })).statusCode).toBe(400);
    const sub = await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.jordan, note: 'Partial credit per the new QA policy' });
    expect(sub.statusCode).toBe(200);
    expect(sub.json()).toMatchObject({ awaiting_approval: true, submitted_to: { name: 'Jordan Patel' }, submit_note: 'Partial credit per the new QA policy' });
    const mine = (await call(ctx, 'jordan', 'GET', '/approvals')).json().items.find((i: { version_id: string }) => i.version_id === v.id);
    expect(mine).toMatchObject({ for_me: true, can_approve: true });
    const ws = (await call(ctx, 'jordan', 'GET', '/workspaces')).json().items.find((w: { slug: string }) => w.slug === 'hr-service-delivery');
    expect(ws.pending_approval.version).toBe(v.version);
    // Viewers see the request in the read-only feed.
    const feed = (await call(ctx, 'morgan', 'GET', `/audit?workspaceId=${hr}&entityType=model_version`)).json().items;
    expect(feed[0].summary).toBe(`Requested approval of draft v${v.version} from Jordan Patel`);

    const edit = await call(ctx, 'avery', 'PATCH', `/model-versions/${v.id}`, { params: { partial_credit: 0.45 } });
    expect(edit.json().awaiting_approval).toBe(false);
    await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.jordan });
    const withdraw = await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/withdraw`);
    expect(withdraw.json().awaiting_approval).toBe(false);
    expect((await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/withdraw`)).statusCode).toBe(409);
    await call(ctx, 'avery', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.jordan });
    expect((await call(ctx, 'jordan', 'POST', `/model-versions/${v.id}/approve`, { note: '  ' })).statusCode).toBe(400);
    const ok = await call(ctx, 'jordan', 'POST', `/model-versions/${v.id}/approve`, { note: 'Matches the QA policy memo' });
    expect(ok.json()).toMatchObject({ status: 'approved', approval_note: 'Matches the QA policy memo' });
    expect((await call(ctx, 'jordan', 'GET', '/approvals')).json().items.find((i: { version_id: string }) => i.version_id === v.id)).toBeUndefined();
  });

  it('cannot request approval from someone who worked on the draft', async () => {
    const v = (await call(ctx, 'jordan', 'POST', `/workspaces/${ids['hr-service-delivery']}/model/versions`, { params: {}, notes: 'mine' })).json();
    const res = await call(ctx, 'jordan', 'POST', `/model-versions/${v.id}/submit`, { approver_id: ctx.users.jordan });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('cannot approve it');
  });
});

describe('records: issues filter, counts and bulk edit', () => {
  let dsId = '';
  beforeAll(async () => {
    dsId = (await call(ctx, 'riley', 'POST', `/workspaces/${ids['engineering-productivity']}/datasets`, { name: 'Issues', kind: 'agent_runs' })).json().id;
    const base = { tokens_in: 100, tokens_out: 10, outcome: 'success' };
    const rows = [
      { occurred_at: '2026-11-02', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', ...base },
      { occurred_at: '2026-11-03', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', ...base },
      { occurred_at: '2026-11-04', task_category: 'Unbaselined thing', model: 'claude-haiku-4-5', human_baseline_minutes: 10, ...base },
      { occurred_at: '2026-10-05', task_category: 'Code review', model: 'mystery-model', ...base },
      { occurred_at: '2026-10-06', task_category: 'Code review', model: 'claude-haiku-4-5', ...base, outcome: 'failed' },
    ];
    await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records`, { records: rows });
  });

  it('filters by issue and date range and reports "N of M"', async () => {
    const all = (await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?limit=1`)).json();
    expect(all.total).toBe(5);
    expect(all.total_all).toBe(5);
    const missing = (await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?issue=missing_baseline`)).json();
    expect(missing.total).toBe(2);
    expect(missing.total_all).toBe(5);
    expect(missing.items.every((r: { issues: string[] }) => r.issues.includes('missing_baseline'))).toBe(true);
    const unpriced = (await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?issue=unpriced_model`)).json();
    expect(unpriced.items.map((r: { model: string }) => r.model)).toEqual(['mystery-model']);
    expect((await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?issue=failed`)).json().total).toBe(1);
    expect((await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?issue=any`)).json().total).toBe(4);
    const ranged = (await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?from=2026-11-01&to=2026-11-30`)).json();
    expect(ranged.total).toBe(3);
    expect((await call(ctx, 'avery', 'GET', `/datasets/${dsId}/records?issue=bogus`)).statusCode).toBe(400);
    const list = (await call(ctx, 'avery', 'GET', `/workspaces/${ids['engineering-productivity']}/datasets`)).json().items;
    expect(list.find((d: { id: string }) => d.id === dsId).issue_count).toBe(3);
    const seeded = list.find((d: { kind: string; name: string }) => d.kind === 'agent_runs' && d.name.endsWith('agent runs'));
    expect(seeded.last_upload.by).toBeTruthy();
  });

  it('bulk-sets a baseline on all records matching a filter, with one audit event', async () => {
    const res = await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records/bulk-update`, {
      selection: { filter: { issue: 'missing_baseline' } },
      set: { human_baseline_minutes: 25 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().updated_count).toBe(2);
    expect((await call(ctx, 'riley', 'GET', `/datasets/${dsId}/records?issue=missing_baseline`)).json().total).toBe(0);
    const [ev] = await ctx.db.execute<{ summary: string }>(sql`select summary from audit_events where action = 'bulk_update' order by id desc limit 1`);
    expect(ev!.summary).toBe('Set human baseline to 25 on 2 records in "Issues"');
  });

  it('bulk-sets category and outcome on selected ids; viewers are refused; bad sets are rejected', async () => {
    const two = (await call(ctx, 'riley', 'GET', `/datasets/${dsId}/records?limit=2`)).json().items.map((r: { id: string }) => r.id);
    const cat = await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records/bulk-update`, { selection: { ids: two }, set: { task_category: 'Bug fix' } });
    expect(cat.json().updated_count).toBe(2);
    const out = await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records/bulk-update`, { selection: { ids: two }, set: { outcome: 'partial' } });
    expect(out.json().updated_count).toBe(2);
    expect((await call(ctx, 'morgan', 'POST', `/datasets/${dsId}/records/bulk-update`, { selection: { ids: two }, set: { outcome: 'failed' } })).statusCode).toBe(403);
    expect((await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records/bulk-update`, { selection: { ids: two }, set: {} })).statusCode).toBe(400);
    expect(
      (await call(ctx, 'riley', 'POST', `/datasets/${dsId}/records/bulk-update`, { selection: { ids: two }, set: { outcome: 'failed', task_category: 'x' } })).statusCode,
    ).toBe(400);
  });

  it('bulk-deletes everything matching a filter', async () => {
    const ds = (await call(ctx, 'riley', 'POST', `/workspaces/${ids['engineering-productivity']}/datasets`, { name: 'Scratch', kind: 'agent_runs' })).json();
    for (const outcome of ['failed', 'failed', 'success']) {
      await call(ctx, 'riley', 'POST', `/datasets/${ds.id}/records`, { occurred_at: '2026-11-02', task_category: 'Bug fix', model: 'x', tokens_in: 1, tokens_out: 1, outcome });
    }
    const del = await call(ctx, 'riley', 'POST', `/datasets/${ds.id}/records/bulk-delete`, { selection: { filter: { issue: 'failed' } } });
    expect(del.json().deleted_count).toBe(2);
    expect((await call(ctx, 'riley', 'GET', `/datasets/${ds.id}/records`)).json().total).toBe(1);
  });
});

describe('uploads: template, warnings, remembered mapping', () => {
  it('serves a template, warns about unpriced models without blocking, and remembers the mapping', async () => {
    const ds = (await call(ctx, 'sam', 'POST', `/workspaces/${ids['finance-operations']}/datasets`, { name: 'Warn me', kind: 'agent_runs' })).json();
    const tpl = await call(ctx, 'sam', 'GET', `/datasets/${ds.id}/template.csv`);
    expect(tpl.body.split('\n')[0]).toBe(
      'occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,tokens_cached,duration_minutes,outcome,human_baseline_minutes,review_minutes',
    );
    const csv = 'When,Workflow,LLM,In,Out,Result\n2026-11-01,Invoice matching,mystery-model-9,10,5,success\n2026-11-02,Brand new category,claude-haiku-4-5,10,5,success';
    const mp = multipart('w.csv', csv);
    const prev = (await call(ctx, 'sam', 'POST', `/datasets/${ds.id}/upload/preview`, mp.payload, mp.headers)).json();
    const mapping = { ...prev.mapping, tokens_in: 'In', tokens_out: 'Out' };
    const val = (await call(ctx, 'sam', 'POST', `/datasets/${ds.id}/upload/validate`, { upload_id: prev.upload_id, mapping })).json();
    expect(val.validation.error_count).toBe(0);
    expect(val.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'unpriced_model', value: 'mystery-model-9', count: 1 }),
        expect.objectContaining({ kind: 'missing_baseline', value: 'Brand new category', count: 1 }),
      ]),
    );
    await call(ctx, 'sam', 'POST', `/datasets/${ds.id}/upload/commit`, { upload_id: prev.upload_id, mapping });
    const mp2 = multipart('w2.csv', csv);
    const again = (await call(ctx, 'sam', 'POST', `/datasets/${ds.id}/upload/preview`, mp2.payload, mp2.headers)).json();
    expect(again.mapping_source).toBe('remembered');
    expect(again.mapping.tokens_in).toBe('In');
  });
});

describe('workspace setup checklist', () => {
  it('is computed from real state and a create can name the first admin', async () => {
    const created = await call(ctx, 'avery', 'POST', '/workspaces', { name: 'Legal Ops', admin_email: 'dana.kim@example.com' });
    expect(created.statusCode).toBe(201);
    const ws = (await call(ctx, 'avery', 'GET', `/workspaces/${created.json().slug}`)).json();
    expect(ws.setup.total).toBe(6);
    expect(ws.setup.steps.map((s: { key: string; done: boolean }) => [s.key, s.done])).toEqual([
      ['admin', true],
      ['agent_dataset', false],
      ['agent_data', false],
      ['direct_data', false],
      ['draft', false],
      ['approved', false],
    ]);
    const hr = (await call(ctx, 'avery', 'GET', '/workspaces')).json().items.find((w: { slug: string }) => w.slug === 'hr-service-delivery');
    expect(hr.setup.done).toBe(6);
    expect(hr.last_90d.net_usd).toEqual(expect.any(Number));
    const cands = (await call(ctx, 'jordan', 'GET', `/workspaces/${ids['hr-service-delivery']}/member-candidates`)).json().items;
    expect(cands.map((c: { name: string }) => c.name)).toContain('Sam Rivera');
    expect(cands.map((c: { name: string }) => c.name)).not.toContain('Morgan Lee');
    expect((await call(ctx, 'morgan', 'GET', `/workspaces/${ids['hr-service-delivery']}/member-candidates`)).statusCode).toBe(403);
  });
});

describe('defect 14: seed never writes future timestamps', () => {
  it('folds times after "now" back into the past', async () => {
    const now = new Date('2026-11-30T08:00:00Z');
    await seedDatabase(ctx.db, generateSampleData({ anchorDate: '2026-11-30' }), { reset: true, now });
    const [r] = await ctx.db.execute<{ rec: string; ev: string; upd: string }>(
      sql`select (select max(occurred_at) from records) as rec, (select max(at) from audit_events) as ev, (select max(updated_at) from datasets) as upd`,
    );
    expect(new Date(r!.rec).getTime()).toBeLessThanOrEqual(now.getTime());
    expect(new Date(r!.ev).getTime()).toBeLessThanOrEqual(now.getTime());
    expect(new Date(r!.upd).getTime()).toBeLessThanOrEqual(now.getTime());
  });
});
