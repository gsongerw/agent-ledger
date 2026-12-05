import { Link } from 'react-router-dom';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { relativeChange, type ComparisonRow, type DataWarning, type GroupTotals, type Period, type Totals, type Trend, type TrendBucket } from '@agent-ledger/engine';
import { count, fmtMonth, fmtMonthShort, hours, minutes, money, moneyFull, num, pct, plural, ratio } from '../lib/format';
import { comparisonLabel, type PeriodPreset } from '../lib/period';
import { Badge, DataTable, type Column, type KpiItem } from '../ui/display';
import { CalcPopover, CalcRow, InfoTip } from '../ui/overlay';
import { ChartFrame, Legend, TrendChart, useChartColors, type TrendPoint } from './charts/Charts';

export interface KpiContext {
  preset?: PeriodPreset;
  /** "Approved v3 · Base scenario" */
  source?: string;
  orgDefaultsVersion?: number | null;
  /** Records grid pre-filtered to the period, when one agent dataset backs the analysis. */
  recordsHref?: string | null;
  /** Records grid filtered to runs with issues. */
  issuesHref?: string | null;
}

function CalcFooter({ t, ctx }: { t: Totals; ctx: KpiContext }) {
  return (
    <>
      <p>
        {ctx.source ? `${ctx.source}` : 'Approved model'}
        {ctx.orgDefaultsVersion != null ? ` · org defaults v${ctx.orgDefaultsVersion}` : ''}
        {t.excluded_count > 0 ? ` · ${plural(t.excluded_count, 'run')} excluded from value (no human baseline)` : ' · no runs excluded'}
      </p>
      {ctx.recordsHref && (
        <Link className="calc-pop__link" to={ctx.recordsHref}>
          View {plural(t.runs, 'record')}
        </Link>
      )}
      {ctx.issuesHref && t.excluded_count > 0 && (
        <>
          {' · '}
          <Link className="calc-pop__link" to={ctx.issuesHref}>
            View excluded runs
          </Link>
        </>
      )}
    </>
  );
}

export function buildKpis(t: Totals | null | undefined, prev: Totals | null | undefined, period: Period, ctx: KpiContext = {}): KpiItem[] {
  const caption = comparisonLabel(period, ctx.preset);
  const d = (a: number | null | undefined, b: number | null | undefined) => (t && prev ? relativeChange(a, b) : null);
  const footer = t ? <CalcFooter t={t} ctx={ctx} /> : null;
  return [
    {
      label: 'Net value',
      value: money(t?.net_usd),
      delta: d(t?.net_usd, prev?.net_usd),
      help: 'Value of human time saved minus every agent cost, including the platform cost allocated to the period.',
      formula: 'net = value − (tokens + review + rework + platform)',
      caption,
      calc: t && (
        <>
          <CalcRow label="Value of human time saved" value={moneyFull(t.value_usd)} />
          <CalcRow label="− Token cost" value={moneyFull(t.token_cost_usd)} sub />
          <CalcRow label="− Review time" value={moneyFull(t.review_cost_usd)} sub />
          <CalcRow label="− Rework time" value={moneyFull(t.rework_cost_usd)} sub />
          <CalcRow label={`− Platform (${num(t.months_in_period, 2)} months)`} value={moneyFull(t.platform_cost_usd)} sub />
          <CalcRow label="Net value" value={moneyFull(t.net_usd)} total />
          {footer}
        </>
      ),
    },
    {
      label: 'ROI ratio',
      value: ratio(t?.roi_ratio),
      delta: d(t?.roi_ratio, prev?.roi_ratio),
      help: 'Dollars of value created for each dollar spent on agents.',
      formula: 'roi = value / cost',
      caption,
      calc: t && (
        <>
          <CalcRow label="Value" value={moneyFull(t.value_usd)} />
          <CalcRow label="÷ Total cost" value={moneyFull(t.cost_usd)} />
          <CalcRow label="ROI ratio" value={ratio(t.roi_ratio)} total />
          {footer}
        </>
      ),
    },
    {
      label: 'Hours saved',
      value: hours(t?.hours_saved),
      delta: d(t?.hours_saved, prev?.hours_saved),
      help: 'Human hours the agents replaced, net of review and rework time.',
      formula: 'Σ credit × baseline/60 − (review + rework)/60',
      caption,
      calc: t && (
        <>
          <CalcRow label="Runs valued (with a baseline)" value={count(t.runs - t.excluded_count)} />
          <CalcRow label="Successful · partial" value={`${count(t.successes)} · ${count(t.partials)}`} sub />
          <CalcRow label="Net hours saved" value={hours(t.hours_saved)} total />
          <p>Each valued run credits its human baseline (full for success, partial credit for partial), minus the review and rework minutes it needed.</p>
          {footer}
        </>
      ),
    },
    {
      label: 'Agent runs',
      value: count(t?.runs),
      delta: d(t?.runs, prev?.runs),
      help: 'Agent runs recorded in the period (scaled by the adoption multiplier in projection scenarios).',
      caption,
      calc: t && (
        <>
          <CalcRow label="Successful" value={count(t.successes)} />
          <CalcRow label="Partial" value={count(t.partials)} />
          <CalcRow label="Failed" value={count(t.failures)} />
          <CalcRow label="Agent runs" value={count(t.runs)} total />
          {footer}
        </>
      ),
    },
    {
      label: 'Success rate',
      value: pct(t?.success_rate),
      delta: t && prev && t.success_rate !== null && prev.success_rate !== null ? t.success_rate - prev.success_rate : null,
      deltaFormat: (v) => `${(v * 100).toFixed(1)} pts`,
      help: 'Share of runs with a successful outcome. Partial outcomes earn partial credit in value but are not counted here.',
      formula: 'successes / runs',
      caption,
      calc: t && (
        <>
          <CalcRow label="Successful runs" value={count(t.successes)} />
          <CalcRow label="÷ All runs" value={count(t.runs)} />
          <CalcRow label="Success rate" value={pct(t.success_rate)} total />
          {footer}
        </>
      ),
    },
  ];
}

