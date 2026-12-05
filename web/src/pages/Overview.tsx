import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, TriangleAlert, Layers, CalendarDays } from 'lucide-react';
import { useMe, useRollup } from '../api/queries';
import type { Rollup } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { PeriodPicker } from '../components/PeriodPicker';
import { buildKpis, ComparisonTable } from '../components/analysisBits';
import { ChartFrame, GroupedHBarChart, HBarChart, Legend, useChartColors } from '../components/charts/Charts';
import { usePeriodState } from '../lib/urlState';
import { count, fmtPeriod, hours, money, moneyFull, pct, ratio, relativeTime } from '../lib/format';
import { presetLabel } from '../lib/period';
import { Button } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, KpiStrip, ModelChip, TableSkeleton, type Column } from '../ui/display';
import { Tooltip } from '../ui/overlay';

type Row = Rollup['workspaces'][number];

function downloadCsv(filename: string, rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => {
    const s = v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function OverviewPage() {
  const { preset, period, setPreset } = usePeriodState();
  const me = useMe();
  const q = useRollup(period);
  const navigate = useNavigate();
  const colors = useChartColors();
  const data = q.data;
  const stale = q.isFetching && !q.isLoading;

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(`agent-ledger-rollup-${period.from}-to-${period.to}.csv`, [
      ['workspace', 'business_unit', 'model_version', 'status', 'runs', 'success_rate', 'value_usd', 'cost_usd', 'net_usd', 'roi_ratio', 'hours_saved', 'period_from', 'period_to'],
      ...data.workspaces.map((w) => [
        w.workspace.name,
        w.workspace.business_unit,
        w.model_version ? `v${w.model_version.version}` : '',
        w.status,
        w.totals?.runs ?? null,
        w.totals?.success_rate ?? null,
        w.totals ? Math.round(w.totals.value_usd * 100) / 100 : null,
        w.totals ? Math.round(w.totals.cost_usd * 100) / 100 : null,
        w.totals ? Math.round(w.totals.net_usd * 100) / 100 : null,
        w.totals?.roi_ratio ?? null,
        w.totals ? Math.round(w.totals.hours_saved * 10) / 10 : null,
        period.from,
        period.to,
      ]),
    ]);
  };

  const okRows = data?.workspaces.filter((w) => w.totals) ?? [];
  const total = data?.totals;
  const columns: Column<Row>[] = [
    {
      key: 'ws',
      header: 'Workspace',
      sticky: true,
      cell: (r) => <span className="cell-main">{r.workspace.name}</span>,
      sortValue: (r) => r.workspace.name,
      footer: `Total · ${data?.included_workspaces ?? 0} with approved models`,
    },
    { key: 'bu', header: 'Business unit', cell: (r) => <span className="muted">{r.workspace.business_unit || '—'}</span>, sortValue: (r) => r.workspace.business_unit },
    ...(
      [
        ['runs', 'Runs', (t) => count(t.runs), (t) => t.runs],
        ['success', 'Success', (t) => pct(t.success_rate), (t) => t.success_rate],
        ['value', 'Value', (t) => moneyFull(t.value_usd), (t) => t.value_usd],
        ['cost', 'Cost', (t) => moneyFull(t.cost_usd), (t) => t.cost_usd],
        ['net', 'Net', (t) => <span className={t.net_usd < 0 ? 'neg' : undefined}>{moneyFull(t.net_usd)}</span>, (t) => t.net_usd],
        ['roi', 'ROI', (t) => ratio(t.roi_ratio), (t) => t.roi_ratio],
        ['hours', 'Hours saved', (t) => hours(t.hours_saved), (t) => t.hours_saved],
      ] as [string, string, (t: NonNullable<Row['totals']>) => ReactNode, (t: NonNullable<Row['totals']>) => number | null][]
    ).map(
      ([key, header, render, sort], i): Column<Row> => ({
        key,
        header,
        numeric: true,
        cell: (r) => (r.totals ? render(r.totals) : i === 0 ? <span className="subtle">No approved model</span> : <span className="subtle">—</span>),
        sortValue: (r) => (r.totals ? sort(r.totals) : null),
        footer: total ? render(total) : undefined,
      }),
    ),
    { key: 'model', header: 'Model', cell: (r) => <ModelChip version={r.model_version} /> },
    {
      key: 'fresh',
      header: 'Data freshness',
      cell: (r) => (
        <Tooltip content={r.data.last_record_at ? `Latest record ${new Date(r.data.last_record_at).toLocaleString()}` : 'No records yet'}>
          <span className="muted" tabIndex={0}>
            {r.data.last_record_at ? relativeTime(r.data.last_record_at) : 'No data'}
          </span>
        </Tooltip>
      ),
      sortValue: (r) => r.data.last_record_at,
    },
    {
      key: 'warn',
      header: 'Warnings',
      numeric: true,
      cell: (r) =>
        r.warnings.length ? (
          <Tooltip content={r.warnings.map((w) => w.message).join(' ')}>
            <span tabIndex={0}>
              <Badge tone="warning">
                <TriangleAlert aria-hidden />
                {r.warnings.length}
              </Badge>
            </span>
          </Tooltip>
        ) : (
          <span className="subtle">None</span>
        ),
      sortValue: (r) => r.warnings.length,
    },
  ];

  const comparisonChartRows = (data?.comparison ?? [])
    .filter((c) => c.agent_cost_per_success !== null && c.direct_cost_per_success !== null)
    .sort((a, b) => (b.direct_cost_per_success ?? 0) - (a.direct_cost_per_success ?? 0))
    .map((c) => ({ label: c.task_category, agent: c.agent_cost_per_success, direct: c.direct_cost_per_success }));

  const isAdmin = me.data?.user.org_role === 'admin';
  const noWorkspaces = data && data.workspaces.length === 0;

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Example Corp' }]}
        title="Overview"
        actions={
          <Button icon={<Download />} onClick={exportCsv} disabled={!data || noWorkspaces}>
            Export CSV
          </Button>
        }
        meta={
          <>
            <MetaItem icon={<CalendarDays aria-hidden />}>
              {presetLabel(preset)} · {fmtPeriod(period)}
            </MetaItem>
            <MetaItem icon={<Layers aria-hidden />}>
              {data ? `Approved models only · ${data.included_workspaces} of ${data.workspaces.length} workspaces included` : 'Approved models only'}
            </MetaItem>
          </>
        }
      />
      <div className="toolbar">
        <PeriodPicker preset={preset} period={period} onChange={setPreset} />
      </div>

      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}

      {noWorkspaces ? (
        <EmptyState
          title={isAdmin ? 'No workspaces yet' : 'You are not in any workspace yet'}
          actions={
            isAdmin && (
              <Button variant="primary" onClick={() => navigate('/workspaces?new=1')}>
                Create workspace
              </Button>
            )
          }
        >
          {isAdmin
            ? 'Create a workspace for each team that runs agents. Then: create a dataset → map your agent logs → approve an ROI model.'
            : 'Ask a workspace admin to add you. Once you are a member, the roll-up shows every workspace you can see.'}
        </EmptyState>
      ) : (
        <>
          <KpiStrip items={buildKpis(total, data?.previous_totals, period)} loading={q.isLoading} />

          <section className="section">
            <div className="section__head">
              <div className="section__titles">
                <h2>Workspaces</h2>
                <p className="section__desc">Each workspace is computed with its own approved ROI model. Select a row to open its analysis.</p>
              </div>
            </div>
            {q.isLoading ? (
              <TableSkeleton rows={4} cols={10} />
            ) : (
              <DataTable
                caption="Workspace roll-up"
                rows={data?.workspaces ?? []}
                rowKey={(r) => r.workspace.id}
                columns={columns}
                initialSort={{ key: 'net', dir: 'desc' }}
                onRowClick={(r) => navigate(`/w/${r.workspace.slug}${r.status === 'ok' ? '' : '?model=draft'}`)}
                rowLabel={(r) => `Open ${r.workspace.name} analysis`}
                footer
              />
            )}
          </section>

          {data && okRows.length > 0 && (
            <div className="grid-2">
              <ChartFrame
                title="Which teams create the most net value?"
                description={`Net value by workspace, ${presetLabel(preset).toLowerCase()}.`}
                height={Math.max(160, data.workspaces.length * 44)}
                stale={stale}
                table={
                  <DataTable
                    caption="Net value by workspace"
                    rows={data.workspaces}
                    rowKey={(r) => r.workspace.id}
                    columns={[
                      { key: 'ws', header: 'Workspace', cell: (r) => r.workspace.name },
                      { key: 'net', header: 'Net value', numeric: true, cell: (r) => (r.totals ? moneyFull(r.totals.net_usd) : 'No approved model') },
                    ]}
                  />
                }
              >
                <HBarChart
                  data={[...data.workspaces]
                    .sort((a, b) => (b.totals?.net_usd ?? -Infinity) - (a.totals?.net_usd ?? -Infinity))
                    .map((w) => ({ label: w.workspace.name, value: w.totals?.net_usd ?? null }))}
                  format={(v) => money(v)}
                  tooltipLabel="Net value"
                />
              </ChartFrame>

              <ChartFrame
                title="Where is an agent cheaper than doing it directly?"
                description="Cost per successful task by category: agent runs versus people doing the same task in software."
                height={Math.max(180, comparisonChartRows.length * 40)}
                stale={stale}
                legend={
                  <Legend
                    items={[
                      { label: 'Agent', color: colors.c1 },
                      { label: 'Direct (human)', color: colors.direct },
                    ]}
                  />
                }
                table={<ComparisonTable rows={data.comparison} showWorkspace />}
              >
                <GroupedHBarChart
                  data={comparisonChartRows}
                  series={[
                    { key: 'agent', label: 'Agent', color: colors.c1 },
                    { key: 'direct', label: 'Direct (human)', color: colors.direct },
                  ]}
                  format={(v) => money(v, { precise: true })}
                />
              </ChartFrame>
            </div>
          )}
          {data && okRows.length === 0 && data.workspaces.length > 0 && (
            <EmptyState title="No workspace has an approved ROI model yet">
              Numbers appear here once a workspace admin approves a model version. Open a workspace and review its draft model.
            </EmptyState>
          )}
          {data && <p className="caption subtle">Seeded workspaces contain sample data generated for demonstration.</p>}
        </>
      )}
    </div>
  );
}
