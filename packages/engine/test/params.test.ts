import { describe, expect, it } from 'vitest';
import {
  analyze,
  compareScenarios,
  computeRun,
  computeScenario,
  diffObjects,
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
    expect(p.adoption_multiplier).toBe(1);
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

describe('computeScenario', () => {
  it('applies the "Conservative" scenario: rates -15%, partial credit 0.3', () => {
    const s = computeScenario(params, { labour_rate_multiplier: 0.85, partial_credit: 0.3 });
    expect(s.labour_rates.default).toBeCloseTo(51, 10);
    expect(s.labour_rates['Invoice matching']).toBeCloseTo(76.5, 10);
    expect(s.partial_credit).toBe(0.3);
    const r = computeRun(runB, s);
    // value = 0.3 * 20/60 * 51 = 5.1 ; review = 4/60 * 51 = 3.4
    expect(r.value_usd).toBeCloseTo(5.1, 10);
    expect(r.review_cost_usd).toBeCloseTo(3.4, 10);
    // base params untouched
    expect(params.labour_rates.default).toBe(60);
  });
  it('scales token prices and merges maps', () => {
    const s = computeScenario(params, {
      token_price_multiplier: 2,
      category_baselines: { 'Code review': 25 },
      labour_rates: { 'Code review': 120 },
      token_prices: { m2: { input: 1, output: 2, cached_input: 0.5 } },
    });
    expect(s.token_prices.m1).toEqual({ input: 6, output: 30, cached_input: 0.6 });
    expect(s.token_prices.m2).toEqual({ input: 2, output: 4, cached_input: 1 });
    expect(s.category_baselines).toEqual({ 'Invoice matching': 30, 'Ticket triage': 12, 'Code review': 25 });
    expect(s.labour_rates['Code review']).toBe(120);
  });
  it('is a no-op with no overrides', () => {
    expect(computeScenario(params, undefined)).toEqual(params);
    expect(computeScenario(params, { labour_rate_multiplier: 1, token_price_multiplier: 1 })).toEqual(params);
  });
});

describe('compareScenarios', () => {
  it('returns deltas against the first entry', () => {
    const base = analyze(runs, direct, params, janFeb).totals;
    const cons = analyze(runs, direct, computeScenario(params, { labour_rate_multiplier: 0.85, partial_credit: 0.3 }), janFeb).totals;
    const rows = compareScenarios([
      { id: 'base', name: 'Base', totals: base },
      { id: 'c', name: 'Conservative', totals: cons },
    ]);
    expect(rows[0]?.delta.net_usd).toBe(0);
    expect(rows[1]?.delta.net_usd).toBeCloseTo(cons.net_usd - base.net_usd, 10);
    expect(rows[1]?.delta.runs).toBe(0);
  });
  it('yields null deltas when a ratio is undefined', () => {
    const empty = analyze([], [], params, janFeb).totals;
    const base = analyze(runs, direct, params, janFeb).totals;
    const rows = compareScenarios([
      { id: 'a', name: 'A', totals: base },
      { id: 'b', name: 'B', totals: empty },
    ]);
    expect(rows[1]?.delta.roi_ratio).toBeNull();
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
      labour_rate_multiplier: -1,
    } as never);
    const paths = issues.map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'labour_rates.default',
        'token_prices.m.input',
        'token_prices.m.cached_input',
        'category_baselines.X',
        'partial_credit',
        'default_review_minutes',
        'labour_rate_multiplier',
      ]),
    );
  });
});

describe('diffObjects', () => {
  it('reports added, removed and changed leaves with dotted paths', () => {
    const d = diffObjects(
      { labour_rates: { default: 85, a: 1 }, partial_credit: 0.5, list: [1, 2] },
      { labour_rates: { default: 95, b: 2 }, partial_credit: 0.5, list: [1, 3] },
    );
    expect(d).toEqual([
      { path: 'labour_rates.a', before: 1, after: undefined, kind: 'removed' },
      { path: 'labour_rates.b', before: undefined, after: 2, kind: 'added' },
      { path: 'labour_rates.default', before: 85, after: 95, kind: 'changed' },
      { path: 'list', before: [1, 2], after: [1, 3], kind: 'changed' },
    ]);
  });
  it('returns nothing for equal values', () => {
    expect(diffObjects({ a: { b: 1 } }, { a: { b: 1 } })).toEqual([]);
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
