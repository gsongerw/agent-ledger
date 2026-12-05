import { Link } from 'react-router-dom';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { relativeChange, type ComparisonRow, type DataWarning, type GroupTotals, type MonthTotals, type Period, type Totals } from '@agent-ledger/engine';
import { count, fmtMonth, fmtMonthShort, hours, minutes, money, moneyFull, pct, ratio } from '../lib/format';
import { comparisonLabel } from '../lib/period';
import { Badge, DataTable, type Column, type KpiItem } from '../ui/display';
import { InfoTip } from '../ui/overlay';
import { ChartFrame, LinesChart, Legend, useChartColors } from './charts/Charts';

export function buildKpis(t: Totals | null | undefined, prev: Totals | null | undefined, period: Period): KpiItem[] {
  const caption = comparisonLabel(period);
  const d = (a: number | null | undefined, b: number | null | undefined) => (t && prev ? relativeChange(a, b) : null);
  return [
    {
      label: 'Net value',
      value: money(t?.net_usd),
      delta: d(t?.net_usd, prev?.net_usd),
      help: 'Value of human time saved minus every agent cost, including the platform cost allocated to the period.',
      formula: 'net = value − (tokens + review + rework + platform)',
      caption,
    },
    {
      label: 'ROI ratio',
      value: ratio(t?.roi_ratio),
      delta: d(t?.roi_ratio, prev?.roi_ratio),
      help: 'Dollars of value created for each dollar spent on agents.',
      formula: 'roi = value / cost',
      caption,
    },
    {
      label: 'Hours saved',
      value: hours(t?.hours_saved),
      delta: d(t?.hours_saved, prev?.hours_saved),
      help: 'Human hours the agents replaced, net of review and rework time.',
      formula: 'Σ credit × baseline/60 − (review + rework)/60',
      caption,
    },
    {
      label: 'Agent runs',
      value: count(t?.runs),
      delta: d(t?.runs, prev?.runs),
      help: 'Agent runs recorded in the period (scaled by the adoption multiplier in projection scenarios).',
      caption,
    },
    {
      label: 'Success rate',
      value: pct(t?.success_rate),
      delta: t && prev && t.success_rate !== null && prev.success_rate !== null ? t.success_rate - prev.success_rate : null,
      deltaFormat: (v) => `${(v * 100).toFixed(1)} pts`,
      help: 'Share of runs with a successful outcome. Partial outcomes earn partial credit in value but are not counted here.',
      formula: 'successes / runs',
      caption,
    },
  ];
}

// --------------------------------------------------------------- trend
export function TrendSection({ months, stale }: { months: MonthTotals[]; stale?: boolean }) {
  const colors = useChartColors();
  const data = months.map((m) => ({ month: m.month, value: m.value_usd, cost: m.cost_usd, net: m.net_usd, partial: m.months_in_period < 0.999, coverage: m.months_in_period }));
  const anyPartial = data.some((d) => d.partial);
  return (
    <ChartFrame
      title="Is the value created outpacing what agents cost?"
      description={`Monthly value of human time saved versus total agent cost (tokens, review, rework and platform).${anyPartial ? ' Dashed segments touch months only partly inside the period.' : ''}`}
      height={260}
      stale={stale}
      legend={
        <Legend
          items={[
            { label: 'Value', color: colors.value, kind: 'line' },
            { label: 'Cost', color: colors.cost, kind: 'line' },
            ...(anyPartial ? [{ label: 'Partial month', color: colors.axis, kind: 'dashed' as const }] : []),
          ]}
        />
      }
      table={
        <DataTable
          caption="Monthly value and cost"
          rows={months}
          rowKey={(m) => m.month}
          columns={[
            { key: 'month', header: 'Month', cell: (m) => `${fmtMonth(m.month)}${m.months_in_period < 0.999 ? ` (partial, ${Math.round(m.months_in_period * 100)}%)` : ''}` },
            { key: 'runs', header: 'Runs', numeric: true, cell: (m) => count(m.runs) },
            { key: 'value', header: 'Value', numeric: true, cell: (m) => moneyFull(m.value_usd) },
            { key: 'cost', header: 'Cost', numeric: true, cell: (m) => moneyFull(m.cost_usd) },
            { key: 'net', header: 'Net', numeric: true, cell: (m) => <span className={m.net_usd < 0 ? 'neg' : undefined}>{moneyFull(m.net_usd)}</span> },
          ]}
        />
      }
    >
      <LinesChart
        data={data}
        xKey="month"
        series={[
          { key: 'value', label: 'Value', color: colors.value },
          { key: 'cost', label: 'Cost', color: colors.cost },
        ]}
        formatX={fmtMonthShort}
        formatY={(v) => money(v)}
        formatTooltipValue={(v) => moneyFull(v)}
        tooltipTitle={(r) => `${fmtMonth(r.month)}${r.partial ? ` · partial (${Math.round(r.coverage * 100)}% of month in period)` : ''}`}
        partialKey="partial"
        extraTooltipRows={(r) => [{ label: 'Net', value: moneyFull(r.net), separatorBefore: true }]}
      />
    </ChartFrame>
  );
}

