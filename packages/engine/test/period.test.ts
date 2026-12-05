import { describe, expect, it } from 'vitest';
import { addDays, daysInMonth, daysInPeriod, isInPeriod, monthsInPeriod, previousPeriod, toDay, toMonth } from '../src';

describe('period helpers', () => {
  it('toDay normalises timestamps to UTC days', () => {
    expect(toDay('2026-03-05')).toBe('2026-03-05');
    expect(toDay('2026-03-05T23:30:00-02:00')).toBe('2026-03-06');
    expect(toDay(new Date(Date.UTC(2026, 0, 1)))).toBe('2026-01-01');
    expect(() => toDay('not a date')).toThrow(RangeError);
    expect(toMonth('2026-03-05')).toBe('2026-03');
  });

  it('counts days and months', () => {
    expect(daysInPeriod({ from: '2026-01-01', to: '2026-01-31' })).toBe(31);
    expect(daysInMonth('2024-02')).toBe(29);
    expect(daysInMonth('2026-02')).toBe(28);
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isInPeriod('2026-01-31', { from: '2026-01-01', to: '2026-01-31' })).toBe(true);
    expect(isInPeriod('2026-02-01', { from: '2026-01-01', to: '2026-01-31' })).toBe(false);
  });

  it('previousPeriod has the same length and ends the day before', () => {
    expect(previousPeriod({ from: '2026-03-01', to: '2026-03-31' })).toEqual({ from: '2026-01-29', to: '2026-02-28' });
  });

  it('monthsInPeriod returns covered fractions', () => {
    expect(monthsInPeriod({ from: '2026-01-16', to: '2026-03-14' })).toEqual([
      { month: '2026-01', fraction: 16 / 31 },
      { month: '2026-02', fraction: 1 },
      { month: '2026-03', fraction: 14 / 31 },
    ]);
    expect(monthsInPeriod({ from: '2026-02-01', to: '2026-01-01' })).toEqual([]);
  });
});
