import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, TriangleAlert, Layers, CalendarDays, ChevronRight } from 'lucide-react';
import { useApprovals, useMe, useRollup, useWorkspaces } from '../api/queries';
import type { Rollup } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { PeriodPicker } from '../components/PeriodPicker';
import { buildKpis, ComparisonTable } from '../components/analysisBits';
import { ChartFrame, GroupedHBarChart, HBarChart, Legend, useChartColors } from '../components/charts/Charts';
import { usePeriodState } from '../lib/urlState';
import { count, fmtPeriod, hours, money, moneyFull, pct, plural, ratio, relativeTime } from '../lib/format';
import { presetLabel } from '../lib/period';
import { Button } from '../ui/controls';
import { Badge, Banner, DataTable, EmptyState, ErrorState, KpiStrip, ModelChip, TableSkeleton, type Column } from '../ui/display';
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
  const approvals = useApprovals();
  const workspaces = useWorkspaces();
  const wsById = new Map((workspaces.data?.items ?? []).map((w) => [w.id, w]));
  const mine = (approvals.data?.items ?? []).filter((a) => a.can_approve);
  const openRow = (r: Row) => navigate(`/w/${r.workspace.slug}${r.status === 'ok' ? '' : '?model=draft'}`);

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
      cell: (r) => (
        <span className="cell-main" title={r.workspace.business_unit ? `Business unit: ${r.workspace.business_unit}` : undefined}>
          {r.workspace.name}
        </span>
      ),
      sortValue: (r) => r.workspace.name,
      footer: `Total · ${data?.included_workspaces ?? 0} with approved models`,
    },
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
        cell: (r) =>
          r.totals ? (
            render(r.totals)
          ) : i === 0 ? (
            <span className="subtle" title="Runs recorded in the period; not valued until a model is approved">
              {count(r.data.period_agent_runs ?? 0)}
            </span>
          ) : (
            <span className="subtle">—</span>
          ),
        sortValue: (r) => (r.totals ? sort(r.totals) : null),
        footer: total ? render(total) : undefined,
      }),
    ),
    {
      key: 'status',
      header: 'Status',
      cell: (r) => (
        <StatusCell r={r} pendingVersion={wsById.get(r.workspace.id)?.pending_approval?.version ?? null} draftVersion={wsById.get(r.workspace.id)?.draft_version ?? null} />
      ),
      sortValue: (r) => (r.status === 'ok' ? r.warnings.length : 100),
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

      {mine.length > 0 && (
        <Banner tone="info" title={`${plural(mine.length, 'model version')} ${mine.length === 1 ? 'is' : 'are'} waiting for your approval`}>
          <span data-testid="approvals-banner">
            {mine.map((a, i) => (
              <span key={a.version_id}>
                {i > 0 && ' · '}
                <Link to={`/w/${a.workspace.slug}/model?review=1`}>
                  {a.workspace.name} v{a.version}
                </Link>
                {a.submitted_by ? ` from ${a.submitted_by.name}` : ''}
              </span>
            ))}
          </span>
        </Banner>
      )}

      {q.error && !data ? null : noWorkspaces ? (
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
          <KpiStrip
            items={buildKpis(total, data?.previous_totals, period, { preset, source: `Approved models in ${data?.included_workspaces ?? 0} workspaces` })}
            loading={q.isLoading}
          />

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
              <>
                <div className="only-wide">
                  <DataTable
                    caption="Workspace roll-up"
                    rows={data?.workspaces ?? []}
                    rowKey={(r) => r.workspace.id}
                    columns={columns}
                    initialSort={{ key: 'net', dir: 'desc' }}
                    onRowClick={openRow}
                    rowLabel={(r) => `Open ${r.workspace.name} analysis`}
                    footer
                  />
                </div>
                <ul className="only-narrow stack-list" aria-label="Workspace roll-up">
                  {[...(data?.workspaces ?? [])]
                    .sort((a, b) => (b.totals?.net_usd ?? -Infinity) - (a.totals?.net_usd ?? -Infinity))
                    .map((r) => (
                      <li key={r.workspace.id}>
                        <Link to={`/w/${r.workspace.slug}${r.status === 'ok' ? '' : '?model=draft'}`} className="stack-list__item">
                          <span className="stack-list__head">
                            <span className="cell-main">{r.workspace.name}</span>
                            <ChevronRight aria-hidden />
                          </span>
                          {r.totals ? (
                            <span className="stack-list__stats">
                              <span>
                                <span className="subtle">Net</span> <span className={r.totals.net_usd < 0 ? 'neg tnum' : 'tnum'}>{money(r.totals.net_usd)}</span>
                              </span>
                              <span>
                                <span className="subtle">ROI</span> <span className="tnum">{ratio(r.totals.roi_ratio)}</span>
                              </span>
                              <span>
                                <span className="subtle">Runs</span> <span className="tnum">{count(r.totals.runs)}</span>
                              </span>
                            </span>
                          ) : null}
                          <StatusCell
                            r={r}
                            pendingVersion={wsById.get(r.workspace.id)?.pending_approval?.version ?? null}
                            draftVersion={wsById.get(r.workspace.id)?.draft_version ?? null}
                          />
                        </Link>
                      </li>
                    ))}
                  {total && (
                    <li className="stack-list__total">
                      <span className="cell-main">Total · {data?.included_workspaces ?? 0} with approved models</span>
                      <span className="tnum">
                        Net {money(total.net_usd)} · ROI {ratio(total.roi_ratio)}
                      </span>
                    </li>
                  )}
                </ul>
              </>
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
                  onSelect={(label) => {
                    const r = data.workspaces.find((w) => w.workspace.name === label);
                    if (r) openRow(r);
                  }}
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
              The table above shows the runs recorded so far. Numbers appear once a workspace admin approves a model version: open a workspace and review its draft model
              {mine.length ? ', or approve one of the drafts waiting for you' : ''}.
            </EmptyState>
          )}
          {data && <p className="caption subtle">Seeded workspaces contain sample data generated for demonstration.</p>}
        </>
      )}
    </div>
  );
}

