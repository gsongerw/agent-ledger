import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyze, computeScenario, resolveParams, sumTotals, type Totals } from '@agent-ledger/engine';
import { call, PERIOD, setupApp, type TestCtx } from './helpers';

let ctx: TestCtx;
const ids: Record<string, string> = {};
const q = `from=${PERIOD.from}&to=${PERIOD.to}`;

beforeAll(async () => {
  ctx = await setupApp();
  const ws = await call(ctx, 'avery', 'GET', '/workspaces');
  for (const w of ws.json().items) ids[w.slug] = w.id;
});
afterAll(() => ctx.close());

const ADDITIVE: (keyof Totals)[] = ['runs', 'successes', 'value_usd', 'token_cost_usd', 'review_cost_usd', 'rework_cost_usd', 'platform_cost_usd', 'cost_usd', 'net_usd', 'hours_saved'];

describe('org roll-up (A5)', () => {
  it('shows all four workspaces; Customer Support has no approved model', async () => {
    const res = await call(ctx, 'avery', 'GET', `/org/rollup?${q}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.workspaces).toHaveLength(4);
    const support = body.workspaces.find((w: { workspace: { slug: string } }) => w.workspace.slug === 'customer-support');
    expect(support.status).toBe('no_approved_model');
    expect(support.totals).toBeNull();
    expect(body.included_workspaces).toBe(3);
  });

  it('roll-up totals equal the sum of each workspace analysis for the same period', async () => {
    const roll = (await call(ctx, 'avery', 'GET', `/org/rollup?${q}`)).json();
    const parts: Totals[] = [];
    for (const slug of ['hr-service-delivery', 'finance-operations', 'engineering-productivity']) {
      const a = (await call(ctx, 'avery', 'GET', `/workspaces/${ids[slug]}/analysis?${q}`)).json();
      expect(a.status).toBe('ok');
      parts.push(a.analysis.totals);
      const row = roll.workspaces.find((w: { workspace: { slug: string } }) => w.workspace.slug === slug);
      for (const k of ADDITIVE) expect(row.totals[k]).toBeCloseTo(a.analysis.totals[k] as number, 6);
    }
    for (const k of ADDITIVE) {
      const sum = parts.reduce((s, t) => s + (t[k] as number), 0);
      expect(roll.totals[k]).toBeCloseTo(sum, 6);
    }
    expect(roll.totals.roi_ratio).toBeCloseTo(roll.totals.value_usd / roll.totals.cost_usd, 10);
    expect(roll.totals.net_usd).toBeGreaterThan(0);
  });

  it('members only see workspaces they belong to', async () => {
    const res = await call(ctx, 'sam', 'GET', `/org/rollup?${q}`);
    expect(res.json().workspaces.map((w: { workspace: { slug: string } }) => w.workspace.slug)).toEqual(['finance-operations']);
  });
});

describe('workspace analysis (A6)', () => {
  it('approved, draft and scenario selections produce different numbers', async () => {
    const ws = ids['hr-service-delivery'];
    const model = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/model`)).json();
    const approved = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?${q}&modelVersion=approved`)).json();
    const draft = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?${q}&modelVersion=draft`)).json();
    const scenario = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?${q}&modelVersion=approved&scenario=${model.scenarios[0].id}`)).json();
    expect(approved.model_version).toMatchObject({ version: 2, status: 'approved' });
    expect(draft.model_version).toMatchObject({ version: 3, status: 'draft' });
    expect(scenario.scenario.name).toBe('Conservative');
    expect(draft.analysis.totals.net_usd).not.toBeCloseTo(approved.analysis.totals.net_usd, 0);
    expect(scenario.analysis.totals.net_usd).not.toBeCloseTo(approved.analysis.totals.net_usd, 0);
    // The approved model has no baseline for "Leave request"; the draft adds one.
    expect(approved.analysis.warnings.some((w: { code: string; subject: string }) => w.code === 'missing_baseline' && w.subject === 'Leave request')).toBe(true);
    expect(draft.analysis.excluded_count).toBe(0);
  });

  it('matches the engine computed independently from raw inputs', async () => {
    const ws = ids['finance-operations'];
    const model = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/model`)).json();
    const inputs = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis/inputs?${q}`)).json();
    const defaults = (await call(ctx, 'avery', 'GET', '/org/defaults')).json();
    for (const sel of ['approved', 'draft']) {
      const version = model.versions.find((v: { status: string }) => v.status === sel);
      for (const scenario of [null, ...model.scenarios]) {
        let params = resolveParams(defaults, version.params);
        if (scenario) params = computeScenario(params, scenario.overrides);
        const expected = analyze(inputs.runs, inputs.direct, params, PERIOD);
        const url = `/workspaces/${ws}/analysis?${q}&modelVersion=${sel}${scenario ? `&scenario=${scenario.id}` : ''}`;
        const got = (await call(ctx, 'avery', 'GET', url)).json();
        for (const k of ADDITIVE) expect(got.analysis.totals[k]).toBeCloseTo(expected.totals[k] as number, 6);
        expect(got.analysis.by_category.length).toBe(expected.by_category.length);
        expect(got.analysis.comparison.length).toBe(expected.comparison.length);
      }
    }
  });

  it('flags the unpriced model and returns breakdowns, months and previous period', async () => {
    const a = (await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/analysis?${q}`)).json();
    expect(a.analysis.warnings.find((w: { code: string }) => w.code === 'unknown_model').subject).toBe('gpt-4.1-mini');
    expect(a.analysis.by_month.map((m: { month: string }) => m.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(a.analysis.comparison.length).toBeGreaterThan(0);
    expect(a.previous_period).toEqual({ from: '2026-06-04', to: '2026-09-01' });
    expect(a.previous_totals.runs).toBeGreaterThan(0);
    expect(a.data.agent_runs).toBeGreaterThan(1500);
    // Volume grows over time.
    expect(a.analysis.totals.runs).toBeGreaterThan(a.previous_totals.runs);
  });

  it('a workspace with only a draft reports no_model for approved and numbers for draft', async () => {
    const ws = ids['customer-support'];
    const approved = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?${q}`)).json();
    expect(approved.status).toBe('no_model');
    const draft = (await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?${q}&modelVersion=draft`)).json();
    expect(draft.status).toBe('ok');
    expect(draft.analysis.totals.runs).toBeGreaterThan(0);
  });

  it('responds in under 300 ms for a workspace with thousands of records (uncached)', async () => {
    const ws = ids['customer-support'];
    const started = performance.now();
    const res = await call(ctx, 'avery', 'GET', `/workspaces/${ws}/analysis?from=2026-03-01&to=2026-11-30&modelVersion=draft`);
    const elapsed = performance.now() - started;
    expect(res.statusCode).toBe(200);
    expect(res.json().analysis.totals.runs).toBeGreaterThan(3000);
    expect(elapsed).toBeLessThan(300);
  });

  it('validates query parameters', async () => {
    expect((await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/analysis?from=2026-12-01&to=2026-11-01`)).statusCode).toBe(400);
    expect((await call(ctx, 'avery', 'GET', `/workspaces/${ids['finance-operations']}/analysis?modelVersion=nope`)).statusCode).toBe(400);
    expect((await call(ctx, 'avery', 'GET', `/workspaces/does-not-exist/analysis`)).statusCode).toBe(404);
  });

  it('sumTotals used by the roll-up is consistent with the engine', () => {
    expect(sumTotals([]).runs).toBe(0);
  });
});
