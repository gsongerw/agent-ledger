import { useNavigate } from 'react-router-dom';
import { CalendarDays, Plus } from 'lucide-react';
import type { Verdict } from '@agent-ledger/engine';
import { useOverview } from '../api/queries';
import type { Overview } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { PeriodPicker } from '../components/PeriodPicker';
import { buildKpis, SavingsChart } from '../components/analysisBits';
import { usePeriodState } from '../lib/urlState';
import { count, fmtDate, fmtPeriod, hours, moneyFull, pct, ratio } from '../lib/format';
import { presetLabel } from '../lib/period';
import { overviewHeadline } from '../lib/headline';
import { VERDICT_LABEL, VerdictChip } from '../lib/verdict';
import { Button } from '../ui/controls';
import { DataTable, EmptyState, ErrorState, KpiStrip, Skeleton, TableSkeleton, type Column } from '../ui/display';

type Row = Overview['workspaces'][number];

const VERDICT_ORDER: Verdict[] = ['useful', 'marginal', 'not_useful', 'not_enough_data'];

function VerdictSummary({ r }: { r: Row }) {
  const c = r.usefulness.categories_by_verdict;
  const parts = VERDICT_ORDER.filter((v) => c[v] > 0);
  if (parts.length === 0) return <span className="subtle">No direct work to compare</span>;
  return (
    <span className="verdict-summary">
      {parts.map((v) => (
        <VerdictChip key={v} verdict={v} count={c[v]} reason={`${c[v]} ${c[v] === 1 ? 'category' : 'categories'}: ${VERDICT_LABEL[v]}`} />
      ))}
    </span>
  );
}

export function OverviewPage() {
  const { preset, period, setPreset } = usePeriodState();
  const q = useOverview(period);
  const navigate = useNavigate();
  const data = q.data;
  const stale = q.isFetching && !q.isLoading;
  const total = data?.totals;
  const periodLabel = presetLabel(preset);
  const lastRecord = data?.workspaces
    .map((w) => w.data.last_record_at)
    .filter(Boolean)
    .sort()
    .pop();

  const columns: Column<Row>[] = [
    {
      key: 'ws',
      header: 'Workspace and category verdicts',
      sticky: true,
      cell: (r) => (
        <div style={{ padding: '6px 0' }}>
          <div className="cell-main">{r.workspace.name}</div>
          <div style={{ marginTop: 4 }}>
            <VerdictSummary r={r} />
          </div>
        </div>
      ), sortValue: (r) => r.workspace.name, footer: 'All workspaces' },
    {
      key: 'net',
      header: 'Net value',
      numeric: true,
      cell: (r) => <span className={r.totals.net_usd < 0 ? 'neg' : undefined}>{moneyFull(r.totals.net_usd)}</span>,
      sortValue: (r) => r.totals.net_usd,
      footer: total && moneyFull(total.net_usd),
    },
    { key: 'roi', header: 'ROI', numeric: true, cell: (r) => ratio(r.totals.roi_ratio), sortValue: (r) => r.totals.roi_ratio, footer: total && ratio(total.roi_ratio) },
    { key: 'hours', header: 'Hours saved', numeric: true, cell: (r) => hours(r.totals.hours_saved), sortValue: (r) => r.totals.hours_saved, footer: total && hours(total.hours_saved) },
    { key: 'runs', header: 'Agent runs', numeric: true, cell: (r) => count(r.totals.runs), sortValue: (r) => r.totals.runs, footer: total && count(total.runs) },
    { key: 'success', header: 'Success rate', numeric: true, cell: (r) => pct(r.totals.success_rate), sortValue: (r) => r.totals.success_rate, footer: total && pct(total.success_rate) },
    {
      key: 'share',
      header: 'Runs in Useful categories',
      numeric: true,
      cell: (r) => pct(r.usefulness.share, 0),
      sortValue: (r) => r.usefulness.share,
      footer: data && pct(data.usefulness.share, 0),
    },
  ];

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Example Corp' }]}
        title="Are AI agents worth it?"
        actions={
          <Button variant="primary" icon={<Plus />} onClick={() => navigate('/datasets/new')}>
            Add dataset
          </Button>
        }
        meta={
          <MetaItem icon={<CalendarDays aria-hidden />}>
            {periodLabel} · {fmtPeriod(period)}
          </MetaItem>
        }
      />

      {q.error && !data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : data && data.workspaces.length === 0 ? (
        <EmptyState
          title="No workspaces yet"
          actions={
            <Button variant="primary" icon={<Plus />} onClick={() => navigate('/datasets/new')}>
              Add dataset
            </Button>
          }
        >
          Run <code>pnpm db:seed</code> to load the Example Corp sample workspaces, then add your own dataset.
        </EmptyState>
      ) : (
        <>
          <div className="toolbar" role="group" aria-label="Period">
            <PeriodPicker preset={preset} period={period} onChange={setPreset} />
          </div>
          <section className="headline" aria-label="Headline answer">
            {data && total ? (
              <p className="headline__text" data-testid="headline">
                {overviewHeadline(total, data.usefulness, data.workspaces.filter((w) => w.totals.runs > 0).length, periodLabel)}
              </p>
            ) : (
              <Skeleton height={32} width="80%" />
            )}
          </section>

          <KpiStrip
            items={buildKpis(total, data?.previous_totals, data?.usefulness, period, { preset, provenance: 'Each workspace is computed with its own ROI assumptions', prevUsefulShare: data?.previous_usefulness_share, verdictsHref: '#savings' })}
            loading={q.isLoading}
          />

          <section className="section">
            <div className="section__head">
              <div className="section__titles">
                <h2>Which teams get the most from agents?</h2>
                <p className="section__desc">Net value, ROI and the share of agent runs in categories rated Useful. Select a row to open the workspace.</p>
              </div>
            </div>
            {q.isLoading || !data ? (
              <TableSkeleton rows={4} cols={8} />
            ) : (
              <DataTable
                caption="Workspaces"
                rows={data.workspaces}
                rowKey={(r) => r.workspace.id}
                columns={columns}
                initialSort={{ key: 'net', dir: 'desc' }}
                onRowClick={(r) => navigate(`/w/${r.workspace.slug}`)}
                rowLabel={(r) => `Open ${r.workspace.name}`}
                footer
              />
            )}
          </section>

          {data && (
            <div id="savings" className="anchor-target">
              <SavingsChart rows={data.comparison} showWorkspace stale={stale} onSelect={(r) => navigate(`/w/${r.workspace_slug}#usefulness`)} />
            </div>
          )}

          {data && (
            <p className="caption subtle provenance">
              Computed from {count(data.workspaces.reduce((n, w) => n + w.data.period_agent_runs, 0))} agent runs and{' '}
              {count(data.workspaces.reduce((n, w) => n + w.data.period_direct_tasks, 0))} direct tasks in {fmtPeriod(period)}, using each workspace’s ROI assumptions.
              {lastRecord ? ` Data through ${fmtDate(lastRecord)}.` : ''} The Example Corp workspaces contain generated sample data.
            </p>
          )}
        </>
      )}
    </div>
  );
}
