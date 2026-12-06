import { Link } from 'react-router-dom';
import { Wand2 } from 'lucide-react';
import { relativeChange, type ComparisonRow, type Verdict, type GroupTotals, type Period, type Totals, type Trend, type TrendBucket, type Usefulness } from '@agent-ledger/engine';
import { count, fmtMonth, fmtMonthShort, hours, minutes, money, moneyFull, num, pct, plural, ratio } from '../lib/format';
import { comparisonLabel, type PeriodPreset } from '../lib/period';
import { Badge, DataTable, type Column, type KpiItem } from '../ui/display';
import { CalcPopover, CalcRow, InfoTip } from '../ui/overlay';
import { ChartFrame, HBarChart, Legend, TrendChart, useChartColors, type TrendPoint } from './charts/Charts';
import { VERDICT_LABEL, VERDICT_RANK, VerdictChip } from '../lib/verdict';

export interface KpiContext {
  preset?: PeriodPreset;
  /** Where the numbers come from, e.g. "HR Service Delivery assumptions, saved 3 days ago". */
  provenance?: string;
  /** Records grid pre-filtered to the period, when one agent dataset backs the analysis. */
  recordsHref?: string | null;
  /** Records grid filtered to runs without a baseline. */
  issuesHref?: string | null;
  /** Share of runs in Useful categories in the previous period. */
  prevUsefulShare?: number | null;
  /** Where the verdicts are explained (an in-page anchor). */
  verdictsHref?: string;
}

function CalcFooter({ t, ctx }: { t: Totals; ctx: KpiContext }) {
  return (
    <>
      <p className="calc-pop__foot">
        {ctx.provenance ? `${ctx.provenance}. ` : ''}
        {t.excluded_count > 0 ? `${plural(t.excluded_count, 'run')} earn no value because they have no human baseline.` : 'Every run has a human baseline.'}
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
            View runs without a baseline
          </Link>
        </>
      )}
    </>
  );
}

