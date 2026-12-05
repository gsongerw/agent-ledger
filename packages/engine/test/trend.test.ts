import { describe, expect, it } from 'vitest';
import { collectWarnings, compareChannels, computeResults, computeRun, trendBuckets, trendGranularity, COMPARISON_MIN_SAMPLE } from '../src';
import type { AgentRunInput } from '../src';
import { params, runA, runB, runC, runD } from './fixtures';

const run = (day: string, extra: Partial<AgentRunInput> = {}): AgentRunInput => ({
  occurred_at: `${day}T10:00:00Z`,
  task_category: 'Invoice matching',
  model: 'm1',
  tokens_in: 0,
  tokens_out: 0,
  outcome: 'success',
  review_minutes: 0,
  ...extra,
});

describe('trendGranularity', () => {
  it('is weekly up to 120 days, monthly beyond', () => {
    expect(trendGranularity({ from: '2026-01-01', to: '2026-04-30' })).toBe('week'); // 120 days
    expect(trendGranularity({ from: '2026-01-01', to: '2026-05-01' })).toBe('month');
  });
});

describe('trendBuckets', () => {
  // Period: Wed 2026-03-04 .. Sun 2026-03-15 (12 days, two calendar weeks). Range adds the previous 12 days.
  const period = { from: '2026-03-04', to: '2026-03-15' };
  const range = { from: '2026-02-21', to: '2026-03-15' };

  it('buckets by Monday weeks, adds context and marks the period', () => {
    const runs = computeResults([run('2026-02-23'), run('2026-03-02'), run('2026-03-04'), run('2026-03-15')], [], params, range).runs;
    const t = trendBuckets(runs, params, period, range);
    expect(t.granularity).toBe('week');
    // Weeks starting Mon 02-23, 03-02 (touches period: Wed 03-04), 03-09. The week of 02-16 starts before the range.
    expect(t.buckets.map((b) => b.start)).toEqual(['2026-02-23', '2026-03-02', '2026-03-09']);
    expect(t.buckets.map((b) => b.in_period)).toEqual([false, true, true]);
    expect(t.buckets.map((b) => b.runs)).toEqual([1, 2, 1]);
    // Each success: 30 min baseline at $90/h = $45 of value.
    expect(t.buckets[1]!.value_usd).toBeCloseTo(90, 10);
    expect(t.buckets.every((b) => !b.partial && b.projected === null)).toBe(true);
  });

  it('projects a partial last bucket at its run rate', () => {
    // Range ends Wed 03-11: the week of 03-09 has 3 of 7 days.
    const p = { from: '2026-03-02', to: '2026-03-11' };
    const r = { from: '2026-02-01', to: '2026-03-11' };
    const runs = computeResults([run('2026-03-09'), run('2026-03-10'), run('2026-03-11')], [], { ...params, platform_cost_monthly: 31 }, r).runs;
    const t = trendBuckets(runs, { ...params, platform_cost_monthly: 31 }, p, r);
    const last = t.buckets[t.buckets.length - 1]!;
    expect(last.start).toBe('2026-03-09');
    expect(last.partial).toBe(true);
    expect(last.covered_days).toBe(3);
    expect(last.days).toBe(7);
    // 3 runs × $45 = $135 so far, platform 3 days of a 31-day month at $31/month = $3.
    expect(last.value_usd).toBeCloseTo(135, 10);
    expect(last.platform_cost_usd).toBeCloseTo(3, 10);
    // Projected: value 135 × 7/3 = 315; cost: variable 0 + platform for 7 days = 7.
    expect(last.projected!.value_usd).toBeCloseTo(315, 10);
    expect(last.projected!.cost_usd).toBeCloseTo(7, 10);
    expect(last.projected!.net_usd).toBeCloseTo(308, 10);
    // At least six buckets overall when the range allows.
    expect(t.buckets.length).toBeGreaterThanOrEqual(6);
  });

  it('uses calendar months for long periods', () => {
    const p = { from: '2026-01-01', to: '2026-06-30' };
    const r = { from: '2025-07-01', to: '2026-06-30' };
    const runs = computeResults([run('2025-12-15'), run('2026-06-30')], [], params, r).runs;
    const t = trendBuckets(runs, params, p, r);
    expect(t.granularity).toBe('month');
    expect(t.buckets[0]!.start).toBe('2025-11-01');
    expect(t.buckets.filter((b) => b.in_period)).toHaveLength(6);
    expect(t.buckets[t.buckets.length - 1]!.end).toBe('2026-06-30');
    expect(t.buckets.find((b) => b.start === '2025-12-01')!.runs).toBe(1);
  });

  it('marks a bucket that starts before the data range as partial', () => {
    const p = { from: '2026-03-04', to: '2026-03-08' };
    const t = trendBuckets([], params, p, p, 6, 0);
    expect(t.buckets).toHaveLength(1);
    expect(t.buckets[0]!.covered_days).toBe(5);
    expect(t.buckets[0]!.partial).toBe(true);
    // No runs: projection is zero-safe.
    expect(t.buckets[0]!.projected!.net_usd).toBe(0);
  });
});

