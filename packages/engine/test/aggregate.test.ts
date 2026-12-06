import { describe, expect, it } from 'vitest';
import { analyze, collectWarnings, compareChannels, computeResults, computeRun, sumTotals } from '../src';
import { direct, janFeb, params, runA, runB, runC, runD, runs } from './fixtures';

describe('analyze — totals', () => {
  const a = analyze(runs, direct, params, janFeb);

  it('sums components across runs A–D', () => {
    const t = a.totals;
    expect(t.runs).toBe(4);
    expect(t.successes).toBe(2);
    expect(t.partials).toBe(1);
    expect(t.failures).toBe(1);
    expect(t.success_rate).toBe(0.5);
    // value 45 + 10 + 0 + 0 = 55
    expect(t.value_usd).toBeCloseTo(55, 10);
    // tokens 0.276 + 0.045 = 0.321
    expect(t.token_cost_usd).toBeCloseTo(0.321, 10);
    // review 3 + 4 + 2 + 2 = 11, rework 5
    expect(t.review_cost_usd).toBeCloseTo(11, 10);
    expect(t.rework_cost_usd).toBeCloseTo(5, 10);
    expect(t.platform_cost_usd).toBe(0);
    expect(t.cost_usd).toBeCloseTo(16.321, 10);
    expect(t.net_usd).toBeCloseTo(38.679, 10);
    expect(t.roi_ratio).toBeCloseTo(55 / 16.321, 10);
    // hours 28/60 + 0.1 - 7/60 + 0 = 0.45
    expect(t.hours_saved).toBeCloseTo(0.45, 10);
    // variable cost / successes = 16.321 / 2
    expect(t.cost_per_successful_task).toBeCloseTo(8.1605, 10);
    expect(t.payback_months).toBe(0);
    expect(t.months_in_period).toBe(2);
    expect(t.excluded_count).toBe(1);
    expect(a.excluded_count).toBe(1);
  });

  it('allocates platform cost per month and computes payback', () => {
    const p = analyze(runs, direct, { ...params, platform_cost_monthly: 10 }, janFeb);
    // 2 full months * 10
    expect(p.totals.platform_cost_usd).toBeCloseTo(20, 10);
    expect(p.totals.cost_usd).toBeCloseTo(36.321, 10);
    expect(p.totals.net_usd).toBeCloseTo(18.679, 10);
    // payback = platform / variable net = 20 / (55 - 16.321)
    expect(p.totals.payback_months).toBeCloseTo(20 / 38.679, 10);
    // cost per success excludes platform cost
    expect(p.totals.cost_per_successful_task).toBeCloseTo(8.1605, 10);
    expect(p.by_month.map((m) => m.platform_cost_usd)).toEqual([10, 10]);
  });

  it('payback is null when variable net is not positive', () => {
    const p = analyze([runC], [], { ...params, platform_cost_monthly: 10 }, janFeb);
    expect(p.totals.payback_months).toBeNull();
  });

  it('prorates platform cost for partial months', () => {
    // Jan 16–31 = 16/31 of January, Feb 1–14 = 14/28 of February
    const period = { from: '2026-01-16', to: '2026-02-14' };
    const p = analyze(runs, direct, { ...params, platform_cost_monthly: 31 }, period);
    expect(p.totals.months_in_period).toBeCloseTo(16 / 31 + 0.5, 10);
    expect(p.totals.platform_cost_usd).toBeCloseTo(16 + 15.5, 10);
    // only B (Jan 20) and C (Feb 5) fall in the period
    expect(p.totals.runs).toBe(2);
  });

  it('builds by-month series covering every month in the period', () => {
    expect(a.by_month.map((m) => m.month)).toEqual(['2026-01', '2026-02']);
    // Jan: A + B value 55; Feb: C + D value 0
    expect(a.by_month[0]?.value_usd).toBeCloseTo(55, 10);
    expect(a.by_month[0]?.runs).toBe(2);
    expect(a.by_month[1]?.net_usd).toBeCloseTo(-9, 10);
    const sumNet = a.by_month.reduce((s, m) => s + m.net_usd, 0);
    expect(sumNet).toBeCloseTo(a.totals.net_usd, 10);
  });

  it('builds by-category and by-model breakdowns sorted by net', () => {
    expect(a.by_category.map((c) => c.key)).toEqual(['Invoice matching', 'Ticket triage', 'Code review']);
    const triage = a.by_category.find((c) => c.key === 'Ticket triage');
    // B net 5.955 + C net -7 = -1.045
    expect(triage?.net_usd).toBeCloseTo(-1.045, 10);
    expect(triage?.platform_cost_usd).toBe(0);
    expect(triage?.payback_months).toBeNull();
    expect(a.by_model.map((m) => m.key)).toEqual(['m1', 'mystery']);
    expect(a.by_model[1]?.net_usd).toBeCloseTo(-7, 10);
  });

  it('summarises direct tasks inside the period only', () => {
    // 30 + 60 + 45 + 15 = 150 USD; 20+40+30+15 = 105 min
    expect(a.direct.tasks).toBe(4);
    expect(a.direct.labour_cost_usd).toBeCloseTo(150, 10);
    expect(a.direct.hours).toBeCloseTo(1.75, 10);
  });

  it('returns null ratios for an empty period', () => {
    const e = analyze([], [], params, { from: '2025-01-01', to: '2025-01-31' });
    expect(e.totals.runs).toBe(0);
    expect(e.totals.success_rate).toBeNull();
    expect(e.totals.roi_ratio).toBeNull();
    expect(e.totals.cost_per_successful_task).toBeNull();
    expect(e.by_month).toHaveLength(1);
    expect(e.warnings).toEqual([]);
  });

  it('platform cost is added once per month of the period, not per run', () => {
    const p = analyze(runs, direct, { ...params, platform_cost_monthly: 10 }, janFeb);
    expect(p.totals.runs).toBe(4);
    expect(p.totals.value_usd).toBeCloseTo(55, 10);
    expect(p.totals.cost_usd).toBeCloseTo(16.321 + 20, 10);
    expect(p.totals.success_rate).toBe(0.5);
    expect(p.totals.excluded_count).toBe(1);
  });
});

