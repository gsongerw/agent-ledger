import { rateFor } from './params';
import { toDay, toMonth } from './period';
import type { AgentRunInput, DirectResult, DirectTaskInput, Outcome, PriceStatus, RoiParams, RunResult, TokenPrice } from './types';

/** Price key used as a fallback for models that are missing from the price table. */
export const UNKNOWN_MODEL_PRICE_KEY = 'unknown';

/** success: 1 · partial: partial_credit · failed: 0 */
export function creditFor(outcome: Outcome, params: RoiParams): number {
  if (outcome === 'success') return 1;
  if (outcome === 'partial') return params.partial_credit;
  return 0;
}

export function priceFor(params: RoiParams, model: string): { price: TokenPrice | null; status: PriceStatus } {
  const exact = params.token_prices[model];
  if (exact) return { price: exact, status: 'priced' };
  const fallback = params.token_prices[UNKNOWN_MODEL_PRICE_KEY];
  if (fallback) return { price: fallback, status: 'fallback' };
  return { price: null, status: 'unknown' };
}

/**
 * token_cost = ((tokens_in - cached) * input + cached * cached_input + tokens_out * output) / 1e6
 * `cached` is clamped to [0, tokens_in].
 */
export function tokenCost(price: TokenPrice, tokensIn: number, tokensOut: number, tokensCached = 0): number {
  const cached = Math.min(Math.max(tokensCached, 0), Math.max(tokensIn, 0));
  const uncached = Math.max(tokensIn, 0) - cached;
  return (uncached * price.input + cached * price.cached_input + Math.max(tokensOut, 0) * price.output) / 1e6;
}

/**
 * Computes value, cost and time saved for one agent run (SPEC §5 "Per agent run").
 *
 * baseline_min = record.human_baseline_minutes ?? category_baselines[cat] ?? null
 * rate         = labour_rates[cat] ?? labour_rates.default
 * credit       = success 1 | partial partial_credit | failed 0
 * value        = credit * baseline_min/60 * rate          (0 and `excluded` when baseline is null)
 * review_cost  = (record.review_minutes ?? default_review_minutes)/60 * rate
 * rework_cost  = failed ? failure_rework_minutes/60 * rate : 0
 * cost         = token_cost + review_cost + rework_cost
 * hours_saved  = credit*baseline_min/60 - (review + rework minutes)/60   (0 when excluded)
 */
export function computeRun(run: AgentRunInput, params: RoiParams): RunResult {
  const day = toDay(run.occurred_at);
  const cat = run.task_category;
  const rate = rateFor(params, cat);
  const credit = creditFor(run.outcome, params);

  const recordBaseline = run.human_baseline_minutes;
  const categoryBaseline = params.category_baselines[cat];
  let baseline: number | null = null;
  let baselineSource: RunResult['baseline_source'] = null;
  if (recordBaseline !== null && recordBaseline !== undefined) {
    baseline = recordBaseline;
    baselineSource = 'record';
  } else if (categoryBaseline !== undefined) {
    baseline = categoryBaseline;
    baselineSource = 'category';
  }

  const { price, status } = priceFor(params, run.model);
  const token = price ? tokenCost(price, run.tokens_in, run.tokens_out, run.tokens_cached ?? 0) : 0;

  const reviewMinutes = run.review_minutes ?? params.default_review_minutes;
  const reworkMinutes = run.outcome === 'failed' ? params.failure_rework_minutes : 0;
  const review = (reviewMinutes / 60) * rate;
  const rework = (reworkMinutes / 60) * rate;

  const excluded = baseline === null;
  const value = excluded ? 0 : ((credit * (baseline as number)) / 60) * rate;
  const hoursSaved = excluded ? 0 : (credit * (baseline as number)) / 60 - (reviewMinutes + reworkMinutes) / 60;
  const cost = token + review + rework;

  return {
    day,
    month: toMonth(day),
    task_category: cat,
    model: run.model,
    outcome: run.outcome,
    credit,
    rate,
    baseline_minutes: baseline,
    baseline_source: baselineSource,
    price_status: status,
    review_minutes: reviewMinutes,
    review_source: run.review_minutes === null || run.review_minutes === undefined ? 'model_default' : 'record',
    rework_minutes: reworkMinutes,
    value_usd: value,
    token_cost_usd: token,
    review_cost_usd: review,
    rework_cost_usd: rework,
    cost_usd: cost,
    net_usd: value - cost,
    hours_saved: hoursSaved,
    excluded,
  };
}

/** labour_cost = duration_minutes/60 * rate (SPEC §5 "Per direct task"). Outcome defaults to success. */
export function computeDirect(task: DirectTaskInput, params: RoiParams): DirectResult {
  const day = toDay(task.occurred_at);
  const rate = rateFor(params, task.task_category);
  const minutes = Math.max(task.duration_minutes, 0);
  return {
    day,
    month: toMonth(day),
    task_category: task.task_category,
    outcome: task.outcome ?? 'success',
    rate,
    duration_minutes: minutes,
    labour_cost_usd: (minutes / 60) * rate,
  };
}