// --------------------------------------------------------------- trend
const weekFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekFmtLong = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

function bucketTitle(b: TrendBucket, g: Trend['granularity']): string {
  const base = g === 'week' ? `Week of ${weekFmtLong.format(d(b.start))}` : fmtMonth(b.start.slice(0, 7));
  const notes = [!b.in_period && 'before the period', b.partial && `partial: ${b.covered_days} of ${b.days} days so far`].filter(Boolean);
  return notes.length ? `${base} (${notes.join(', ')})` : base;
}

export function TrendSection({ trend, stale, periodLabel }: { trend: Trend; stale?: boolean; periodLabel: string }) {
  const colors = useChartColors();
  const g = trend.granularity;
  const unit = g === 'week' ? 'week' : 'month';
  const points: TrendPoint[] = trend.buckets.map((b) => ({
    key: b.start,
    tick: g === 'week' ? weekFmt.format(d(b.start)) : fmtMonthShort(b.start.slice(0, 7)),
    title: bucketTitle(b, g),
    in_period: b.in_period,
    partial: b.partial,
    values: { value: b.value_usd, cost: b.cost_usd, net: b.net_usd },
    projected: b.projected ? { value: b.projected.value_usd, cost: b.projected.cost_usd, net: b.projected.net_usd } : null,
  }));
  const anyContext = trend.buckets.some((b) => !b.in_period);
  const anyPartial = trend.buckets.some((b) => b.partial && b.projected);
  const series = [
    { key: 'value', label: 'Value', color: colors.value },
    { key: 'cost', label: 'Cost', color: colors.cost },
    { key: 'net', label: 'Net', color: colors.c1 },
  ];
  return (
    <ChartFrame
      title="Is the value created outpacing what agents cost?"
      description={
        <>
          {g === 'week' ? 'Weekly' : 'Monthly'} value of human time saved, total agent cost (tokens, review, rework and platform) and the net of the two. The shaded band is{' '}
          {periodLabel.toLowerCase()}
          {anyContext ? `; earlier ${unit}s are shown faded for context` : ''}.
          {anyPartial ? ` The current ${unit} is incomplete, so its hollow point is projected at the run rate so far.` : ''}
        </>
      }
      height={280}
      stale={stale}
      legend={
        <Legend
          items={[
            ...series.map((s) => ({ label: s.label, color: s.color, kind: 'line' as const })),
            ...(anyPartial ? [{ label: `Projected (partial ${unit})`, color: colors.axis, kind: 'dashed' as const }] : []),
          ]}
        />
      }
      table={
        <DataTable
          caption={`${g === 'week' ? 'Weekly' : 'Monthly'} value, cost and net`}
          rows={trend.buckets}
          rowKey={(b) => b.start}
          columns={[
            { key: 'b', header: g === 'week' ? 'Week of' : 'Month', cell: (b) => bucketTitle(b, g) },
            { key: 'runs', header: 'Runs', numeric: true, cell: (b) => count(b.runs) },
            { key: 'value', header: 'Value', numeric: true, cell: (b) => moneyFull(b.value_usd) },
            { key: 'cost', header: 'Cost', numeric: true, cell: (b) => moneyFull(b.cost_usd) },
            { key: 'net', header: 'Net', numeric: true, cell: (b) => <span className={b.net_usd < 0 ? 'neg' : undefined}>{moneyFull(b.net_usd)}</span> },
            { key: 'proj', header: 'Projected net', numeric: true, cell: (b) => (b.projected ? moneyFull(b.projected.net_usd) : <span className="subtle">—</span>) },
          ]}
        />
      }
    >
      <TrendChart points={points} series={series} format={(v) => money(v)} formatTooltipValue={(v) => moneyFull(v)} />
    </ChartFrame>
  );
}

