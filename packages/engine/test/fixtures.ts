import type { AgentRunInput, DirectTaskInput, RoiParams } from '../src';

/**
 * Hand-checked fixture. Every expected number in the tests is worked out by hand
 * in the comments next to the assertion.
 */
export const params: RoiParams = {
  currency: 'USD',
  labour_rates: { default: 60, 'Invoice matching': 90 },
  token_prices: { m1: { input: 3, output: 15, cached_input: 0.3 } },
  category_baselines: { 'Invoice matching': 30, 'Ticket triage': 12 },
  default_review_minutes: 2,
  partial_credit: 0.5,
  failure_rework_minutes: 5,
  platform_cost_monthly: 0,
  adoption_multiplier: 1,
};

/** A: success, category baseline, cached tokens, category labour rate. */
export const runA: AgentRunInput = {
  id: 'A',
  occurred_at: '2026-01-10T09:00:00Z',
  task_category: 'Invoice matching',
  model: 'm1',
  tokens_in: 100_000,
  tokens_out: 2_000,
  tokens_cached: 20_000,
  outcome: 'success',
};

/** B: partial, record baseline + record review minutes, default rate. */
export const runB: AgentRunInput = {
  id: 'B',
  occurred_at: '2026-01-20T12:00:00Z',
  task_category: 'Ticket triage',
  model: 'm1',
  tokens_in: 10_000,
  tokens_out: 1_000,
  outcome: 'partial',
  human_baseline_minutes: 20,
  review_minutes: 4,
};

/** C: failed run on a model with no price. */
export const runC: AgentRunInput = {
  id: 'C',
  occurred_at: '2026-02-05T08:30:00Z',
  task_category: 'Ticket triage',
  model: 'mystery',
  tokens_in: 50_000,
  tokens_out: 500,
  outcome: 'failed',
};

/** D: success but no baseline anywhere -> excluded from value. */
export const runD: AgentRunInput = {
  id: 'D',
  occurred_at: '2026-02-28T23:59:59Z',
  task_category: 'Code review',
  model: 'm1',
  tokens_in: 0,
  tokens_out: 0,
  outcome: 'success',
};

export const runs = [runA, runB, runC, runD];

export const direct: DirectTaskInput[] = [
  { occurred_at: '2026-01-11', task_category: 'Invoice matching', duration_minutes: 20 },
  { occurred_at: '2026-01-12', task_category: 'Invoice matching', duration_minutes: 40, outcome: 'success' },
  { occurred_at: '2026-01-13', task_category: 'Invoice matching', duration_minutes: 30, outcome: 'failed' },
  { occurred_at: '2026-01-14', task_category: 'Ticket triage', duration_minutes: 15 },
  // Outside the Jan–Feb period:
  { occurred_at: '2026-03-02', task_category: 'Ticket triage', duration_minutes: 999 },
];

export const janFeb = { from: '2026-01-01', to: '2026-02-28' };
