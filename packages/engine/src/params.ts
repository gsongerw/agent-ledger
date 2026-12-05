import {
  DEFAULT_SCALARS,
  type LabourRates,
  type ModelParams,
  type OrgDefaultsInput,
  type RoiParams,
  type TokenPrice,
} from './types';

/** Fallback loaded hourly rate if org defaults do not define a `default` rate (SPEC §8: $85/h). */
export const FALLBACK_DEFAULT_RATE = 85;

/** Converts stored org defaults (arrays) into the engine's keyed maps. */
export function orgDefaultsToMaps(defaults: OrgDefaultsInput | null | undefined): {
  labour_rates: LabourRates;
  token_prices: Record<string, TokenPrice>;
} {
  const labour: Record<string, number> = {};
  for (const r of defaults?.labour_rates ?? []) labour[r.key] = r.loaded_hourly_usd;
  const prices: Record<string, TokenPrice> = {};
  for (const p of defaults?.token_prices ?? []) {
    prices[p.model] = { input: p.input, output: p.output, cached_input: p.cached_input };
  }
  return {
    labour_rates: { ...labour, default: labour.default ?? FALLBACK_DEFAULT_RATE },
    token_prices: prices,
  };
}

/**
 * Resolves the parameters a workspace computes with:
 * org defaults  <-  workspace assumptions  <-  scalar defaults for anything unset.
 */
export function resolveParams(
  orgDefaults: OrgDefaultsInput | null | undefined,
  model: ModelParams | null | undefined,
): RoiParams {
  const base = orgDefaultsToMaps(orgDefaults);
  const m = model ?? {};
  const labour = { ...base.labour_rates, ...(m.labour_rates ?? {}) } as LabourRates;
  return {
    currency: 'USD',
    labour_rates: labour,
    token_prices: { ...base.token_prices, ...(m.token_prices ?? {}) },
    category_baselines: { ...(m.category_baselines ?? {}) },
    default_review_minutes: m.default_review_minutes ?? DEFAULT_SCALARS.default_review_minutes,
    partial_credit: m.partial_credit ?? DEFAULT_SCALARS.partial_credit,
    failure_rework_minutes: m.failure_rework_minutes ?? DEFAULT_SCALARS.failure_rework_minutes,
    platform_cost_monthly: m.platform_cost_monthly ?? DEFAULT_SCALARS.platform_cost_monthly,
  };
}

/** Loaded hourly rate for a task category: category rate, else the default rate. */
export function rateFor(params: RoiParams, category: string): number {
  const r = params.labour_rates[category];
  return r !== undefined ? r : params.labour_rates.default;
}

export interface ParamIssue {
  path: string;
  message: string;
}

/** Sanity checks for user-entered params. Returns an empty list when valid. */
export function validateParams(p: ModelParams): ParamIssue[] {
  const issues: ParamIssue[] = [];
  const nonNeg = (path: string, v: unknown) => {
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isFinite(v)) issues.push({ path, message: 'Must be a number' });
    else if (v < 0) issues.push({ path, message: 'Must be zero or more' });
  };
  for (const [k, v] of Object.entries(p.labour_rates ?? {})) nonNeg(`labour_rates.${k}`, v);
  for (const [k, v] of Object.entries(p.token_prices ?? {})) {
    nonNeg(`token_prices.${k}.input`, v.input);
    nonNeg(`token_prices.${k}.output`, v.output);
    nonNeg(`token_prices.${k}.cached_input`, v.cached_input);
  }
  for (const [k, v] of Object.entries(p.category_baselines ?? {})) nonNeg(`category_baselines.${k}`, v);
  nonNeg('default_review_minutes', p.default_review_minutes);
  nonNeg('failure_rework_minutes', p.failure_rework_minutes);
  nonNeg('platform_cost_monthly', p.platform_cost_monthly);
  nonNeg('partial_credit', p.partial_credit);
  if (p.partial_credit !== undefined && p.partial_credit > 1) {
    issues.push({ path: 'partial_credit', message: 'Must be between 0 and 1' });
  }
  return issues;
}
