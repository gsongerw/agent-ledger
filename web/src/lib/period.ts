import { addDays, previousPeriod, daysInPeriod, type Period } from '@agent-ledger/engine';

export type PeriodPreset = '30d' | '90d' | 'qtd' | 'ytd' | 'custom';

export const PRESETS: { value: PeriodPreset; label: string; short: string }[] = [
  { value: '30d', label: 'Last 30 days', short: '30D' },
  { value: '90d', label: 'Last 90 days', short: '90D' },
  { value: 'qtd', label: 'Quarter to date', short: 'QTD' },
  { value: 'ytd', label: 'Year to date', short: 'YTD' },
  { value: 'custom', label: 'Custom', short: 'Custom' },
];

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resolvePeriod(preset: PeriodPreset, custom?: { from?: string | null; to?: string | null }): Period {
  const to = todayUtc();
  switch (preset) {
    case '30d':
      return { from: addDays(to, -29), to };
    case 'qtd': {
      const m = Number(to.slice(5, 7));
      const qStart = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: `${to.slice(0, 4)}-${String(qStart).padStart(2, '0')}-01`, to };
    }
    case 'ytd':
      return { from: `${to.slice(0, 4)}-01-01`, to };
    case 'custom': {
      const from = custom?.from && /^\d{4}-\d{2}-\d{2}$/.test(custom.from) ? custom.from : addDays(to, -89);
      const end = custom?.to && /^\d{4}-\d{2}-\d{2}$/.test(custom.to) ? custom.to : to;
      return from <= end ? { from, to: end } : { from: end, to: from };
    }
    default:
      return { from: addDays(to, -89), to };
  }
}

/** "vs prev 90 days" */
export function comparisonLabel(p: Period): string {
  const prev = previousPeriod(p);
  return `vs prev ${daysInPeriod(prev)} days`;
}

export function presetLabel(preset: PeriodPreset): string {
  return PRESETS.find((p) => p.value === preset)?.label ?? 'Last 90 days';
}
