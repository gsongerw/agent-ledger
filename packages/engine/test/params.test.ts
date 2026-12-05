import { describe, expect, it } from 'vitest';
import {
  analyze,
  computeRun,
  median,
  orgDefaultsToMaps,
  rateFor,
  relativeChange,
  resolveParams,
  validateParams,
  FALLBACK_DEFAULT_RATE,
} from '../src';
import { direct, janFeb, params, runB, runs } from './fixtures';

const org = {
  labour_rates: [
    { key: 'default', label: 'Default', loaded_hourly_usd: 85 },
    { key: 'Invoice matching', label: 'Invoice matching', loaded_hourly_usd: 95 },
  ],
  token_prices: [{ model: 'm1', input: 3, output: 15, cached_input: 0.3 }],
};

describe('resolveParams', () => {
  it('layers model overrides on org defaults and fills scalar defaults', () => {
    const p = resolveParams(org, { labour_rates: { default: 100 }, category_baselines: { X: 12 } });
    expect(p.labour_rates).toEqual({ default: 100, 'Invoice matching': 95 });
    expect(p.token_prices.m1).toEqual({ input: 3, output: 15, cached_input: 0.3 });
    expect(p.category_baselines).toEqual({ X: 12 });
    expect(p.default_review_minutes).toBe(2);
    expect(p.partial_credit).toBe(0.5);
    expect(p.failure_rework_minutes).toBe(5);
    expect(p.platform_cost_monthly).toBe(0);
    expect(p.currency).toBe('USD');
  });
  it('falls back to $85/h when nothing defines a default rate', () => {
    expect(resolveParams(null, null).labour_rates.default).toBe(FALLBACK_DEFAULT_RATE);
    expect(orgDefaultsToMaps(undefined).token_prices).toEqual({});
  });
  it('keeps explicit scalar overrides, including zero', () => {
    const p = resolveParams(org, { partial_credit: 0, platform_cost_monthly: 250, token_prices: { m2: { input: 1, output: 1, cached_input: 0 } } });
    expect(p.partial_credit).toBe(0);
    expect(p.platform_cost_monthly).toBe(250);
    expect(Object.keys(p.token_prices).sort()).toEqual(['m1', 'm2']);
  });
});

describe('rateFor', () => {
  it('uses the category rate, else default', () => {
    expect(rateFor(params, 'Invoice matching')).toBe(90);
    expect(rateFor(params, 'Anything')).toBe(60);
  });
});

describe('validateParams', () => {
  it('accepts valid params', () => {
    expect(validateParams({ labour_rates: { default: 80 }, partial_credit: 0.4 })).toEqual([]);
  });
  it('rejects negatives, non-numbers and partial credit above 1', () => {
    const issues = validateParams({
      labour_rates: { default: -1 },
      token_prices: { m: { input: Number.NaN, output: 1, cached_input: -1 } },
      category_baselines: { X: -3 },
      partial_credit: 1.5,
      default_review_minutes: -2,
    });
    const paths = issues.map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'labour_rates.default',
        'token_prices.m.input',
        'token_prices.m.cached_input',
        'category_baselines.X',
        'partial_credit',
        'default_review_minutes',
      ]),
    );
  });
});

describe('stats', () => {
  it('median of odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it('relative change', () => {
    expect(relativeChange(110, 100)).toBeCloseTo(0.1, 10);
    expect(relativeChange(-50, -100)).toBeCloseTo(0.5, 10);
    expect(relativeChange(1, 0)).toBeNull();
    expect(relativeChange(null, 1)).toBeNull();
  });
});