/** Model status, warnings and data freshness in one cell, so the roll-up fits without horizontal scrolling. */
function StatusCell({ r, pendingVersion, draftVersion }: { r: Row; pendingVersion: number | null; draftVersion: number | null }) {
  const fresh = r.data.last_record_at ? `Data ${relativeTime(r.data.last_record_at)}` : 'No data yet';
  if (r.status !== 'ok') {
    return (
      <span className="status-cell">
        <Badge tone="outline">No approved model</Badge>
        <span className="caption subtle status-cell__note">{pendingVersion ? `Draft v${pendingVersion} awaiting approval` : draftVersion ? `Draft v${draftVersion} in progress` : 'No draft yet'}</span>
        <span className="caption subtle status-cell__note">{fresh}</span>
      </span>
    );
  }
  return (
    <span className="status-cell">
      <ModelChip version={r.model_version} />
      {r.warnings.length > 0 && (
        <Tooltip content={r.warnings.map((w) => w.message).join(' ')}>
          <span tabIndex={0} onClick={(e) => e.stopPropagation()}>
            <Badge tone="warning">
              <TriangleAlert aria-hidden />
              {plural(r.warnings.length, 'warning')}
            </Badge>
          </span>
        </Tooltip>
      )}
      <Tooltip content={r.data.last_record_at ? `Latest record ${new Date(r.data.last_record_at).toLocaleString()}` : 'No records yet'}>
        <span className="caption subtle status-cell__note" tabIndex={0}>
          {fresh}
        </span>
      </Tooltip>
      {pendingVersion ? <span className="caption status-cell__note status-cell__pending">v{pendingVersion} awaiting approval</span> : null}
    </span>
  );
}