describe('comparison honesty flags', () => {
  const janFeb = { from: '2026-01-01', to: '2026-02-28' };
  it('reports review source, missing baselines, low samples and minutes saved', () => {
    const runs = computeResults([runA, runB, runC, runD], [], params, janFeb).runs;
    const direct = computeResults(
      [],
      [
        { occurred_at: '2026-01-10', task_category: 'Ticket triage', duration_minutes: 15 },
        { occurred_at: '2026-01-11', task_category: 'Code review', duration_minutes: 40 },
      ],
      params,
      janFeb,
    ).direct;
    const rows = compareChannels(runs, direct);
    const triage = rows.find((r) => r.task_category === 'Ticket triage')!;
    // B has review_minutes on the record, C uses the model default.
    expect(triage.agent_review_source).toBe('mixed');
    expect(triage.low_sample).toBe(true);
    expect(triage.no_baseline).toBe(false);
    // median(B: 4, C: 2 + 5 rework) = 5.5 vs 15 direct minutes.
    expect(triage.minutes_saved_per_task).toBe(9.5);
    const review = rows.find((r) => r.task_category === 'Code review')!;
    expect(review.agent_review_source).toBe('model_default');
    expect(review.agent_runs_without_baseline).toBe(1);
    expect(review.no_baseline).toBe(true);
  });

  it('is not low-sample with enough tasks on both sides', () => {
    const n = COMPARISON_MIN_SAMPLE;
    const runs = Array.from({ length: n }, () => computeRun({ ...runA, review_minutes: 3 }, params));
    const direct = computeResults(
      [],
      Array.from({ length: n }, () => ({ occurred_at: '2026-01-10', task_category: 'Invoice matching', duration_minutes: 20 })),
      params,
      janFeb,
    ).direct;
    const row = compareChannels(runs, direct)[0]!;
    expect(row.low_sample).toBe(false);
    expect(row.agent_review_source).toBe('record');
  });
});

describe('warning grammar', () => {
  it('uses singular forms for one run', () => {
    const one = collectWarnings([computeRun(runC, params), computeRun(runD, params)]);
    expect(one.find((w) => w.code === 'unknown_model')!.message).toMatch(/^1 run uses model mystery/);
    expect(one.find((w) => w.code === 'missing_baseline')!.message).toMatch(/^1 run in "Code review" has no human baseline\. It counts/);
    const two = collectWarnings([computeRun(runC, params), computeRun(runC, params)]);
    expect(two[0]!.message).toMatch(/^2 runs use model/);
    const fb = collectWarnings([computeRun(runC, { ...params, token_prices: { ...params.token_prices, unknown: { input: 1, output: 1, cached_input: 1 } } })]);
    expect(fb[0]!.message).toMatch(/^1 run uses model mystery, priced with the "unknown" fallback/);
  });
});