export function buildKpis(t: Totals | null | undefined, prev: Totals | null | undefined, usefulness: Usefulness | null | undefined, period: Period, ctx: KpiContext = {}): KpiItem[] {
  const caption = comparisonLabel(period, ctx.preset);
  const d = (a: number | null | undefined, b: number | null | undefined) => (t && prev ? relativeChange(a, b) : null);
  const footer = t ? <CalcFooter t={t} ctx={ctx} /> : null;
  const u = usefulness;
  return [
    {
      label: 'Net value',
      value: money(t?.net_usd),
      delta: d(t?.net_usd, prev?.net_usd),
      help: 'Value of the human time agents saved, minus every agent cost, including the platform cost for the period.',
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
      label: 'ROI',
      value: ratio(t?.roi_ratio),
      delta: d(t?.roi_ratio, prev?.roi_ratio),
      help: 'Dollars of value created for each dollar spent on agents.',
      formula: 'roi = value / cost',
      caption,
      calc: t && (
        <>
          <CalcRow label="Value" value={moneyFull(t.value_usd)} />
          <CalcRow label="÷ Total cost" value={moneyFull(t.cost_usd)} />
          <CalcRow label="ROI" value={ratio(t.roi_ratio)} total />
          {footer}
        </>
      ),
    },
    {
      label: 'Hours saved',
      value: hours(t?.hours_saved),
      delta: d(t?.hours_saved, prev?.hours_saved),
      help: 'Human hours the agents replaced, after subtracting the time people spent reviewing and fixing their work.',
      formula: 'Σ credit × baseline/60 − (review + rework)/60',
      caption,
      calc: t && (
        <>
          <CalcRow label="Runs with a human baseline" value={count(t.runs - t.excluded_count)} />
          <CalcRow label="Successful · partial" value={`${count(t.successes)} · ${count(t.partials)}`} sub />
          <CalcRow label="Net hours saved" value={hours(t.hours_saved)} total />
          <p>Each run credits its human baseline (in full for a success, partly for a partial result), minus the review and rework minutes it needed.</p>
          {footer}
        </>
      ),
    },
    {
      label: 'Agent runs',
      value: count(t?.runs),
      delta: d(t?.runs, prev?.runs),
      help: 'Agent runs recorded in the period.',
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
      help: 'Share of runs that succeeded. Partial results earn part of their value (see ROI assumptions) but do not count here.',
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
    {
      label: 'Runs in Useful categories',
      value: pct(u?.share, 0),
      delta: u && u.share !== null && ctx.prevUsefulShare !== undefined && ctx.prevUsefulShare !== null ? u.share - ctx.prevUsefulShare : null,
      deltaFormat: (v) => `${(v * 100).toFixed(1)} pts`,
      help: 'Share of agent runs in task categories rated Useful: the agent is cheaper per successful task than doing it directly and about as reliable.',
      formula: 'runs in Useful categories / all runs',
      caption,
      calc: u && (
        <>
          <CalcRow label="Runs in Useful categories" value={count(u.runs_by_verdict.useful)} />
          <CalcRow label="Runs in Marginal categories" value={count(u.runs_by_verdict.marginal)} sub />
          <CalcRow label="Runs in Not useful categories" value={count(u.runs_by_verdict.not_useful)} sub />
          <CalcRow label="Runs with not enough data" value={count(u.runs_by_verdict.not_enough_data)} sub />
          <CalcRow label="Runs with no direct work to compare" value={count(u.runs_not_compared)} sub />
          <CalcRow label={`Share of all ${count(u.total_runs)} runs`} value={pct(u.share)} total />
          <CalcRow label="Useful categories" value={count(u.categories_by_verdict.useful)} sub />
          {ctx.prevUsefulShare !== undefined && ctx.prevUsefulShare !== null && <CalcRow label="Previous period" value={pct(ctx.prevUsefulShare)} sub />}
          <p className="calc-pop__foot">A category is Useful when the agent is cheaper per successful task and its success rate is at most 5 points below doing the task directly.</p>
          {ctx.verdictsHref && (
            <a className="calc-pop__link" href={ctx.verdictsHref}>
              See the verdict for each category
            </a>
          )}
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
      <CalcRow label="Net, not counting platform cost" value={moneyFull(r.net_usd)} total />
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
      header: 'Cost (excl. platform)',
      numeric: true,
      cell: (r) => moneyFull(r.cost_usd),
      sortValue: (r) => r.cost_usd,
      footer: total && moneyFull(total.cost_usd - total.platform_cost_usd),
    },
    {
      key: 'net',
      header: 'Net (excl. platform)',
      numeric: true,
      cell: (r) => <GroupCalc r={r} href={drill?.(r) ?? null} keyHeader={keyHeader} />,
      sortValue: (r) => r.net_usd,
      footer: total && moneyFull(total.net_usd + total.platform_cost_usd),
    },
    { key: 'roi', header: 'ROI', numeric: true, cell: (r) => ratio(r.roi_ratio), sortValue: (r) => r.roi_ratio },
    { key: 'hours', header: 'Hours saved', numeric: true, cell: (r) => hours(r.hours_saved), sortValue: (r) => r.hours_saved, footer: total && hours(total.hours_saved) },
    {
      key: 'cps',
      header: 'Cost per success',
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

// --------------------------------------------------------- usefulness
type CompRow = ComparisonRow & { workspace_name?: string; workspace_slug?: string };

/** "21× cheaper", "1.4× cheaper", "costs 1.6× more" */
export function cheaperText(r: Pick<ComparisonRow, 'agent_cost_per_success' | 'direct_cost_per_success'>): string | null {
  const a = r.agent_cost_per_success;
  const d = r.direct_cost_per_success;
  if (a === null || d === null || a <= 0 || d <= 0) return null;
  const x = d / a;
  const f = (v: number) => (v >= 10 ? Math.round(v).toString() : v.toFixed(1));
  if (Math.abs(x - 1) < 0.05) return 'about the same';
  return x > 1 ? `${f(x)}× cheaper` : `costs ${f(1 / x)}× more`;
}

function moneyPerTask(v: number | null): string {
  if (v === null) return '—';
  return Math.abs(v) >= 100 ? money(v) : money(v, { precise: true });
}

function successGap(r: ComparisonRow): string | null {
  if (r.agent_success_rate === null || r.direct_success_rate === null) return null;
  const pts = (r.agent_success_rate - r.direct_success_rate) * 100;
  if (Math.abs(pts) < 0.05) return 'same as direct';
  return `${pts > 0 ? '+' : '−'}${Math.abs(pts).toFixed(1)} pts`;
}

/** Agent vs doing the task directly, per category, with the verdict and the one-click baseline fix. */
export function UsefulnessTable({
  rows,
  showWorkspace,
  onUseBaseline,
  pendingCategory,
}: {
  rows: CompRow[];
  showWorkspace?: boolean;
  /** Sets the category baseline to the median minutes of its direct tasks. */
  onUseBaseline?: (category: string) => void;
  pendingCategory?: string | null;
}) {
  const reviewFootnote = rows.some((r) => r.agent_review_source !== 'record');
  const cols: Column<CompRow>[] = [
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
          </div>
          <div className="cell-sub">
            {showWorkspace && r.workspace_name ? `${r.workspace_name} · ` : ''}
            {count(r.agent_runs)} agent · {count(r.direct_tasks)} direct
          </div>
        </div>
      ),
      sortValue: (r) => r.task_category,
    },
    {
      key: 'verdict',
      header: 'Verdict',
      cell: (r) => (
        <div className="verdict-cell">
          <VerdictChip verdict={r.verdict} />
          <div className="cell-sub wrap">{r.verdict_reason}</div>
        </div>
      ),
      sortValue: (r) => VERDICT_RANK[r.verdict],
    },
    {
      key: 'success',
      header: <InfoTip label="Success rate" text="Share of tasks that succeeded: agent runs, then people doing the task directly." />,
      numeric: true,
      cell: (r) => (
        <div>
          <div>
            {pct(r.agent_success_rate, 0)} <span className="subtle">vs {pct(r.direct_success_rate, 0)}</span>
          </div>
          {successGap(r) && <div className="cell-sub">{successGap(r)}</div>}
        </div>
      ),
      sortValue: (r) => (r.agent_success_rate ?? 0) - (r.direct_success_rate ?? 0),
    },
    {
      key: 'cost',
      header: (
        <InfoTip
          label="Cost per success"
          text="Agent: median run cost (tokens, review and rework time) ÷ agent success rate. Direct: median labour cost of a person doing the task ÷ direct success rate."
        />
      ),
      numeric: true,
      cell: (r) => (
        <div>
          <div>
            {moneyPerTask(r.agent_cost_per_success)} <span className="subtle">vs {moneyPerTask(r.direct_cost_per_success)}</span>
          </div>
          {cheaperText(r) && <div className="cell-sub">{cheaperText(r)}</div>}
        </div>
      ),
      sortValue: (r) => r.agent_cost_per_success,
    },
    {
      key: 'minutes',
      header: (
        <InfoTip
          label={reviewFootnote ? 'Human minutes per task¹' : 'Human minutes per task'}
          text="Agent: median minutes a person spends reviewing and fixing each run. Direct: median hands-on minutes when a person does the task in the software."
        />
      ),
      numeric: true,
      cell: (r) => (
        <div>
          <div>
            {minutes(r.agent_median_human_minutes)} <span className="subtle">vs {minutes(r.direct_median_minutes)}</span>
          </div>
          {r.minutes_saved_per_task !== null && (
            <div className="cell-sub">{r.minutes_saved_per_task >= 0 ? `${minutes(r.minutes_saved_per_task)} saved` : `${minutes(-r.minutes_saved_per_task)} more`}</div>
          )}
        </div>
      ),
      sortValue: (r) => r.minutes_saved_per_task,
    },
    {
      key: 'save',
      header: <InfoTip label="Saving per success" text="Direct cost per success minus agent cost per success. Positive means the agent is cheaper." />,
      numeric: true,
      cell: (r) => {
        const fix = r.no_baseline && onUseBaseline && r.direct_median_minutes !== null;
        return (
          <div className="saving-cell">
            {r.savings_per_success === null ? (
              <span className="subtle">—</span>
            ) : (
              <div
                className={r.no_baseline ? 'subtle' : r.savings_per_success < 0 ? 'cost-text' : undefined}
                title={r.no_baseline ? 'Approximate: most agent runs in this category have no human baseline, so their value is not counted.' : undefined}
              >
                {r.no_baseline ? '≈ ' : ''}
                {moneyPerTask(r.savings_per_success)}
              </div>
            )}
            {fix && (
              <button type="button" className="link-btn" disabled={pendingCategory === r.task_category} onClick={() => onUseBaseline!(r.task_category)}>
                <Wand2 aria-hidden />
                Use {minutes(r.direct_median_minutes)} (median of direct tasks) as baseline
              </button>
            )}
          </div>
        );
      },
      sortValue: (r) => r.savings_per_success,
    },
  ];
  return (
    <div className="stack-sm">
      <DataTable
        caption="Agent versus direct work by task category"
        rows={rows}
        rowKey={(r) => `${r.workspace_slug ?? ''}-${r.task_category}`}
        columns={cols}
        initialSort={{ key: 'verdict', dir: 'asc' }}
      />
      <p className="caption subtle" data-testid="comparison-caveat">
        Over the selected period. Cost per success is total cost ÷ successful tasks (the same figure as in “By task category”); human minutes are medians per task. “Low sample” marks categories with fewer than 30 tasks on one side; “≈” marks savings where most agent runs have no human baseline.
        {reviewFootnote ? ' ¹ Where a record has no review time, the workspace’s default review time is used.' : ''}
      </p>
    </div>
  );
}

/** Ranked single-series chart: how much each successful task saves with an agent, per category. */
/**
 * Saving per successful task by category, coloured and labelled by verdict.
 * Useful categories come first, then the rest, each by saving; every category
 * is shown and negative savings sit left of the zero line.
 */
export function SavingsChart({
  rows,
  showWorkspace,
  stale,
  onSelect,
  reworkMinutes,
}: {
  rows: CompRow[];
  showWorkspace?: boolean;
  stale?: boolean;
  onSelect?: (r: CompRow) => void;
  /** The workspace's rework minutes per failed run, for the note (omit on the overview). */
  reworkMinutes?: number;
}) {
  const colors = useChartColors();
  const ranked = rows
    .filter((r) => r.savings_per_success !== null)
    .sort((a, b) => (a.verdict === 'useful' ? 0 : 1) - (b.verdict === 'useful' ? 0 : 1) || b.savings_per_success! - a.savings_per_success!);
  const style: Record<Verdict, { fill: string; chip: { fg: string; bg: string; border: string } }> = {
    useful: { fill: colors.value, chip: { fg: colors.positive, bg: colors.positiveSubtle, border: colors.positiveSubtle } },
    marginal: { fill: colors.marginal, chip: { fg: colors.warning, bg: colors.warningSubtle, border: colors.warningSubtle } },
    not_useful: { fill: colors.negative, chip: { fg: colors.negative, bg: colors.negativeSubtle, border: colors.negativeSubtle } },
    not_enough_data: { fill: colors.muted, chip: { fg: colors.textMuted, bg: colors.surface, border: colors.border } },
  };
  const rework = reworkMinutes !== undefined ? `${minutes(reworkMinutes)} of rework` : 'the workspace’s “rework per failure” minutes';
  return (
    <ChartFrame
      title="How much does each successful task save with an agent?"
      description={
        <>
          Direct cost per successful task minus agent cost per successful task, by category{showWorkspace ? ' across all workspaces' : ''}, coloured by verdict.
          Savings already include token, review and rework cost (each failed run adds {rework}); a category is only Useful if its success rate also holds up.
        </>
      }
      height={Math.max(120, ranked.length * 30)}
      stale={stale}
      legend={
        <Legend
          items={(['useful', 'marginal', 'not_useful', 'not_enough_data'] as Verdict[])
            .filter((v) => ranked.some((r) => r.verdict === v))
            .map((v) => ({ label: VERDICT_LABEL[v], color: style[v].fill }))}
        />
      }
      table={
        <DataTable
          caption="Saving per successful task"
          rows={ranked}
          rowKey={(r) => `${r.workspace_slug ?? ''}-${r.task_category}`}
          columns={[
            { key: 'c', header: 'Task category', cell: (r) => r.task_category },
            ...(showWorkspace ? [{ key: 'w', header: 'Workspace', cell: (r: CompRow) => r.workspace_name }] : []),
            { key: 'v', header: 'Verdict', cell: (r) => <VerdictChip verdict={r.verdict} /> },
            { key: 'a', header: 'Agent $/success', numeric: true, cell: (r) => moneyPerTask(r.agent_cost_per_success) },
            { key: 'd', header: 'Direct $/success', numeric: true, cell: (r) => moneyPerTask(r.direct_cost_per_success) },
            { key: 's', header: 'Saving', numeric: true, cell: (r) => `${r.no_baseline ? '≈ ' : ''}${moneyPerTask(r.savings_per_success)}` },
          ]}
        />
      }
    >
      {ranked.length === 0 ? (
        <p className="muted">No category has both agent runs and direct tasks in this period.</p>
      ) : (
        <HBarChart
          labelWidth={showWorkspace ? 200 : 180}
          data={ranked.map((r) => {
            const x = cheaperText(r);
            return {
              label: r.task_category,
              value: r.savings_per_success,
              fill: style[r.verdict].fill,
              chip: { text: VERDICT_LABEL[r.verdict], ...style[r.verdict].chip },
              display: `${r.no_baseline ? '≈ ' : ''}${moneyPerTask(r.savings_per_success)}${x ? ` · ${x}` : ''}`,
              tooltip: [
                ...(showWorkspace && r.workspace_name ? [{ label: 'Workspace', value: r.workspace_name }] : []),
                { label: 'Agent $/success', value: moneyPerTask(r.agent_cost_per_success) },
                { label: 'Direct $/success', value: moneyPerTask(r.direct_cost_per_success) },
                { label: 'Success rate', value: `${pct(r.agent_success_rate, 0)} vs ${pct(r.direct_success_rate, 0)}` },
                { label: 'Verdict', value: VERDICT_LABEL[r.verdict] },
                { label: 'Why', value: r.verdict_reason },
              ],
            };
          })}
          format={(v) => moneyPerTask(v)}
          tooltipLabel="Saving per success"
          onSelect={onSelect ? (i) => onSelect(ranked[i]!) : undefined}
        />
      )}
    </ChartFrame>
  );
}