describe('warnings', () => {
  it('flags unknown models and missing baselines with counts', () => {
    const w = collectWarnings([runA, runB, runC, runD, runC].map((r) => computeRun(r, params)));
    const unknown = w.find((x) => x.code === 'unknown_model');
    expect(unknown).toMatchObject({ subject: 'mystery', count: 2 });
    expect(unknown?.message).toContain('mystery');
    expect(w.find((x) => x.code === 'missing_baseline')).toMatchObject({ subject: 'Code review', count: 1 });
    expect(w[0]?.count).toBe(2);
  });
  it('flags fallback prices', () => {
    const p = { ...params, token_prices: { ...params.token_prices, unknown: { input: 1, output: 1, cached_input: 1 } } };
    const w = collectWarnings([computeRun(runC, p)]);
    expect(w).toEqual([expect.objectContaining({ code: 'fallback_price', subject: 'mystery', count: 1 })]);
  });
});

describe('compareChannels', () => {
  const { runs: rr, direct: dr } = computeResults(runs, direct, params, janFeb);
  const rows = compareChannels(rr, dr);

  it('includes only categories present in both channels, most runs first', () => {
    expect(rows.map((r) => r.task_category)).toEqual(['Ticket triage', 'Invoice matching']);
  });

  it('invoice matching: agent wins on cost and time', () => {
    const r = rows.find((x) => x.task_category === 'Invoice matching');
    expect(r?.agent_cost_per_success).toBeCloseTo(3.276, 10);
    // direct costs 30, 60, 45 -> total 135 over 2 successes = 67.5 (median 45 is reported separately)
    expect(r?.direct_median_cost_per_task).toBeCloseTo(45, 10);
    expect(r?.direct_success_rate).toBeCloseTo(2 / 3, 10);
    expect(r?.direct_cost_per_success).toBeCloseTo(67.5, 10);
    expect(r?.savings_per_success).toBeCloseTo(64.224, 10);
    expect(r?.cost_winner).toBe('agent');
    expect(r?.agent_median_human_minutes).toBe(2);
    expect(r?.direct_median_minutes).toBe(30);
    expect(r?.time_winner).toBe('agent');
    // Cost per success uses the same definition as the category breakdown: total cost / successes.
    const agent = rr.filter((x) => x.task_category === 'Invoice matching');
    const total = agent.reduce((s, x) => s + x.cost_usd, 0);
    expect(r?.agent_cost_per_success).toBeCloseTo(total / agent.filter((x) => x.outcome === 'success').length, 10);
  });

  it('ticket triage: no agent success -> no cost winner', () => {
    const r = rows.find((x) => x.task_category === 'Ticket triage');
    expect(r?.agent_success_rate).toBe(0);
    // median(4.045, 7) = 5.5225
    expect(r?.agent_median_cost_per_run).toBeCloseTo(5.5225, 10);
    expect(r?.agent_cost_per_success).toBeNull();
    expect(r?.cost_winner).toBeNull();
    expect(r?.savings_per_success).toBeNull();
    // median(4, 7) = 5.5 vs 15
    expect(r?.agent_median_human_minutes).toBe(5.5);
    expect(r?.time_winner).toBe('agent');
  });

  it('declares direct winner and ties', () => {
    const agent = [computeRun({ ...runA, review_minutes: 60 }, params)];
    const directCheap = computeResults([], [{ occurred_at: '2026-01-10', task_category: 'Invoice matching', duration_minutes: 1 }], params, janFeb).direct;
    expect(compareChannels(agent, directCheap)[0]?.cost_winner).toBe('direct');
    const same = computeResults([], [{ occurred_at: '2026-01-10', task_category: 'Invoice matching', duration_minutes: 60 }], params, janFeb).direct;
    expect(compareChannels(agent, same)[0]?.time_winner).toBe('tie');
  });
});

describe('sumTotals', () => {
  it('summing two workspaces equals analysing them together (same params)', () => {
    const p = { ...params, platform_cost_monthly: 5 };
    const a = analyze([runA, runB], [], p, janFeb).totals;
    const b = analyze([runC, runD], [], p, janFeb).totals;
    const s = sumTotals([a, b]);
    expect(s.runs).toBe(4);
    expect(s.value_usd).toBeCloseTo(55, 10);
    // platform is allocated per workspace: 2 * (2 months * 5)
    expect(s.platform_cost_usd).toBeCloseTo(20, 10);
    expect(s.net_usd).toBeCloseTo(a.net_usd + b.net_usd, 10);
    expect(s.roi_ratio).toBeCloseTo(s.value_usd / s.cost_usd, 10);
    expect(s.success_rate).toBe(0.5);
    expect(s.months_in_period).toBe(2);
    expect(s.excluded_count).toBe(1);
  });
  it('handles an empty list', () => {
    const s = sumTotals([]);
    expect(s.runs).toBe(0);
    expect(s.roi_ratio).toBeNull();
    expect(s.payback_months).toBe(0);
    expect(sumTotals([], 3).months_in_period).toBe(3);
  });
});