// --------------------------------------------------------- breakdowns
function GroupCalc({ r, href, keyHeader }: { r: GroupTotals; href: string | null; keyHeader: string }) {
  return (
    <CalcPopover title={`Net for ${r.key}`} triggerLabel={<span className={r.net_usd < 0 ? 'neg' : undefined}>{moneyFull(r.net_usd)}</span>}>
      <CalcRow label="Value of human time saved" value={moneyFull(r.value_usd)} />
      <CalcRow label="− Token cost" value={moneyFull(r.token_cost_usd)} sub />
      <CalcRow label="− Review time" value={moneyFull(r.review_cost_usd)} sub />
      <CalcRow label="− Rework time" value={moneyFull(r.rework_cost_usd)} sub />
      <CalcRow label="Net before platform" value={moneyFull(r.net_usd)} total />
      <p>
        {keyHeader} rows exclude platform cost, which is allocated only to the total. {count(r.runs)} runs
        {r.excluded_count > 0 ? `, ${plural(r.excluded_count, 'run')} excluded from value (no human baseline)` : ', none excluded'}.
      </p>
      {href && (
        <Link className="calc-pop__link" to={href}>
          View {plural(r.runs, 'record')}
        </Link>
      )}
    </CalcPopover>
  );
}

function breakdownColumns(keyHeader: string, total: Totals | undefined, drill: ((r: GroupTotals) => string | null) | undefined): Column<GroupTotals>[] {
  return [
    {
      key: 'key',
      header: keyHeader,
      sticky: true,
      cell: (r) => {
        const href = drill?.(r);
        return href ? (
          <Link className="cell-main drill-link" to={href} title={`View the ${plural(r.runs, 'record')} for ${r.key}`}>
            {r.key}
          </Link>
        ) : (
          <span className="cell-main">{r.key}</span>
        );
      },
      sortValue: (r) => r.key,
      footer: 'Total',
    },
    { key: 'runs', header: 'Runs', numeric: true, cell: (r) => count(r.runs), sortValue: (r) => r.runs, footer: total && count(total.runs) },
    { key: 'success', header: 'Success', numeric: true, cell: (r) => pct(r.success_rate), sortValue: (r) => r.success_rate, footer: total && pct(total.success_rate) },
    { key: 'value', header: 'Value', numeric: true, cell: (r) => moneyFull(r.value_usd), sortValue: (r) => r.value_usd, footer: total && moneyFull(total.value_usd) },
    {
      key: 'cost',
      header: 'Variable cost',
      numeric: true,
      cell: (r) => moneyFull(r.cost_usd),
      sortValue: (r) => r.cost_usd,
      footer: total && moneyFull(total.cost_usd - total.platform_cost_usd),
    },
    {
      key: 'net',
      header: 'Net before platform',
      numeric: true,
      cell: (r) => <GroupCalc r={r} href={drill?.(r) ?? null} keyHeader={keyHeader} />,
      sortValue: (r) => r.net_usd,
      footer: total && moneyFull(total.net_usd + total.platform_cost_usd),
    },
    { key: 'roi', header: 'ROI', numeric: true, cell: (r) => ratio(r.roi_ratio), sortValue: (r) => r.roi_ratio },
    { key: 'hours', header: 'Hours saved', numeric: true, cell: (r) => hours(r.hours_saved), sortValue: (r) => r.hours_saved, footer: total && hours(total.hours_saved) },
    {
      key: 'cps',
      header: 'Cost / success',
      numeric: true,
      cell: (r) => money(r.cost_per_successful_task, { precise: true }),
      sortValue: (r) => r.cost_per_successful_task,
      footer: total && money(total.cost_per_successful_task, { precise: true }),
    },
  ];
}

