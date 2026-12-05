import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Check, CheckCircle2, Info, Lock, RotateCw } from 'lucide-react';
import type { Change } from '@agent-ledger/engine';
import { Button } from './controls';
import { CalcPopover, InfoTip } from './overlay';

// ------------------------------------------------------------------- Badge
export type BadgeTone = 'neutral' | 'positive' | 'warning' | 'negative' | 'accent' | 'outline';
export function Badge({ tone = 'neutral', children, dot, title }: { tone?: BadgeTone; children: ReactNode; dot?: boolean; title?: string }) {
  return (
    <span className={`badge ${tone !== 'neutral' ? `badge--${tone}` : ''}`} title={title}>
      {dot && <span className="badge__dot" aria-hidden />}
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, BadgeTone> = {
  approved: 'positive',
  draft: 'warning',
  superseded: 'neutral',
  awaiting: 'accent',
};
const STATUS_LABEL: Record<string, string> = {
  approved: 'Approved',
  draft: 'Draft',
  superseded: 'Superseded',
  awaiting: 'Awaiting approval',
};
export function StatusChip({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? status}</Badge>;
}

/** "Approved v3 · Base", "Draft v4", "No approved model" */
export function ModelChip({ version, scenario }: { version: { version: number; status: string } | null; scenario?: string | null }) {
  if (!version) return <Badge tone="outline">No approved model</Badge>;
  return (
    <Badge tone={STATUS_TONE[version.status] ?? 'neutral'}>
      {STATUS_LABEL[version.status]} v{version.version}
      {scenario !== undefined && ` · ${scenario ?? 'Base'}`}
    </Badge>
  );
}

// ------------------------------------------------------------------ Banner
export function Banner({
  tone = 'info',
  title,
  children,
  actions,
}: {
  tone?: 'info' | 'warning' | 'error' | 'positive';
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const Icon = tone === 'error' ? AlertCircle : tone === 'warning' ? AlertTriangle : tone === 'positive' ? CheckCircle2 : Info;
  return (
    <div className={`banner banner--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon aria-hidden />
      <div className="banner__body">
        {title && <div className="banner__title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {actions && <div className="banner__actions">{actions}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Skeleton
export function Skeleton({ width, height = 14, style }: { width?: number | string; height?: number | string; style?: CSSProperties }) {
  return <span className="skeleton" style={{ width: width ?? '100%', height, ...style }} aria-hidden />;
}

export function TableSkeleton({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="table-wrap" aria-busy="true" aria-label="Loading">
      <table className="table">
        <thead>
          <tr>
            {Array.from({ length: cols }).map((_, i) => (
              <th key={i}>
                <Skeleton width={i === 0 ? 120 : 60} height={10} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r}>
              {Array.from({ length: cols }).map((_, c) => (
                <td key={c} className={c > 0 ? 'num' : undefined}>
                  <Skeleton width={c === 0 ? 160 : 56} style={c > 0 ? { marginLeft: 'auto' } : undefined} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------ Empty state
export function EmptyState({ icon, title, children, actions, center }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; center?: boolean }) {
  return (
    <div className={`empty ${center ? 'empty--center' : ''}`}>
      {icon}
      <div className="empty__title">{title}</div>
      {children && <div className="empty__body">{children}</div>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = 'Could not load this data' }: { error: unknown; onRetry?: () => void; title?: string }) {
  const message = (error as { message?: string })?.message ?? 'Something went wrong.';
  return (
    <Banner
      tone="error"
      title={title}
      actions={
        onRetry && (
          <Button size="sm" variant="secondary" icon={<RotateCw />} onClick={onRetry}>
            Retry
          </Button>
        )
      }
    >
      {message}
    </Banner>
  );
}

export function NoPermission({ title, children }: { title: string; children: ReactNode }) {
  return (
    <EmptyState icon={<Lock className="empty__icon" aria-hidden />} title={title}>
      {children}
    </EmptyState>
  );
}

// -------------------------------------------------------------------- Delta
/** Change chip with arrow; `goodWhen` decides colour. */
export function Delta({ value, goodWhen = 'up', format }: { value: number | null; goodWhen?: 'up' | 'down'; format?: (v: number) => string }) {
  if (value === null || !Number.isFinite(value)) return <span className="delta">—</span>;
  const flat = Math.abs(value) < 0.0005;
  const good = flat ? null : value > 0 === (goodWhen === 'up');
  const Icon = value > 0 ? ArrowUp : ArrowDown;
  const text = format ? format(Math.abs(value)) : `${(Math.abs(value) * 100).toFixed(1)}%`;
  return (
    <span className={`delta ${good === null ? '' : good ? 'delta--good' : 'delta--bad'}`}>
      {!flat && <Icon aria-hidden />}
      <span className="sr-only">{value > 0 ? 'up' : value < 0 ? 'down' : 'unchanged'}</span>
      {text}
    </span>
  );
}

// --------------------------------------------------------------------- KPI
export interface KpiItem {
  label: string;
  value: string;
  delta: number | null;
  goodWhen?: 'up' | 'down';
  deltaFormat?: (v: number) => string;
  help: string;
  formula?: string;
  caption: string;
  /** Worked calculation with the real numbers, shown in a "How is this calculated?" popover. */
  calc?: ReactNode;
}

export function KpiStrip({ items, loading }: { items: KpiItem[]; loading?: boolean }) {
  return (
    <section className="kpis" aria-label="Key metrics">
      {items.map((k) => (
        <div className="kpi" key={k.label}>
          <div className="kpi__label">
            <InfoTip label={k.label} text={k.help} formula={k.formula} />
            {k.calc && !loading && <CalcPopover title={k.label}>{k.calc}</CalcPopover>}
          </div>
          <div className="kpi__value">{loading ? <Skeleton width={110} height={28} /> : k.value}</div>
          <div className="kpi__meta">
            {loading ? (
              <Skeleton width={120} height={12} />
            ) : (
              <>
                <Delta value={k.delta} goodWhen={k.goodWhen} format={k.deltaFormat} />
                <span>{k.caption}</span>
              </>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

// ------------------------------------------------------------------- Table
export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortValue?: (row: T) => number | string | null;
  numeric?: boolean;
  footer?: ReactNode;
  sticky?: boolean;
  width?: number | string;
  className?: string;
}

/** Sortable table with sticky header, right-aligned numerics, optional totals row and sticky first column. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  initialSort,
  caption,
  footer,
  maxHeight,
  rowClassName,
  rowLabel,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  caption: string;
  footer?: boolean;
  maxHeight?: number | string;
  rowClassName?: (r: T) => string | undefined;
  rowLabel?: (r: T) => string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return (va < vb ? -1 : 1) * dir;
    });
  }, [rows, sort, columns]);

  const fade = useScrollFade<HTMLDivElement>();
  return (
    <div className="scroll-fade" data-overflow-right={fade.overflowRight}>
      <div className="table-wrap" style={{ maxHeight }} ref={fade.ref} onScroll={fade.update}>
        <table className="table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    className={[c.numeric && 'num', c.sticky && 'sticky-col', c.className].filter(Boolean).join(' ')}
                    style={{ width: c.width }}
                    aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.sortValue ? 'none' : undefined}
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        className="sort-btn"
                        data-active={active}
                        onClick={() => setSort(active && sort!.dir === 'desc' ? { key: c.key, dir: 'asc' } : { key: c.key, dir: 'desc' })}
                      >
                        {c.header}
                        {active ? sort!.dir === 'asc' ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : <ArrowUpDown aria-hidden />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr
                key={rowKey(r)}
                className={[onRowClick && 'is-clickable', rowClassName?.(r)].filter(Boolean).join(' ') || undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                aria-label={onRowClick && rowLabel ? rowLabel(r) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter') onRowClick(r);
                      }
                    : undefined
                }
              >
                {columns.map((c) => (
                  <td key={c.key} className={[c.numeric && 'num', c.sticky && 'sticky-col', c.className].filter(Boolean).join(' ')}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && (
            <tfoot>
              <tr>
                {columns.map((c) => (
                  <td key={c.key} className={[c.numeric && 'num', c.sticky && 'sticky-col'].filter(Boolean).join(' ')}>
                    {c.footer}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

/** Tracks whether a horizontally scrollable element has content hidden to the right. */
export function useScrollFade<E extends HTMLElement>() {
  const ref = useRef<E | null>(null);
  const [overflowRight, setOverflowRight] = useState(false);
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setOverflowRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [update]);
  return { ref, overflowRight, update };
}

// ----------------------------------------------------------------- Stepper
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper" aria-label="Upload steps">
      {steps.map((s, i) => (
        <li key={s} className="stepper__item" data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          <span className="stepper__num">{i < current ? <Check aria-hidden /> : i + 1}</span>
          <span className="stepper__label">{s}</span>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- DiffView
export function formatValue(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : String(Math.round(v * 10000) / 10000);
  if (typeof v === 'string') return v === '' ? '""' : v;
  return JSON.stringify(v);
}

/** Before/after table with changed values highlighted. */
export function DiffView({
  changes,
  beforeLabel = 'Before',
  afterLabel = 'After',
  pathLabel = (p: string) => p,
}: {
  changes: Change[];
  beforeLabel?: string;
  afterLabel?: string;
  pathLabel?: (p: string) => ReactNode;
}) {
  if (changes.length === 0) return <p className="muted">No differences.</p>;
  return (
    <div className="table-wrap">
      <table className="table table--compact">
        <caption className="sr-only">Changes</caption>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col" className="num">
              {beforeLabel}
            </th>
            <th scope="col" className="num">
              {afterLabel}
            </th>
          </tr>
        </thead>
        <tbody>
          {changes.map((c) => (
            <tr key={c.path}>
              <td className="wrap">
                <span className="diff-path">{pathLabel(c.path)}</span>
              </td>
              <td className="num wrap">
                {c.kind === 'added' ? <span className="subtle">—</span> : <span className={c.kind === 'removed' ? 'diff-removed' : 'diff-before'}>{formatValue(c.before)}</span>}
              </td>
              <td className="num wrap">
                {c.kind === 'removed' ? <span className="subtle">removed</span> : <span className={c.kind === 'added' ? 'diff-added' : 'diff-after'}>{formatValue(c.after)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
