import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { resolvePeriod, type PeriodPreset } from './period';

const PRESET_VALUES: PeriodPreset[] = ['30d', '90d', 'qtd', 'ytd', 'custom'];

/** Period selection persisted in the URL (?period=90d or ?period=custom&from=&to=). */
export function usePeriodState() {
  const [sp, setSp] = useSearchParams();
  const raw = sp.get('period') as PeriodPreset | null;
  const preset: PeriodPreset = raw && PRESET_VALUES.includes(raw) ? raw : '90d';
  const from = sp.get('from');
  const to = sp.get('to');
  const period = useMemo(() => resolvePeriod(preset, { from, to }), [preset, from, to]);
  const setPreset = useCallback(
    (p: PeriodPreset, custom?: { from: string; to: string }) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (p === '90d') next.delete('period');
          else next.set('period', p);
          if (p === 'custom' && custom) {
            next.set('from', custom.from);
            next.set('to', custom.to);
          } else if (p !== 'custom') {
            next.delete('from');
            next.delete('to');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );
  return { preset, period, setPreset };
}

/** Generic single search param state. */
export function useParamState(key: string, fallback: string) {
  const [sp, setSp] = useSearchParams();
  const value = sp.get(key) ?? fallback;
  const set = useCallback(
    (v: string | null) =>
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (v === null || v === fallback) next.delete(key);
          else next.set(key, v);
          return next;
        },
        { replace: true },
      ),
    [key, fallback, setSp],
  );
  return [value, set] as const;
}
