import { useMemo, useState, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { Table2, BarChart3 } from 'lucide-react';
import { Button } from '../../ui/controls';
import { useThemeVersion } from '../../lib/theme';

// ------------------------------------------------------------ colors
export interface ChartColors {
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  direct: string;
  value: string;
  cost: string;
  negative: string;
  muted: string;
  marginal: string;
  positive: string;
  positiveSubtle: string;
  warning: string;
  warningSubtle: string;
  negativeSubtle: string;
  border: string;
  textMuted: string;
  grid: string;
  axis: string;
  surface: string;
  text: string;
}

/** Reads chart tokens from CSS custom properties so charts follow the active theme. */
export function useChartColors(): ChartColors {
  const v = useThemeVersion();
  return useMemo(() => {
    const s = getComputedStyle(document.documentElement);
    const g = (name: string, fb: string) => s.getPropertyValue(name).trim() || fb;
    return {
      c1: g('--chart-1', '#1f5fd6'),
      c2: g('--chart-2', '#e07b39'),
      c3: g('--chart-3', '#2a9d8f'),
      c4: g('--chart-4', '#8e6bbf'),
      c5: g('--chart-5', '#c2a33a'),
      direct: g('--chart-direct', '#6b7280'),
      value: g('--chart-value', '#1a7f4b'),
      cost: g('--chart-cost', '#e07b39'),
      negative: g('--negative', '#c2332f'),
      muted: g('--chart-muted', '#c9ccd3'),
      marginal: g('--chart-marginal', '#d39b2a'),
      positive: g('--positive', '#1a7f4b'),
      positiveSubtle: g('--positive-subtle', '#e7f5ee'),
      warning: g('--warning', '#a15c00'),
      warningSubtle: g('--warning-subtle', '#fdf3e3'),
      negativeSubtle: g('--negative-subtle', '#fceceb'),
      border: g('--border', '#e4e5e9'),
      textMuted: g('--text-secondary', '#5b5f6b'),
      grid: g('--chart-grid', '#e4e5e9'),
      axis: g('--chart-axis', '#737885'),
      surface: g('--bg', '#ffffff'),
      text: g('--text', '#16171a'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
}

// ------------------------------------------------------------- frame
/**
 * Chart container: title states the question, optional legend top-left, and a
 * "View as table" toggle that swaps the plot for an accessible data table.
 */
export function ChartFrame({
  title,
  description,
  legend,
  table,
  children,
  stale,
  height,
  actions,
}: {
  title: string;
  description?: ReactNode;
  legend?: ReactNode;
  table: ReactNode;
  children: ReactNode;
  stale?: boolean;
  height: number;
  actions?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="section chart" aria-label={title}>
      <div className="section__head">
        <div className="section__titles">
          <h2>{title}</h2>
          {description && <p className="section__desc">{description}</p>}
        </div>
        <div className="section__actions">
          {actions}
          <Button
            variant="ghost"
            size="sm"
            icon={asTable ? <BarChart3 /> : <Table2 />}
            onClick={() => setAsTable((v) => !v)}
            aria-pressed={asTable}
          >
            {asTable ? 'View as chart' : 'View as table'}
          </Button>
        </div>
      </div>
      {asTable ? (
        table
      ) : (
        <>
          {legend}
          <div className="chart__frame" data-stale={stale || undefined} style={{ height }} role="img" aria-label={`${title}. Use "View as table" for the underlying values.`}>
            {children}
          </div>
        </>
      )}
    </section>
  );
}

export function Legend({ items }: { items: { label: string; color: string; kind?: 'line' | 'swatch' | 'dashed' }[] }) {
  return (
    <div className="chart-legend" aria-hidden>
      {items.map((i) => (
        <span className="chart-legend__item" key={i.label}>
          <span
            className={i.kind === 'swatch' || !i.kind ? 'chart-legend__swatch' : 'chart-legend__line'}
            style={{ background: i.kind === 'dashed' ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` : i.color }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ tooltip
export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
  separatorBefore?: boolean;
}

export function TooltipCard({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{title}</div>
      {rows.map((r) => (
        <div key={r.label}>
          {r.separatorBefore && <div className="chart-tooltip__sep" />}
          <div className="chart-tooltip__row">
            <span className="chart-tooltip__key" style={{ background: r.color ?? 'transparent' }} />
            <span className="chart-tooltip__value">{r.value}</span>
            <span className="chart-tooltip__label">{r.label}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

const axisProps = (colors: ChartColors) => ({
  stroke: colors.grid,
  tick: { fill: colors.axis, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: colors.grid },
});

// ---------------------------------------------------- multi-line chart
export interface LineSeries {
  key: string;
  label: string;
  color: string;
}

/**
 * Straight point-to-point lines, 2px, dots only on hover, horizontal gridlines,
 * crosshair tooltip listing every series. End labels when <= 3 series.
 */
export function LinesChart<T extends Record<string, unknown>>({
  data,
  xKey,
  series,
  formatX,
  formatY,
  formatTooltipValue,
  tooltipTitle,
  extraTooltipRows,
  endLabels = true,
  yDomain,
  partialKey,
}: {
  data: T[];
  xKey: keyof T & string;
  series: LineSeries[];
  /** Boolean field marking incomplete periods (e.g. a partly covered month); segments touching them are dashed. */
  partialKey?: keyof T & string;
  formatX: (v: string) => string;
  formatY: (v: number) => string;
  formatTooltipValue?: (v: number) => string;
  tooltipTitle: (row: T) => string;
  extraTooltipRows?: (row: T) => TooltipRow[];
  endLabels?: boolean;
  yDomain?: [number | string, number | string];
}) {
  const colors = useChartColors();
  const lastIndex = data.length - 1;
  const isPartial = (i: number) => !!partialKey && !!data[i]?.[partialKey];
  const anyPartial = !!partialKey && data.some((_, i) => isPartial(i));
  const rows = anyPartial
    ? data.map((r, i) => {
        const extra: Record<string, unknown> = {};
        const dashed = isPartial(i) || isPartial(i - 1) || isPartial(i + 1);
        for (const s of series) {
          extra[`${s.key}__solid`] = isPartial(i) ? null : r[s.key];
          extra[`${s.key}__dash`] = dashed ? r[s.key] : null;
        }
        return { ...r, ...extra };
      })
    : data;
  const lines = series.flatMap((s) =>
    anyPartial
      ? [
          { s, dataKey: `${s.key}__solid`, dash: undefined as string | undefined, label: !isPartial(lastIndex) },
          { s, dataKey: `${s.key}__dash`, dash: '4 4', label: isPartial(lastIndex) },
        ]
      : [{ s, dataKey: s.key, dash: undefined as string | undefined, label: true }],
  );
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 8, right: endLabels ? 96 : 16, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke={colors.grid} />
        <XAxis dataKey={xKey} {...axisProps(colors)} tickFormatter={formatX} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...axisProps(colors)} axisLine={false} tickFormatter={formatY} width={56} domain={yDomain} />
        <RTooltip
          cursor={{ stroke: colors.axis, strokeWidth: 1 }}
          content={(p: TooltipProps<number, string>) => {
            if (!p.active || !p.payload?.length) return null;
            const row = p.payload[0]!.payload as T;
            return (
              <TooltipCard
                title={tooltipTitle(row)}
                rows={[
                  ...series.map((s) => ({ label: s.label, color: s.color, value: (formatTooltipValue ?? formatY)(Number(row[s.key] ?? 0)) })),
                  ...(extraTooltipRows?.(row) ?? []),
                ]}
              />
            );
          }}
        />
        {lines.map(({ s, dataKey, dash, label }) => (
          <Line
            key={dataKey}
            type="linear"
            dataKey={dataKey}
            name={s.label}
            stroke={s.color}
            strokeDasharray={dash}
            connectNulls={false}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            dot={false}
            activeDot={{ r: 4, fill: s.color, stroke: colors.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          >
            {endLabels && label && series.length <= 3 && (
              <LabelList
                dataKey={dataKey}
                content={(props) => {
                  const { x, y, index } = props as { x: number; y: number; index: number };
                  if (index !== lastIndex) return null;
                  return (
                    <text x={x + 8} y={y} dy={4} fill={colors.text} fontSize={12} fontWeight={500}>
                      {s.label}
                    </text>
                  );
                }}
              />
            )}
          </Line>
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ------------------------------------------------------ horizontal bars
interface BarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  value?: number | [number, number];
}

/** Bar with a 4px rounded data end and a square baseline end (handles negatives). */
function HBarShape(props: BarShapeProps) {
  const { x = 0, y = 0, width = 0, height = 0, fill } = props;
  const v = Array.isArray(props.value) ? props.value[1] - props.value[0] : (props.value ?? 0);
  const x0 = Math.min(x, x + width);
  const w = Math.abs(width);
  if (w < 0.5) return null;
  const r = Math.min(4, w, height / 2);
  const neg = v < 0;
  const d = neg
    ? `M${x0 + w},${y} L${x0 + r},${y} Q${x0},${y} ${x0},${y + r} L${x0},${y + height - r} Q${x0},${y + height} ${x0 + r},${y + height} L${x0 + w},${y + height} Z`
    : `M${x0},${y} L${x0 + w - r},${y} Q${x0 + w},${y} ${x0 + w},${y + r} L${x0 + w},${y + height - r} Q${x0 + w},${y + height} ${x0 + w - r},${y + height} L${x0},${y + height} Z`;
  return <path d={d} fill={fill} />;
}

export interface HBarDatum {
  label: string;
  value: number | null;
  /** Text at the bar tip; defaults to format(value). */
  display?: string;
  /** Greyed out (e.g. low sample or no baseline): shown, but not to be read as a firm number. */
  muted?: boolean;
  /** Extra lines for the tooltip. */
  tooltip?: TooltipRow[];
  /** Bar colour override (e.g. by verdict). */
  fill?: string;
  /** A small chip drawn between the label and the bar (e.g. the verdict). */
  chip?: { text: string; fg: string; bg: string; border: string };
}

const CHIP_W = 104;

/** Y-axis tick: the category label, then an optional chip next to the bar. */
function HBarTick(props: { x?: number; y?: number; payload?: { value: number }; rows: HBarDatum[]; color: string }) {
  const { x = 0, y = 0, payload, rows, color } = props;
  const d = payload ? rows[payload.value] : undefined;
  if (!d) return null;
  const chipX = x - CHIP_W - 4;
  return (
    <g>
      <text x={d.chip ? chipX - 8 : x - 4} y={y} dy={4} textAnchor="end" fill={color} fontSize={12}>
        {d.label}
      </text>
      {d.chip && (
        <g>
          <rect x={chipX} y={y - 9} width={CHIP_W} height={18} rx={4} fill={d.chip.bg} stroke={d.chip.border} />
          <text x={chipX + CHIP_W / 2} y={y} dy={4} textAnchor="middle" fill={d.chip.fg} fontSize={11} fontWeight={500}>
            {d.chip.text}
          </text>
        </g>
      )}
    </g>
  );
}

/**
 * Single-series horizontal bars (one colour) with a direct label at each tip.
 * Negative values use the cost colour; muted rows are drawn in a neutral grey.
 */
export function HBarChart({
  data,
  format,
  color,
  tooltipLabel,
  onSelect,
  labelWidth = 190,
}: {
  data: HBarDatum[];
  format: (v: number) => string;
  color?: string;
  tooltipLabel: string;
  /** Click-through (drill-down) for a bar, by index. */
  onSelect?: (index: number) => void;
  labelWidth?: number;
}) {
  const colors = useChartColors();
  const fill = color ?? colors.c1;
  const rows = data.map((d, i) => ({ ...d, v: d.value ?? 0, i }));
  const hasNeg = rows.some((r) => r.v < 0);
  const hasChip = rows.some((r) => r.chip);
  const barColor = (r: (typeof rows)[number]) => r.fill ?? (r.muted ? colors.muted : r.v < 0 ? colors.cost : fill);
  // Leave room left of the zero line for negative bars and their labels.
  const max = Math.max(0, ...rows.map((r) => r.v));
  const min = Math.min(0, ...rows.map((r) => r.v));
  const domain: [number, number] = hasNeg ? [min, max] : [0, max || 1];
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 150, bottom: 0, left: 0 }} barCategoryGap={8}>
        <CartesianGrid horizontal={false} vertical={false} />
        <XAxis type="number" hide domain={domain} allowDataOverflow />
        <YAxis
          type="category"
          dataKey="i"
          width={labelWidth + (hasChip ? CHIP_W + 8 : 0)}
          tickLine={false}
          axisLine={false}
          interval={0}
          tick={<HBarTick rows={rows} color={colors.text} />}
        />
        {hasNeg && <ReferenceLine x={0} stroke={colors.axis} />}
        <RTooltip
          cursor={{ fill: colors.grid, opacity: 0.5 }}
          content={(p: TooltipProps<number, string>) => {
            if (!p.active || !p.payload?.length) return null;
            const row = p.payload[0]!.payload as (typeof rows)[number];
            return <TooltipCard title={row.label} rows={[{ label: tooltipLabel, value: row.value === null ? '—' : format(row.v), color: barColor(row) }, ...(row.tooltip ?? [])]} />;
          }}
        />
        <Bar
          dataKey="v"
          maxBarSize={18}
          shape={<HBarShape />}
          isAnimationActive={false}
          cursor={onSelect ? 'pointer' : undefined}
          onClick={onSelect ? (d: { i?: number }) => d.i !== undefined && onSelect(d.i) : undefined}
        >
          {rows.map((r) => (
            <Cell key={r.i} fill={barColor(r)} />
          ))}
          <LabelList
            dataKey="v"
            content={(props) => {
              const { x = 0, y = 0, width = 0, height = 0, index = 0 } = props as { x: number; y: number; width: number; height: number; index: number };
              const r = rows[index]!;
              // Labels sit right of the bar end, or right of the zero line for negative bars.
              const end = Math.max(x, x + width) + 6;
              return (
                <text
                  x={end}
                  y={y + height / 2}
                  dy={4}
                  textAnchor="start"
                  fill={r.muted ? colors.axis : colors.text}
                  fontSize={12}
                  fontWeight={r.muted ? 400 : 500}
                  className="tnum"
                >
                  {r.display ?? (r.value === null ? '—' : format(r.v))}
                </text>
              );
            }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Two series per category (e.g. agent vs direct) as grouped horizontal bars. */
export function GroupedHBarChart({
  data,
  series,
  format,
}: {
  data: ({ label: string } & Record<string, number | string | null>)[];
  series: { key: string; label: string; color: string }[];
  format: (v: number) => string;
}) {
  const colors = useChartColors();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap={10} barGap={2}>
        <CartesianGrid horizontal={false} vertical={false} />
        <XAxis type="number" hide domain={[0, 'dataMax']} />
        <YAxis type="category" dataKey="label" width={190} tickLine={false} axisLine={false} tick={{ fill: colors.text, fontSize: 12 }} interval={0} />
        <RTooltip
          cursor={{ fill: colors.grid, opacity: 0.5 }}
          content={(p: TooltipProps<number, string>) => {
            if (!p.active || !p.payload?.length) return null;
            const row = p.payload[0]!.payload as Record<string, unknown>;
            return (
              <TooltipCard
                title={String(row.label)}
                rows={series.map((s) => ({ label: s.label, color: s.color, value: row[s.key] === null ? '—' : format(Number(row[s.key])) }))}
              />
            );
          }}
        />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} maxBarSize={12} shape={<HBarShape />} isAnimationActive={false}>
            <LabelList
              dataKey={s.key}
              content={(props) => {
                const { x = 0, y = 0, width = 0, height = 0, value } = props as { x: number; y: number; width: number; height: number; value: number | null };
                if (value === null || value === undefined) return null;
                return (
                  <text x={x + width + 6} y={y + height / 2} dy={4} fill={colors.text} fontSize={11} className="tnum">
                    {format(Number(value))}
                  </text>
                );
              }}
            />
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

// ----------------------------------------------------------- trend chart
export interface TrendPoint {
  key: string;
  /** Axis tick label. */
  tick: string;
  /** Tooltip heading. */
  title: string;
  in_period: boolean;
  partial: boolean;
  values: Record<string, number>;
  /** Run-rate projection for a partial bucket. */
  projected: Record<string, number> | null;
}

/**
 * Value / cost / net over calendar buckets. Buckets before the selected period are
 * context (faded lines, unshaded); the period is shaded. A partial last bucket is
 * drawn as a dashed segment to a hollow "projected" point at the run rate so far,
 * so an incomplete week never reads as a collapse.
 */
export function TrendChart({
  points,
  series,
  format,
  formatTooltipValue,
}: {
  points: TrendPoint[];
  series: LineSeries[];
  format: (v: number) => string;
  formatTooltipValue: (v: number) => string;
}) {
  const colors = useChartColors();
  const firstIn = points.findIndex((p) => p.in_period);
  const lastFull = (() => {
    for (let i = points.length - 1; i >= 0; i--) if (!points[i]!.partial) return i;
    return -1;
  })();
  const partialIdx = points.findIndex((p) => p.partial && p.projected);
  const rows = points.map((p, i) => {
    const r: Record<string, unknown> = { key: p.key, tick: p.tick };
    for (const s of series) {
      const v = p.values[s.key] ?? 0;
      r[`${s.key}__ctx`] = !p.in_period || i === firstIn ? (p.partial ? null : v) : null;
      r[`${s.key}__main`] = p.in_period && !p.partial ? v : null;
      r[`${s.key}__proj`] = i === partialIdx ? (p.projected?.[s.key] ?? null) : partialIdx >= 0 && i === lastFull ? v : null;
    }
    return r;
  });
  const lastIdx = points.length - 1;
  const labelIdx = partialIdx >= 0 ? partialIdx : lastIdx;
  const anyNeg = points.some((p) => Object.values(p.values).some((v) => v < 0) || Object.values(p.projected ?? {}).some((v) => v < 0));
  const endLabel = (s: LineSeries, key: string) => (
    <LabelList
      dataKey={key}
      content={(props) => {
        const { x, y, index } = props as { x: number; y: number; index: number };
        if (index !== labelIdx || x === undefined || y === undefined) return null;
        return (
          <text x={x + 10} y={y} dy={4} fill={colors.text} fontSize={12} fontWeight={500}>
            {s.label}
          </text>
        );
      }}
    />
  );
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 12, right: 72, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke={colors.grid} />
        {firstIn >= 0 && (
          <ReferenceArea x1={points[firstIn]!.key} x2={points[lastIdx]!.key} fill={colors.grid} fillOpacity={0.35} stroke="none" ifOverflow="extendDomain" />
        )}
        <XAxis dataKey="key" {...axisProps(colors)} tickFormatter={(k: string) => points.find((p) => p.key === k)?.tick ?? k} interval="preserveStartEnd" minTickGap={20} />
        <YAxis {...axisProps(colors)} axisLine={false} tickFormatter={format} width={56} />
        {anyNeg && <ReferenceLine y={0} stroke={colors.axis} />}
        <RTooltip
          cursor={{ stroke: colors.axis, strokeWidth: 1 }}
          content={(p: TooltipProps<number, string>) => {
            if (!p.active || !p.payload?.length) return null;
            const key = (p.payload[0]!.payload as { key: string }).key;
            const pt = points.find((x) => x.key === key);
            if (!pt) return null;
            const rowsOut: TooltipRow[] = series.map((s) => ({ label: s.label, color: s.color, value: formatTooltipValue(pt.values[s.key] ?? 0) }));
            if (pt.projected) {
              series.forEach((s, i) =>
                rowsOut.push({ label: `${s.label}, projected`, value: formatTooltipValue(pt.projected![s.key] ?? 0), separatorBefore: i === 0 }),
              );
            }
            return <TooltipCard title={pt.title} rows={rowsOut} />;
          }}
        />
        {series.map((s) => (
          <Line
            key={`${s.key}__ctx`}
            type="linear"
            dataKey={`${s.key}__ctx`}
            stroke={s.color}
            strokeOpacity={0.4}
            strokeWidth={2}
            dot={false}
            activeDot={false}
            connectNulls={false}
            isAnimationActive={false}
            legendType="none"
          />
        ))}
        {series.map((s) => (
          <Line
            key={`${s.key}__main`}
            type="linear"
            dataKey={`${s.key}__main`}
            name={s.label}
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            dot={false}
            activeDot={{ r: 4, fill: s.color, stroke: colors.surface, strokeWidth: 2 }}
            connectNulls={false}
            isAnimationActive={false}
          >
            {partialIdx < 0 && endLabel(s, `${s.key}__main`)}
          </Line>
        ))}
        {partialIdx >= 0 &&
          series.map((s) => (
            <Line
              key={`${s.key}__proj`}
              type="linear"
              dataKey={`${s.key}__proj`}
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray="4 4"
              connectNulls
              isAnimationActive={false}
              activeDot={false}
              dot={(props: { cx?: number; cy?: number; index?: number }) =>
                props.index === partialIdx && props.cx !== undefined && props.cy !== undefined ? (
                  <circle key={`${s.key}-proj-dot`} cx={props.cx} cy={props.cy} r={4} fill={colors.surface} stroke={s.color} strokeWidth={2} />
                ) : (
                  <g key={`${s.key}-${props.index}`} />
                )
              }
            >
              {endLabel(s, `${s.key}__proj`)}
            </Line>
          ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
