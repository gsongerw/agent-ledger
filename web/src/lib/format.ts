const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact1 = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** $1.2M, $84.3K, $612 — negative as −$612. */
export function money(v: number | null | undefined, opts: { precise?: boolean } = {}): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (opts.precise) return `${sign}$${a < 10 ? nf2.format(a) : nf0.format(a)}`;
  if (a >= 10_000) return `${sign}$${compact1.format(a)}`;
  if (a >= 100) return `${sign}$${nf0.format(a)}`;
  if (a >= 1) return `${sign}$${nf2.format(a)}`;
  if (a === 0) return '$0';
  return `${sign}$${a.toFixed(a < 0.01 ? 4 : 3)}`;
}

/** Full-precision currency for tables where totals must add up visually. */
export function moneyFull(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const sign = v < 0 ? '−' : '';
  return `${sign}$${nf0.format(Math.abs(v))}`;
}

export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

export function ratio(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)}×`;
}

export function hours(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const sign = v < 0 ? '−' : '';
  return `${sign}${nf0.format(Math.abs(v))} h`;
}

export function minutes(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${nf1.format(v)} min`;
}

export function count(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return nf0.format(v);
}

export function compactCount(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return Math.abs(v) >= 10_000 ? compact1.format(v) : nf0.format(v);
}

export function num(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(v);
}

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthShort = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

const toDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : new Date(v));

export const fmtDate = (v: string | null | undefined) => (v ? dateFmt.format(toDate(v)) : '—');
export const fmtShortDate = (v: string | null | undefined) => (v ? shortDate.format(toDate(v)) : '—');
export const fmtMonth = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));
export const fmtMonthShort = (month: string) => monthShort.format(new Date(`${month}-01T00:00:00Z`));
export const fmtDateTime = (v: string | null | undefined) => (v ? dateTimeFmt.format(new Date(v)) : '—');
export const fmtTime = (v: string) => timeFmt.format(new Date(v));

export function fmtPeriod(p: { from: string; to: string } | null | undefined): string {
  if (!p) return '—';
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return `${sameYear ? shortDate.format(toDate(p.from)) : dateFmt.format(toDate(p.from))} – ${dateFmt.format(toDate(p.to))}`;
}

export function relativeTime(v: string | null | undefined, now = Date.now()): string {
  if (!v) return 'never';
  const diff = now - new Date(v).getTime();
  const m = Math.round(diff / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return fmtDate(v);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${count(n)} ${n === 1 ? word : pluralWord}`;
}

export const ROLE_LABEL: Record<string, string> = { viewer: 'Viewer', editor: 'Editor', admin: 'Admin' };
export const KIND_LABEL: Record<string, string> = { agent_runs: 'Agent runs', direct_tasks: 'Direct tasks' };