export function BreakdownTable({
  title,
  description,
  rows,
  keyHeader,
  total,
  drill,
}: {
  title: string;
  description: string;
  rows: GroupTotals[];
  keyHeader: string;
  total: Totals;
  /** Link to the records behind a row (pre-filtered grid). */
  drill?: (r: GroupTotals) => string | null;
}) {
  return (
    <section className="section">
      <div className="section__head">
        <div className="section__titles">
          <h2>{title}</h2>
          <p className="section__desc">{description}</p>
        </div>
      </div>
      <DataTable caption={title} rows={rows} rowKey={(r) => r.key} columns={breakdownColumns(keyHeader, total, drill)} initialSort={{ key: 'net', dir: 'desc' }} footer />
    </section>
  );
}

// --------------------------------------------------------- comparison
const REVIEW_SOURCE_NOTE: Record<ComparisonRow['agent_review_source'], string> = {
  record: '',
  model_default: 'model default',
  mixed: 'partly model default',
};

function SavingCell({ r }: { r: ComparisonRow }) {
  if (r.savings_per_success === null && r.minutes_saved_per_task === null) return <span className="subtle">Not enough data</span>;
  const money$ = r.savings_per_success;
  const mins = r.minutes_saved_per_task;
  return (
    <div className="saving-cell">
      {money$ !== null && <div className={money$ < 0 ? 'neg' : undefined}>{money(money$, { precise: true })}</div>}
      {mins !== null && <div className="cell-sub">{mins < 0 ? `${minutes(-mins)} more human time` : `${minutes(mins)} less human time`}</div>}
    </div>
  );
}

export const COMPARISON_CAVEAT =
  'Medians per task. Agent cost covers tokens, review and rework; direct cost is the labour of a person doing the task in software. Categories marked Low sample have fewer than 30 tasks on one side, so treat their saving as indicative.';

