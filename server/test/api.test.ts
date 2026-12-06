/**
 * Overview, workspace analysis, ROI assumptions, activity and the demo's request guards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { usefulnessVerdict, type ComparisonRow } from '@agent-ledger/engine';
import { generateSampleData } from '@agent-ledger/seed';
import { call, ANCHOR, PERIOD, Q, setupApp, type TestCtx } from './helpers';
import { seedDatabase } from '../src/services/seed';
import { describeChanges } from '../src/routes/assumptions';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

let ctx: TestCtx;
const ids: Record<string, string> = {};

beforeAll(async () => {
  ctx = await setupApp();
  for (const w of (await call(ctx, 'GET', '/workspaces')).json().items) ids[w.slug] = w.id;
});
afterAll(() => ctx.close());

describe('workspaces and the signed-in admin', () => {
  it('lists the four sample workspaces with counts', async () => {
    const items = (await call(ctx, 'GET', '/workspaces')).json().items;
    expect(items.map((w: { name: string }) => w.name)).toEqual(['Customer Support', 'Engineering Productivity', 'Finance Operations', 'HR Service Delivery']);
    for (const w of items) {
      expect(w.dataset_count).toBeGreaterThanOrEqual(2);
      expect(w.record_count).toBeGreaterThan(1000);
    }
    expect((await call(ctx, 'GET', '/workspaces/finance-operations')).json().id).toBe(ids['finance-operations']);
    expect((await call(ctx, 'GET', '/workspaces/nope')).statusCode).toBe(404);
  });

  it('GET /me returns the one auto-signed-in admin', async () => {
    const me = (await call(ctx, 'GET', '/me')).json();
    expect(me).toEqual({ user: { name: 'Avery Chen', email: 'avery.chen@example.com', role: 'Admin' }, org: { name: 'Example Corp' } });
  });
});

describe('overview', () => {
  it('sums the workspaces and computes the usefulness share over all categories', async () => {
    const o = (await call(ctx, 'GET', `/overview?${Q}`)).json();
    expect(o.period).toEqual(PERIOD);
    expect(o.workspaces).toHaveLength(4);
    const sum = (k: string) => o.workspaces.reduce((s: number, w: { totals: Record<string, number> }) => s + w.totals[k]!, 0);
    expect(o.totals.runs).toBe(sum('runs'));
    expect(o.totals.net_usd).toBeCloseTo(sum('net_usd'), 4);
    expect(o.totals.hours_saved).toBeCloseTo(sum('hours_saved'), 4);
    expect(o.usefulness.total_runs).toBe(o.totals.runs);
    expect(o.usefulness.share).toBeGreaterThan(0);
    expect(o.usefulness.share).toBeLessThan(1);
    const useful = o.comparison.filter((r: ComparisonRow) => r.verdict === 'useful').reduce((s: number, r: ComparisonRow) => s + r.agent_runs, 0);
    expect(o.usefulness.useful_runs).toBe(useful);
    expect(o.comparison.every((r: { workspace_slug: string }) => r.workspace_slug)).toBe(true);
  });

  it('produces every verdict somewhere in the sample data, each following the rules', async () => {
    const o = (await call(ctx, 'GET', `/overview?${Q}`)).json();
    const verdicts = new Set(o.comparison.map((r: ComparisonRow) => r.verdict));
    expect([...verdicts].sort()).toEqual(['marginal', 'not_enough_data', 'not_useful', 'useful']);
    for (const r of o.comparison as ComparisonRow[]) {
      expect(usefulnessVerdict(r).verdict, `${r.task_category}`).toBe(r.verdict);
      expect(r.verdict_reason.length).toBeGreaterThan(10);
    }
    const dep = o.comparison.find((r: ComparisonRow) => r.task_category === 'Dependency upgrade');
    expect(dep.verdict).toBe('not_useful');
    const leave = o.comparison.find((r: ComparisonRow) => r.task_category === 'Leave request');
    expect(leave.verdict).toBe('not_enough_data');
  });

  it('rejects bad periods with 400', async () => {
    for (const q of ['from=2026-02-30&to=2026-03-10', 'from=2026-03-10&to=2026-03-01', 'from=1999-01-01&to=2026-01-01', 'from=nope']) {
      expect((await call(ctx, 'GET', `/overview?${q}`)).statusCode, q).toBe(400);
    }
  });
});

describe('workspace analysis', () => {
  it('answers ROI, usage, reliability and usefulness for the period', async () => {
    const a = (await call(ctx, 'GET', `/workspaces/finance-operations/analysis?${Q}`)).json();
    expect(a.workspace.slug).toBe('finance-operations');
    expect(a.analysis.totals.runs).toBe(a.data.period_agent_runs);
    expect(a.analysis.direct.tasks).toBe(a.data.period_direct_tasks);
    expect(a.data.agent_runs).toBeGreaterThan(a.data.period_agent_runs);
    expect(a.analysis.totals.success_rate).toBeGreaterThan(0.5);
    expect(a.analysis.comparison.length).toBeGreaterThanOrEqual(4);
    expect(a.analysis.usefulness.total_runs).toBe(a.analysis.totals.runs);
    expect(a.provenance.assumptions_updated_at).toEqual(expect.any(String));
    expect(a.trend.granularity).toBe('week');
    expect(a.trend.buckets.some((b: { in_period: boolean }) => !b.in_period)).toBe(true);
  });

  it('never plots trend buckets before the workspace’s first record', async () => {
    // Customer Support's records start later than the other workspaces; ask for a window starting before them.
    const a = (await call(ctx, 'GET', `/workspaces/customer-support/analysis?from=2025-01-01&to=2025-12-31`)).json();
    const first = a.data.first_record_at as string;
    expect(first).toEqual(expect.any(String));
    for (const b of a.trend.buckets as { end: string }[]) expect(b.end >= first.slice(0, 10)).toBe(true);
  });

  it('exposes the inputs behind the numbers', async () => {
    const res = await call(ctx, 'GET', `/workspaces/hr-service-delivery/analysis/inputs?${Q}`);
    expect(res.statusCode).toBe(200);
  });
});

describe('ROI assumptions', () => {
  it('returns own values, inherited defaults and the categories in the data', async () => {
    const r = (await call(ctx, 'GET', '/workspaces/hr-service-delivery/assumptions')).json();
    expect(r.params.category_baselines).toBeTruthy();
    expect(r.params.category_baselines['Leave request']).toBeUndefined();
    expect(r.org_defaults.labour_rates.some((l: { key: string }) => l.key === 'default')).toBe(true);
    const leave = r.categories.find((c: { name: string }) => c.name === 'Leave request');
    expect(leave.agent_runs).toBeGreaterThan(0);
    expect(leave.direct_median_minutes).toEqual(expect.any(Number));
    expect(r.models.length).toBeGreaterThan(0);
  });

  it('saving changes the analysis immediately and logs the change in Activity', async () => {
    const before = (await call(ctx, 'GET', `/workspaces/finance-operations/analysis?${Q}`)).json();
    const own = (await call(ctx, 'GET', '/workspaces/finance-operations/assumptions')).json().params;
    const res = await call(ctx, 'PUT', '/workspaces/finance-operations/assumptions', { params: { ...own, platform_cost_monthly: (own.platform_cost_monthly ?? 0) + 3000 } });
    expect(res.statusCode).toBe(200);
    const after = (await call(ctx, 'GET', `/workspaces/finance-operations/analysis?${Q}`)).json();
    expect(after.analysis.totals.net_usd).toBeLessThan(before.analysis.totals.net_usd - 5000);
    const act = (await call(ctx, 'GET', '/activity')).json().items;
    expect(act[0]).toMatchObject({ workspace: 'Finance Operations', kind: 'assumptions', actor: 'Avery Chen', sample: false });
    expect(act[0].summary).toContain('platform cost');
  });

  it('rejects unknown or out-of-range fields', async () => {
    expect((await call(ctx, 'PUT', '/workspaces/finance-operations/assumptions', { params: { nope: 1 } })).statusCode).toBe(400);
    expect((await call(ctx, 'PUT', '/workspaces/finance-operations/assumptions', { params: { partial_credit: 3 } })).statusCode).toBe(400);
  });

  it('one-click baseline uses the median of direct tasks and moves the category out of "no baseline"', async () => {
    const before = (await call(ctx, 'GET', `/workspaces/hr-service-delivery/analysis?${Q}`)).json();
    const row = before.analysis.comparison.find((c: ComparisonRow) => c.task_category === 'Leave request');
    expect(row.verdict).toBe('not_enough_data');
    const median = (await call(ctx, 'GET', '/workspaces/hr-service-delivery/assumptions')).json().categories.find((c: { name: string }) => c.name === 'Leave request')
      .direct_median_minutes;
    const res = await call(ctx, 'POST', '/workspaces/hr-service-delivery/assumptions/baseline', { category: 'Leave request' });
    expect(res.statusCode).toBe(200);
    expect(res.json().minutes).toBe(median);
    const after = (await call(ctx, 'GET', `/workspaces/hr-service-delivery/analysis?${Q}`)).json();
    expect(after.analysis.totals.hours_saved).toBeGreaterThan(before.analysis.totals.hours_saved);
    const act = (await call(ctx, 'GET', '/activity')).json().items[0];
    expect(act.summary).toBe(`Set the baseline for Leave request to ${median} min (median of direct tasks)`);
    expect((await call(ctx, 'POST', '/workspaces/hr-service-delivery/assumptions/baseline', { category: 'Not a category' })).statusCode).toBe(400);
    expect((await call(ctx, 'POST', '/workspaces/hr-service-delivery/assumptions/baseline', { category: 'Not a category', minutes: 12 })).statusCode).toBe(200);
    // The client passes the median it displayed for its own period.
    await call(ctx, 'POST', '/workspaces/hr-service-delivery/assumptions/baseline', { category: 'Policy question', minutes: 12.5, from_median: true });
    expect((await call(ctx, 'GET', '/activity')).json().items[0].summary).toBe('Set the baseline for Policy question to 12.5 min (median of direct tasks)');
  });

  it('describes changes in plain words', () => {
    expect(describeChanges({ default_review_minutes: 2 }, { default_review_minutes: 3 })).toBe('review time 2 → 3 min');
    expect(describeChanges({ category_baselines: { A: 5 } }, {})).toBe('baseline for A removed');
    expect(describeChanges({}, {})).toBe('no changes');
  });

  it('org defaults: one editable record that every workspace inherits', async () => {
    const d = (await call(ctx, 'GET', '/org-defaults')).json();
    const before = (await call(ctx, 'GET', `/overview?${Q}`)).json().totals.value_usd;
    const rates = d.labour_rates.map((r: { loaded_hourly_usd: number }) => ({ ...r, loaded_hourly_usd: r.loaded_hourly_usd * 2 }));
    const res = await call(ctx, 'PUT', '/org-defaults', { labour_rates: rates, token_prices: d.token_prices });
    expect(res.statusCode).toBe(200);
    const after = (await call(ctx, 'GET', `/overview?${Q}`)).json().totals.value_usd;
    expect(after).toBeGreaterThan(before);
    expect((await call(ctx, 'PUT', '/org-defaults', { labour_rates: [], token_prices: [] })).statusCode).toBe(400);
    await call(ctx, 'PUT', '/org-defaults', { labour_rates: d.labour_rates, token_prices: d.token_prices });
  });
});

describe('activity', () => {
  it('starts with the sample log, newest first', async () => {
    const items = (await call(ctx, 'GET', '/activity')).json().items as { at: string; sample: boolean; kind: string }[];
    expect(items.filter((i) => i.sample).length).toBeGreaterThan(10);
    for (let i = 1; i < items.length; i++) expect(items[i - 1]!.at >= items[i]!.at).toBe(true);
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(['dataset', 'upload', 'assumptions', 'records']));
  });
});

describe('the demo has no sign-in, roles, approvals or audit', () => {
  it.each(['/auth/me', '/auth/session', '/audit', '/users', '/approvals', '/workspaces/finance-operations/members', '/workspaces/finance-operations/model', '/org'])(
    '%s is gone',
    async (url) => {
      expect((await call(ctx, 'GET', url)).statusCode).toBe(404);
    },
  );

  it('still refuses cross-origin writes and NUL bytes', async () => {
    const cross = await call(ctx, 'PUT', '/workspaces/finance-operations/assumptions', { params: {} }, { origin: 'https://evil.example', host: 'localhost:3000' });
    expect(cross.statusCode).toBe(403);
    const same = await call(ctx, 'GET', '/workspaces', undefined, { origin: 'https://evil.example', host: 'localhost:3000' });
    expect(same.statusCode).toBe(200);
    expect((await call(ctx, 'GET', '/workspaces/a%00b')).statusCode).toBe(400);
  });

  it('answers only known host names (DNS-rebinding guard)', async () => {
    const rebound = await call(ctx, 'GET', '/workspaces', undefined, { host: 'attacker.example:3000' });
    expect(rebound.statusCode).toBe(421);
    expect((await call(ctx, 'GET', '/workspaces', undefined, { host: '127.0.0.1:3000' })).statusCode).toBe(200);
    const extra = await buildApp({ config: { ...loadConfig({ ALLOWED_HOSTS: 'ledger.internal' }), webDist: null }, db: ctx.db });
    expect((await extra.inject({ method: 'GET', url: '/api/v1/workspaces', headers: { host: 'ledger.internal' } })).statusCode).toBe(200);
    await extra.close();
  });
});

describe('seeding', () => {
  it('never stores records in the future, even when anchored today', async () => {
    const now = new Date(`${ANCHOR}T08:00:00Z`);
    await seedDatabase(ctx.db, generateSampleData({ anchorDate: ANCHOR }), { reset: true, now });
    const o = (await call(ctx, 'GET', '/datasets')).json().items as { last_at: string | null }[];
    for (const d of o) if (d.last_at) expect(new Date(d.last_at).getTime()).toBeLessThanOrEqual(now.getTime());
  });
});