// --------------------------------------------------------- breakdowns
function breakdownColumns(keyHeader: string, total?: Totals): Column<GroupTotals>[] {
  return [
    { key: 'key', header: keyHeader, sticky: true, cell: (r) => <span className="cell-main">{r.key}</span>, sortValue: (r) => r.key, footer: 'Total' },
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
      cell: (r) => <span className={r.net_usd < 0 ? 'neg' : undefined}>{moneyFull(r.net_usd)}</span>,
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

export function BreakdownTable({ title, description, rows, keyHeader, total }: { title: string; description: string; rows: GroupTotals[]; keyHeader: string; total: Totals }) {
  return (
    <section className="section">
      <div className="section__head">
        <div className="section__titles">
          <h2>{title}</h2>
          <p className="section__desc">{description}</p>
        </div>
      </div>
      <DataTable caption={title} rows={rows} rowKey={(r) => r.key} columns={breakdownColumns(keyHeader, total)} initialSort={{ key: 'net', dir: 'desc' }} footer />
    </section>
  );
}

// --------------------------------------------------------- comparison
function Winner({ w, what }: { w: ComparisonRow['cost_winner']; what: string }) {
  if (w === null) return <span className="subtle">Not enough data</span>;
  if (w === 'tie') return <Badge>Tie</Badge>;
  return (
    <Badge tone={w === 'agent' ? 'positive' : 'neutral'} title={`${w === 'agent' ? 'Agent' : 'Direct'} is ${what}`}>
      {w === 'agent' ? 'Agent' : 'Direct'}
    </Badge>
  );
}

export function ComparisonTable({ rows, showWorkspace }: { rows: (ComparisonRow & { workspace_name?: string })[]; showWorkspace?: boolean }) {
  const cols: Column<ComparisonRow & { workspace_name?: string }>[] = [
    {
      key: 'cat',
      header: 'Task category',
      sticky: true,
      cell: (r) => (
        <div>
          <div className="cell-main">{r.task_category}</div>
          {showWorkspace && <div className="cell-sub">{r.workspace_name}</div>}
        </div>
      ),
      sortValue: (r) => r.task_category,
    },
    { key: 'ar', header: 'Runs', numeric: true, cell: (r) => count(r.agent_runs), sortValue: (r) => r.agent_runs },
    { key: 'dt', header: 'Direct tasks', numeric: true, cell: (r) => count(r.direct_tasks), sortValue: (r) => r.direct_tasks },
    {
      key: 'acps',
      header: (
        <InfoTip label="Agent $/success" text="Median cost of an agent run divided by the agent success rate." formula="median(run cost) / success rate" />
      ),
      numeric: true,
      cell: (r) => money(r.agent_cost_per_success, { precise: true }),
      sortValue: (r) => r.agent_cost_per_success,
    },
    {
      key: 'dcps',
      header: <InfoTip label="Direct $/success" text="Median labour cost of a person doing the task in software, divided by the direct success rate." formula="median(minutes/60 × rate) / success rate" />,
      numeric: true,
      cell: (r) => money(r.direct_cost_per_success, { precise: true }),
      sortValue: (r) => r.direct_cost_per_success,
    },
    {
      key: 'save',
      header: 'Saving',
      numeric: true,
      cell: (r) => <span className={r.savings_per_success !== null && r.savings_per_success < 0 ? 'neg' : undefined}>{money(r.savings_per_success, { precise: true })}</span>,
      sortValue: (r) => r.savings_per_success,
    },
    { key: 'cw', header: 'Cheaper', cell: (r) => <Winner w={r.cost_winner} what="cheaper per successful task" /> },
    {
      key: 'am',
      header: <InfoTip label="Agent human min" text="Median human minutes per agent run (review plus rework)." />,
      numeric: true,
      cell: (r) => minutes(r.agent_median_human_minutes),
      sortValue: (r) => r.agent_median_human_minutes,
    },
    {
      key: 'dm',
      header: <InfoTip label="Direct min" text="Median hands-on minutes when a person does the task directly." />,
      numeric: true,
      cell: (r) => minutes(r.direct_median_minutes),
      sortValue: (r) => r.direct_median_minutes,
    },
    { key: 'tw', header: 'Less time', cell: (r) => <Winner w={r.time_winner} what="lower in human minutes" /> },
  ];
  return (
    <DataTable
      caption="Agent versus direct comparison by task category"
      rows={rows}
      rowKey={(r) => `${r.workspace_name ?? ''}-${r.task_category}`}
      columns={cols}
      initialSort={{ key: 'save', dir: 'desc' }}
    />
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
