import { describe, expect, it } from 'vitest';
import { analyze, computeRun, trendBuckets, usefulnessShare, usefulnessVerdict, type AgentRunInput, type DirectTaskInput } from '../src';
import { params } from './fixtures';

/** A category with enough data where the agent costs $2 per success at 90% and direct work $10 at 92%. */
const base = {
  agent_runs: 100,
  direct_tasks: 40,
  no_baseline: false,
  agent_cost_per_success: 2,
  direct_cost_per_success: 10,
  agent_success_rate: 0.9,
  direct_success_rate: 0.92,
};

describe('usefulnessVerdict: each rule', () => {
  it('Useful: cheaper per success and at most 5 points less successful', () => {
    const v = usefulnessVerdict(base);
    expect(v.verdict).toBe('useful');
    expect(v.reason).toContain('Saves 80%');
  });
  it('Useful at the boundaries: exactly 5 points lower and exactly a 20% saving', () => {
    expect(usefulnessVerdict({ ...base, agent_success_rate: 0.87, direct_success_rate: 0.92 }).verdict).toBe('useful');
    expect(usefulnessVerdict({ ...base, agent_cost_per_success: 8 }).verdict).toBe('useful');
  });
  it('Marginal: cheaper, but more than 5 points less successful', () => {
    const v = usefulnessVerdict({ ...base, agent_success_rate: 0.86 });
    expect(v.verdict).toBe('marginal');
    expect(v.reason).toContain('6.0 pts lower');
  });
  it('Marginal: cheaper, but saves less than 20% of the cost', () => {
    const v = usefulnessVerdict({ ...base, agent_cost_per_success: 8.5 });
    expect(v.verdict).toBe('marginal');
    expect(v.reason).toContain('saves only 15%');
  });
  it('Not useful: the agent costs the same or more per success', () => {
    expect(usefulnessVerdict({ ...base, agent_cost_per_success: 10 }).verdict).toBe('not_useful');
    expect(usefulnessVerdict({ ...base, agent_cost_per_success: 12, agent_success_rate: 0.5 }).verdict).toBe('not_useful');
  });
  it('Not enough data: fewer than 30 tasks on either side', () => {
    expect(usefulnessVerdict({ ...base, agent_runs: 29 }).verdict).toBe('not_enough_data');
    const v = usefulnessVerdict({ ...base, direct_tasks: 12 });
    expect(v.verdict).toBe('not_enough_data');
    expect(v.reason).toContain('100 agent, 12 direct');
    expect(usefulnessVerdict({ ...base, agent_runs: 30, direct_tasks: 30 }).verdict).toBe('useful');
  });
  it('Not enough data: no baseline, even when the agent is cheaper', () => {
    const v = usefulnessVerdict({ ...base, no_baseline: true });
    expect(v.verdict).toBe('not_enough_data');
    expect(v.reason).toContain('no human baseline');
  });
  it('Not enough data: no successes on one side, so no cost per success', () => {
    expect(usefulnessVerdict({ ...base, agent_cost_per_success: null }).verdict).toBe('not_enough_data');
  });
});

describe('usefulnessShare', () => {
  it('divides runs in Useful categories by all agent runs, including uncompared ones', () => {
    const u = usefulnessShare(
      [
        { verdict: 'useful', agent_runs: 60 },
        { verdict: 'marginal', agent_runs: 20 },
        { verdict: 'useful', agent_runs: 30 },
      ],
      200,
    );
    expect(u.share).toBeCloseTo(0.45, 10);
    expect(u.useful_runs).toBe(90);
    expect(u.runs_not_compared).toBe(90);
    expect(u.categories_by_verdict).toEqual({ useful: 2, marginal: 1, not_useful: 0, not_enough_data: 0 });
    expect(u.runs_by_verdict.marginal).toBe(20);
  });
  it('is null without runs', () => {
    expect(usefulnessShare([], 0).share).toBeNull();
  });
});

describe('analyze: verdicts on real comparisons', () => {
  const day = (i: number) => `2026-01-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z`;
  const agent = (cat: string, n: number, failEvery: number): AgentRunInput[] =>
    Array.from({ length: n }, (_, i) => ({
      occurred_at: day(i),
      task_category: cat,
      model: 'm1',
      tokens_in: 10_000,
      tokens_out: 1_000,
      outcome: i % failEvery === 0 ? 'failed' : 'success',
    }));
  const human = (cat: string, n: number, minutes: number): DirectTaskInput[] =>
    Array.from({ length: n }, (_, i) => ({ occurred_at: day(i), task_category: cat, duration_minutes: minutes, outcome: 'success' }));
  const period = { from: '2026-01-01', to: '2026-01-31' };

  it('labels each category and computes the share', () => {
    // Invoice matching: agent ~ $3.4 per success vs $45 direct at 90/min rate -> useful.
    // Ticket triage: direct takes 2 min ($2) -> the agent (2 min review + tokens) is not cheaper -> not useful.
    // Code review: only 10 direct tasks -> not enough data.
    const a = analyze(
      [...agent('Invoice matching', 50, 50), ...agent('Ticket triage', 40, 40), ...agent('Code review', 40, 40)],
      [...human('Invoice matching', 40, 30), ...human('Ticket triage', 40, 2), ...human('Code review', 10, 20)],
      { ...params, category_baselines: { 'Invoice matching': 30, 'Ticket triage': 12, 'Code review': 20 } },
      period,
    );
    const by = Object.fromEntries(a.comparison.map((r) => [r.task_category, r.verdict]));
    expect(by).toEqual({ 'Invoice matching': 'useful', 'Ticket triage': 'not_useful', 'Code review': 'not_enough_data' });
    expect(a.usefulness.share).toBeCloseTo(50 / 130, 10);
    expect(a.usefulness.total_runs).toBe(130);
  });
});

describe('trendBuckets: no buckets before the first record', () => {
  it('drops in-period buckets that end before the data starts', () => {
    const runs = [computeRun({ occurred_at: '2026-03-20T10:00:00Z', task_category: 'Ticket triage', model: 'm1', tokens_in: 1, tokens_out: 1, outcome: 'success' }, params)];
    const t = trendBuckets(runs, params, { from: '2026-01-01', to: '2026-03-31' }, { from: '2026-03-18', to: '2026-03-31' });
    expect(t.buckets[0]!.start).toBe('2026-03-16');
    expect(t.buckets.every((b) => b.end >= '2026-03-18')).toBe(true);
  });
  it('returns no buckets when the period ends before the first record', () => {
    expect(trendBuckets([], params, { from: '2026-01-01', to: '2026-01-31' }, { from: '2026-03-18', to: '2026-03-31' }).buckets).toEqual([]);
  });
});
