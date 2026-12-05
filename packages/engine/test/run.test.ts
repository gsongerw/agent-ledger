import { describe, expect, it } from 'vitest';
import { computeDirect, computeRun, creditFor, priceFor, tokenCost } from '../src';
import { params, runA, runB, runC, runD } from './fixtures';

describe('tokenCost', () => {
  it('prices uncached input, cached input and output per 1M tokens', () => {
    // (80,000*3 + 20,000*0.3 + 2,000*15) / 1e6 = (240,000 + 6,000 + 30,000)/1e6 = 0.276
    expect(tokenCost({ input: 3, output: 15, cached_input: 0.3 }, 100_000, 2_000, 20_000)).toBeCloseTo(0.276, 10);
  });
  it('clamps cached tokens to [0, tokens_in] and negative counts to 0', () => {
    // cached 500 > in 100 -> all 100 cached: 100*0.3/1e6
    expect(tokenCost({ input: 3, output: 15, cached_input: 0.3 }, 100, 0, 500)).toBeCloseTo(0.00003, 12);
    expect(tokenCost({ input: 3, output: 15, cached_input: 0.3 }, -10, -10, -10)).toBe(0);
  });
});

describe('creditFor', () => {
  it('maps outcomes to credit', () => {
    expect(creditFor('success', params)).toBe(1);
    expect(creditFor('partial', params)).toBe(0.5);
    expect(creditFor('failed', params)).toBe(0);
  });
});

describe('priceFor', () => {
  it('returns exact, fallback and unknown price statuses', () => {
    expect(priceFor(params, 'm1').status).toBe('priced');
    expect(priceFor(params, 'nope')).toEqual({ price: null, status: 'unknown' });
    const withFallback = { ...params, token_prices: { ...params.token_prices, unknown: { input: 1, output: 2, cached_input: 0.1 } } };
    expect(priceFor(withFallback, 'nope').status).toBe('fallback');
  });
});

describe('computeRun', () => {
  it('run A: success with category baseline and category rate', () => {
    const r = computeRun(runA, params);
    expect(r.day).toBe('2026-01-10');
    expect(r.month).toBe('2026-01');
    expect(r.rate).toBe(90);
    expect(r.baseline_minutes).toBe(30);
    expect(r.baseline_source).toBe('category');
    // value = 1 * 30/60 * 90 = 45
    expect(r.value_usd).toBeCloseTo(45, 10);
    expect(r.token_cost_usd).toBeCloseTo(0.276, 10);
    // review = 2/60 * 90 = 3
    expect(r.review_cost_usd).toBeCloseTo(3, 10);
    expect(r.rework_cost_usd).toBe(0);
    expect(r.cost_usd).toBeCloseTo(3.276, 10);
    expect(r.net_usd).toBeCloseTo(41.724, 10);
    // hours = 30/60 - 2/60 = 0.466667
    expect(r.hours_saved).toBeCloseTo(28 / 60, 10);
    expect(r.excluded).toBe(false);
  });

  it('run B: partial credit, record baseline and record review minutes', () => {
    const r = computeRun(runB, params);
    expect(r.rate).toBe(60);
    expect(r.baseline_source).toBe('record');
    expect(r.credit).toBe(0.5);
    // value = 0.5 * 20/60 * 60 = 10
    expect(r.value_usd).toBeCloseTo(10, 10);
    // tokens = (10,000*3 + 1,000*15)/1e6 = 0.045
    expect(r.token_cost_usd).toBeCloseTo(0.045, 10);
    // review = 4/60*60 = 4
    expect(r.review_cost_usd).toBeCloseTo(4, 10);
    expect(r.cost_usd).toBeCloseTo(4.045, 10);
    // hours = 0.5*20/60 - 4/60 = 0.1
    expect(r.hours_saved).toBeCloseTo(0.1, 10);
  });

  it('run C: failed run on an unpriced model adds rework and flags the price', () => {
    const r = computeRun(runC, params);
    expect(r.price_status).toBe('unknown');
    expect(r.token_cost_usd).toBe(0);
    expect(r.value_usd).toBe(0);
    // review 2/60*60 = 2, rework 5/60*60 = 5
    expect(r.review_cost_usd).toBeCloseTo(2, 10);
    expect(r.rework_cost_usd).toBeCloseTo(5, 10);
    expect(r.rework_minutes).toBe(5);
    expect(r.net_usd).toBeCloseTo(-7, 10);
    // hours = 0 - 7/60
    expect(r.hours_saved).toBeCloseTo(-7 / 60, 10);
  });

  it('run C with an "unknown" fallback price', () => {
    const p = { ...params, token_prices: { ...params.token_prices, unknown: { input: 1, output: 2, cached_input: 0.1 } } };
    const r = computeRun(runC, p);
    expect(r.price_status).toBe('fallback');
    // (50,000*1 + 500*2)/1e6 = 0.051
    expect(r.token_cost_usd).toBeCloseTo(0.051, 10);
  });

  it('run D: no baseline -> excluded from value, still costs review time', () => {
    const r = computeRun(runD, params);
    expect(r.excluded).toBe(true);
    expect(r.baseline_minutes).toBeNull();
    expect(r.baseline_source).toBeNull();
    expect(r.value_usd).toBe(0);
    expect(r.hours_saved).toBe(0);
    expect(r.cost_usd).toBeCloseTo(2, 10);
    expect(r.day).toBe('2026-02-28');
  });

  it('accepts Date instances and a zero record baseline', () => {
    const r = computeRun({ ...runA, occurred_at: new Date('2026-05-01T00:00:00Z'), human_baseline_minutes: 0 }, params);
    expect(r.day).toBe('2026-05-01');
    expect(r.baseline_source).toBe('record');
    expect(r.value_usd).toBe(0);
  });
});

describe('computeDirect', () => {
  it('labour cost = minutes/60 * rate, outcome defaults to success', () => {
    const d = computeDirect({ occurred_at: '2026-01-11', task_category: 'Invoice matching', duration_minutes: 20 }, params);
    // 20/60*90 = 30
    expect(d.labour_cost_usd).toBeCloseTo(30, 10);
    expect(d.outcome).toBe('success');
    expect(d.rate).toBe(90);
  });
  it('clamps negative durations to zero', () => {
    const d = computeDirect({ occurred_at: '2026-01-11', task_category: 'x', duration_minutes: -5, outcome: 'failed' }, params);
    expect(d.labour_cost_usd).toBe(0);
    expect(d.outcome).toBe('failed');
  });
});