export function ComparisonTable({
  rows,
  showWorkspace,
  addBaselineHref,
}: {
  rows: (ComparisonRow & { workspace_name?: string })[];
  showWorkspace?: boolean;
  addBaselineHref?: (category: string) => string | null;
}) {
  const cols: Column<ComparisonRow & { workspace_name?: string }>[] = [
    {
      key: 'cat',
      header: 'Task category',
      sticky: true,
      cell: (r) => (
        <div>
          <div className="split" style={{ gap: 6 }}>
            <span className="cell-main">{r.task_category}</span>
            {r.low_sample && (
              <Badge tone="outline" title={`Fewer than 30 tasks on one side (${count(r.agent_runs)} agent, ${count(r.direct_tasks)} direct)`}>
                Low sample
              </Badge>
            )}
            {r.no_baseline && (
              <Badge tone="warning" title={`${plural(r.agent_runs_without_baseline, 'agent run')} have no human baseline, so agent value is not measured`}>
                No baseline
              </Badge>
            )}
          </div>
          {showWorkspace && <div className="cell-sub">{r.workspace_name}</div>}
        </div>
      ),
      sortValue: (r) => r.task_category,
    },
    { key: 'ar', header: 'n agent', numeric: true, cell: (r) => count(r.agent_runs), sortValue: (r) => r.agent_runs },
    { key: 'dt', header: 'n direct', numeric: true, cell: (r) => count(r.direct_tasks), sortValue: (r) => r.direct_tasks },
    {
      key: 'acps',
      header: <InfoTip label="Agent $/success" text="Median cost of an agent run divided by the agent success rate." formula="median(run cost) / success rate" />,
      numeric: true,
      cell: (r) => money(r.agent_cost_per_success, { precise: true }),
      sortValue: (r) => r.agent_cost_per_success,
    },
    {
      key: 'dcps',
      header: (
        <InfoTip
          label="Direct $/success"
          text="Median labour cost of a person doing the task in software, divided by the direct success rate."
          formula="median(minutes/60 × rate) / success rate"
        />
      ),
      numeric: true,
      cell: (r) => money(r.direct_cost_per_success, { precise: true }),
      sortValue: (r) => r.direct_cost_per_success,
    },
    {
      key: 'am',
      header: (
        <InfoTip
          label="Agent human min"
          text="Median human minutes per agent run (review plus rework). Labelled when the review time comes from the model's default rather than the records."
        />
      ),
      numeric: true,
      cell: (r) => (
        <div>
          <div>{minutes(r.agent_median_human_minutes)}</div>
          {REVIEW_SOURCE_NOTE[r.agent_review_source] && <div className="cell-sub">{REVIEW_SOURCE_NOTE[r.agent_review_source]}</div>}
        </div>
      ),
      sortValue: (r) => r.agent_median_human_minutes,
    },
    {
      key: 'dm',
      header: <InfoTip label="Direct min" text="Median hands-on minutes when a person does the task directly." />,
      numeric: true,
      cell: (r) => minutes(r.direct_median_minutes),
      sortValue: (r) => r.direct_median_minutes,
    },
    {
      key: 'save',
      header: (
        <InfoTip
          label="Saving per task"
          text="Direct $/success minus agent $/success, and direct minutes minus agent human minutes. Positive means the agent is cheaper or needs less human time."
        />
      ),
      numeric: true,
      cell: (r) => (
        <div>
          <SavingCell r={r} />
          {r.no_baseline && addBaselineHref?.(r.task_category) && (
            <Link to={addBaselineHref(r.task_category)!} className="caption">
              Add baseline
            </Link>
          )}
        </div>
      ),
      sortValue: (r) => r.savings_per_success,
    },
  ];
  return (
    <div className="stack-sm">
      <DataTable
        caption="Agent versus direct comparison by task category"
        rows={rows}
        rowKey={(r) => `${r.workspace_name ?? ''}-${r.task_category}`}
        columns={cols}
        initialSort={{ key: 'save', dir: 'desc' }}
      />
      <p className="caption subtle" data-testid="comparison-caveat">
        {COMPARISON_CAVEAT}
      </p>
    </div>
  );
}

// --------------------------------------------------------- data quality
export function DataQualityPanel({ warnings, slug, excluded, canFix }: { warnings: DataWarning[]; slug: string; excluded: number; canFix: boolean }) {
  return (
    <section className="section" aria-labelledby="dq-title">
      <div className="section__head">
        <div className="section__titles">
          <h2 id="dq-title">Data quality</h2>
          <p className="section__desc">Issues that change how much of the activity the model can value.</p>
        </div>
        {excluded > 0 && <Badge tone="warning">{count(excluded)} runs excluded from value</Badge>}
      </div>
      {warnings.length === 0 ? (
        <div className="banner banner--positive">
          <CheckCircle2 aria-hidden />
          <div className="banner__body">No data-quality issues in this period. Every run has a token price and a human baseline.</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">Data quality warnings</caption>
            <thead>
              <tr>
                <th scope="col">Issue</th>
                <th scope="col" className="num">
                  Runs
                </th>
                <th scope="col">Fix</th>
              </tr>
            </thead>
            <tbody>
              {warnings.map((w) => (
                <tr key={`${w.code}-${w.subject}`}>
                  <td className="wrap">
                    <span className="split" style={{ alignItems: 'flex-start' }}>
                      <TriangleAlert size={15} className="warn" style={{ marginTop: 2, flex: 'none' }} aria-hidden />
                      <span>{w.message}</span>
                    </span>
                  </td>
                  <td className="num">{count(w.count)}</td>
                  <td>
                    {canFix ? (
                      <Link
                        to={
                          w.code === 'missing_baseline'
                            ? `/w/${slug}/model?addBaseline=${encodeURIComponent(w.subject)}`
                            : `/w/${slug}/model?addPrice=${encodeURIComponent(w.subject)}`
                        }
                      >
                        {w.code === 'missing_baseline' ? 'Add baseline' : 'Add price'}
                      </Link>
                    ) : (
                      <span className="subtle">Ask an editor</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
