import type { Period } from './types';

const DAY_MS = 86_400_000;

/** UTC calendar day `YYYY-MM-DD` of a timestamp. */
export function toDay(value: string | Date): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return d.toISOString().slice(0, 10);
}

export function toMonth(day: string): string {
  return day.slice(0, 7);
}

function parseDay(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
}

function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return formatDay(parseDay(day) + n * DAY_MS);
}

/** Number of days in a period, inclusive of both ends. */
export function daysInPeriod(p: Period): number {
  return Math.round((parseDay(p.to) - parseDay(p.from)) / DAY_MS) + 1;
}

export function daysInMonth(month: string): number {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isInPeriod(day: string, p: Period): boolean {
  return day >= p.from && day <= p.to;
}

/** The period of equal length that ends the day before `p` starts. */
export function previousPeriod(p: Period): Period {
  const len = daysInPeriod(p);
  const to = addDays(p.from, -1);
  return { from: addDays(to, -(len - 1)), to };
}

/**
 * Calendar months touched by a period, with the fraction of each month covered.
 * Platform cost is allocated per month as `platform_cost_monthly * fraction`.
 */
export function monthsInPeriod(p: Period): { month: string; fraction: number }[] {
  if (p.to < p.from) return [];
  const out: { month: string; fraction: number }[] = [];
  let cursor = p.from;
  while (cursor <= p.to) {
    const month = toMonth(cursor);
    const dim = daysInMonth(month);
    const monthEnd = `${month}-${String(dim).padStart(2, '0')}`;
    const end = monthEnd < p.to ? monthEnd : p.to;
    const covered = daysInPeriod({ from: cursor, to: end });
    out.push({ month, fraction: covered / dim });
    cursor = addDays(end, 1);
  }
  return out;
}
