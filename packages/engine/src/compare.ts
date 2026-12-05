import type { Totals } from './types';

export const COMPARED_METRICS = ['value_usd', 'cost_usd', 'net_usd', 'roi_ratio', 'hours_saved', 'success_rate', 'runs'] as const;
export type ComparedMetric = (typeof COMPARED_METRICS)[number];

export interface ScenarioComparisonEntry {
  id: string;
  name: string;
  totals: Totals;
}

export interface ScenarioComparisonRow extends ScenarioComparisonEntry {
  /** Absolute difference vs the first (base) entry, per metric. null when either side is null. */
  delta: Record<ComparedMetric, number | null>;
}

/** Compares scenario results against the first entry (the base). */
export function compareScenarios(entries: ScenarioComparisonEntry[]): ScenarioComparisonRow[] {
  const base = entries[0];
  return entries.map((e) => {
    const delta = {} as Record<ComparedMetric, number | null>;
    for (const m of COMPARED_METRICS) {
      const a = e.totals[m];
      const b = base?.totals[m];
      delta[m] = a === null || b === null || b === undefined ? null : a - b;
    }
    return { ...e, delta };
  });
}
