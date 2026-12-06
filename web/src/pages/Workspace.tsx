import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Clock, Database, Plus, SlidersHorizontal } from 'lucide-react';
import type { Trend, TrendBucket } from '@agent-ledger/engine';
import { api, qs } from '../api/client';
import { ANALYSIS_KEYS, useAnalysis, useDatasets } from '../api/queries';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { PeriodPicker } from '../components/PeriodPicker';
import { useCurrentWorkspace } from '../components/WorkspaceLayout';
import { BreakdownTable, buildKpis, SavingsChart, TrendSection, UsefulnessTable } from '../components/analysisBits';
import { ChartFrame, HBarChart, TrendChart, useChartColors, type TrendPoint } from '../components/charts/Charts';
import { usePeriodState } from '../lib/urlState';
import { count, fmtDate, fmtMonth, fmtMonthShort, fmtPeriod, minutes, moneyFull, pct, plural, relativeTime } from '../lib/format';
import { presetLabel } from '../lib/period';
import { reliabilityAnswer, roiAnswer, usageAnswer, usefulnessAnswer } from '../lib/headline';
import { VERDICT_RULES, VerdictChip } from '../lib/verdict';
import { Button } from '../ui/controls';
import { Banner, DataTable, EmptyState, ErrorState, KpiStrip, Skeleton, TableSkeleton } from '../ui/display';
import { useToast } from '../ui/overlay';

function Question({ id, n, question, answer, children }: { id: string; n: number; question: string; answer: ReactNode; children: ReactNode }) {
  return (
    <section className="question" id={id} aria-labelledby={`${id}-q`}>
      <header className="question__head">
        <span className="question__num" aria-hidden>
          {n}
        </span>
        <div>
          <h2 id={`${id}-q`} className="question__title">
            {question}
          </h2>
          <p className="question__answer" data-testid={`answer-${id}`}>
            {answer}
          </p>
        </div>
      </header>
      <div className="question__body">{children}</div>
    </section>
  );
}

const weekFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function bucketLabel(b: TrendBucket, g: Trend['granularity']) {
  return g === 'week' ? `Week of ${weekFmt.format(day(b.start))}` : fmtMonth(b.start.slice(0, 7));
}

function RunsTrend({ trend, stale }: { trend: Trend; stale: boolean }) {
  const colors = useChartColors();
  const g = trend.granularity;
  const points: TrendPoint[] = trend.buckets.map((b) => ({
    key: b.start,
    tick: g === 'week' ? weekFmt.format(day(b.start)) : fmtMonthShort(b.start.slice(0, 7)),
    title: `${bucketLabel(b, g)}${b.in_period ? '' : ' (before the period)'}${b.partial ? ` (partial: ${b.covered_days} of ${b.days} days)` : ''}`,
    in_period: b.in_period,
    partial: b.partial,
    values: { runs: b.runs },
    projected: b.partial && b.covered_days > 0 ? { runs: (b.runs * b.days) / b.covered_days } : null,
  }));
  return (
    <ChartFrame
      title={`Agent runs per ${g}`}
      description={`Runs recorded each ${g}. The shaded band is the selected period; faded points before it are context.`}
      height={220}
      stale={stale}
      table={
        <DataTable
          caption={`Runs per ${g}`}
          rows={trend.buckets}
          rowKey={(b) => b.start}
          columns={[
            { key: 'b', header: g === 'week' ? 'Week' : 'Month', cell: (b) => bucketLabel(b, g) },
            { key: 'r', header: 'Runs', numeric: true, cell: (b) => count(b.runs) },
            { key: 's', header: 'Success', numeric: true, cell: (b) => pct(b.success_rate, 0) },
          ]}
        />
      }
    >
      <TrendChart points={points} series={[{ key: 'runs', label: 'Runs', color: colors.c1 }]} format={(v) => count(Math.round(v))} formatTooltipValue={(v) => count(Math.round(v))} />
    </ChartFrame>
  );
}

export function WorkspacePage() {
  const ws = useCurrentWorkspace();
  const { preset, period, setPreset } = usePeriodState();
  const q = useAnalysis(ws.slug, period);
  const datasets = useDatasets(ws.slug);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const a = q.data;
  const stale = q.isFetching && !q.isLoading;
  const periodLabel = presetLabel(preset);
  const agentDataset = (datasets.data?.items ?? []).filter((d) => d.kind === 'agent_runs').sort((x, y) => y.record_count - x.record_count)[0];
  const recordsHref = (params: Record<string, string>) => (agentDataset ? `/datasets/${agentDataset.id}${qs({ ...params, from: period.from, to: period.to })}` : null);

  const baseline = useMutation({
    // Sends the median shown in the table (for the selected period), so the saved value matches the label.
    mutationFn: (category: string) => {
      const m = q.data?.analysis.comparison.find((r) => r.task_category === category)?.direct_median_minutes;
      return api.post<{ minutes: number }>(`/workspaces/${ws.slug}/assumptions/baseline`, m != null ? { category, minutes: Math.round(m * 10) / 10, from_median: true } : { category });
    },
    onSuccess: async (r, category) => {
      await Promise.all(ANALYSIS_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      toast.success(`Baseline for ${category} set to ${minutes(r.minutes)}`, { description: 'The median of its direct tasks. You can change it on the ROI assumptions page.' });
    },
    onError: (e) => toast.error('Baseline not set', (e as Error).message),
  });

  const provenance = a
    ? `${ws.name} ROI assumptions${a.provenance.assumptions_updated_at ? `, saved ${relativeTime(a.provenance.assumptions_updated_at)}` : ''}`
    : undefined;
  const noData = datasets.data && datasets.data.items.length === 0;
  const t = a?.analysis.totals;

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Overview', to: '/' }]}
        title={ws.name}
        actions={
          <>
            <Button icon={<SlidersHorizontal />} onClick={() => navigate(`/w/${ws.slug}/assumptions`)}>
              ROI assumptions
            </Button>
            <Button variant="primary" icon={<Plus />} onClick={() => navigate(`/datasets/new?workspace=${ws.slug}`)}>
              Add dataset
            </Button>
          </>
        }
        meta={
          <>
            <MetaItem icon={<CalendarDays aria-hidden />}>
              {periodLabel} · {fmtPeriod(period)}
            </MetaItem>
            {a && (
              <>
                <MetaItem icon={<Database aria-hidden />}>
                  <span data-testid="period-counts">
                    {plural(a.data.period_agent_runs, 'agent run')} · {plural(a.data.period_direct_tasks, 'direct task')} in the period
                  </span>
                </MetaItem>
                <MetaItem icon={<Clock aria-hidden />}>Data through {fmtDate(a.data.last_record_at)}</MetaItem>
                <MetaItem>
                  <Link to={`/datasets?workspace=${ws.slug}`}>{plural(datasets.data?.items.length ?? 0, 'dataset')}</Link>
                </MetaItem>
              </>
            )}
          </>
        }
      />
      {ws.description && (
        <p className="muted page-lede" style={{ maxWidth: 860 }}>
          {ws.description}
        </p>
      )}
      <div className="toolbar" role="group" aria-label="Period">
        <PeriodPicker preset={preset} period={period} onChange={setPreset} />
      </div>

      {q.error && !a ? (
        <ErrorState title="Couldn't compute this analysis. Retry, or try a shorter period." error={q.error} onRetry={() => q.refetch()} />
      ) : noData ? (
        <EmptyState
          title="No data in this workspace yet"
          actions={
            <Button variant="primary" icon={<Plus />} onClick={() => navigate(`/datasets/new?workspace=${ws.slug}`)}>
              Add dataset
            </Button>
          }
        >
          Add an agent runs dataset to measure ROI, usage and reliability. Add a direct tasks dataset with the same task categories to see whether the agent beats doing the work
          directly.
        </EmptyState>
      ) : (
        <>
          <KpiStrip
            items={buildKpis(t, a?.previous_totals, a?.analysis.usefulness, period, {
              preset,
              provenance,
              recordsHref: recordsHref({}),
              issuesHref: recordsHref({ issue: 'missing_baseline' }),
              prevUsefulShare: a?.previous_usefulness.share,
              verdictsHref: '#usefulness',
            })}
            loading={q.isLoading}
          />
          {q.isLoading || !a || !t ? (
            <>
              <Skeleton height={260} />
              <TableSkeleton rows={4} cols={7} />
            </>
          ) : (
            <>
              {a.analysis.warnings.length > 0 && (
                <Banner
                  tone="warning"
                  title={`${plural(a.analysis.warnings.length, 'data issue')} ${a.analysis.warnings.length === 1 ? 'affects' : 'affect'} these numbers`}
                  actions={
                    <Button size="sm" onClick={() => navigate(`/w/${ws.slug}/assumptions`)}>
                      Fix in ROI assumptions
                    </Button>
                  }
                >
                  <ul className="plain-list">
                    {a.analysis.warnings.slice(0, 4).map((w) => (
                      <li key={`${w.code}-${w.subject}`}>{w.message}</li>
                    ))}
                  </ul>
                </Banner>
              )}

              <Question id="roi" n={1} question="Do agents pay for themselves?" answer={roiAnswer(t, periodLabel)}>
                {a.trend.buckets.length > 0 && <TrendSection trend={a.trend} stale={stale} periodLabel={periodLabel} />}
              </Question>

              <Question id="usage" n={2} question="How much are agents used, and for what?" answer={usageAnswer(a.analysis, a.previous_totals, period)}>
                {a.trend.buckets.length > 0 && <RunsTrend trend={a.trend} stale={stale} />}
                <BreakdownTable
                  title="By task category"
                  description="Runs, value and cost per category. Platform cost is only in the totals."
                  rows={a.analysis.by_category}
                  keyHeader="Task category"
                  total={t}
                  drill={(r) => recordsHref({ category: r.key })}
                />
              </Question>

              <Question id="reliability" n={3} question="How reliable are they?" answer={reliabilityAnswer(a.analysis)}>
                <ChartFrame
                  title="Success rate by task category"
                  description={`Share of agent runs that succeeded. Each failure adds ${minutes(a.params.failure_rework_minutes)} of rework unless the record says otherwise.`}
                  height={Math.max(120, a.analysis.by_category.length * 34)}
                  stale={stale}
                  table={
                    <DataTable
                      caption="Reliability by category"
                      rows={a.analysis.by_category}
                      rowKey={(r) => r.key}
                      columns={[
                        { key: 'k', header: 'Task category', cell: (r) => r.key },
                        { key: 'n', header: 'Runs', numeric: true, cell: (r) => count(r.runs) },
                        { key: 's', header: 'Success', numeric: true, cell: (r) => pct(r.success_rate, 0) },
                        { key: 'p', header: 'Partial', numeric: true, cell: (r) => count(r.partials) },
                        { key: 'f', header: 'Failed', numeric: true, cell: (r) => count(r.failures) },
                        { key: 'rw', header: 'Rework cost', numeric: true, cell: (r) => moneyFull(r.rework_cost_usd) },
                      ]}
                    />
                  }
                >
                  <HBarChart
                    data={[...a.analysis.by_category]
                      .sort((x, y) => (y.success_rate ?? 0) - (x.success_rate ?? 0))
                      .map((c) => ({
                        label: c.key,
                        value: c.success_rate,
                        display: `${pct(c.success_rate, 0)} · ${plural(c.failures, 'failure')}`,
                        tooltip: [
                          { label: 'Runs', value: count(c.runs) },
                          { label: 'Failed', value: count(c.failures) },
                          { label: 'Rework cost', value: moneyFull(c.rework_cost_usd) },
                        ],
                      }))}
                    format={(v) => pct(v, 0)}
                    tooltipLabel="Success rate"
                  />
                </ChartFrame>
              </Question>

              <Question id="usefulness" n={4} question="Is an agent better than doing the task directly in the software?" answer={usefulnessAnswer(a.analysis.comparison, a.analysis.usefulness)}>
                {a.analysis.comparison.length ? (
                  <>
                    <section className="section">
                      <div className="verdict-rules" aria-label="How verdicts are decided">
                        {VERDICT_RULES.map((r) => (
                          <div key={r.verdict} className="verdict-rules__item">
                            <VerdictChip verdict={r.verdict} />
                            <span className="caption muted">{r.rule}</span>
                          </div>
                        ))}
                      </div>
                      <UsefulnessTable
                        rows={a.analysis.comparison}
                        onUseBaseline={(c) => baseline.mutate(c)}
                        pendingCategory={baseline.isPending ? (baseline.variables ?? null) : null}
                      />
                    </section>
                    <SavingsChart rows={a.analysis.comparison} stale={stale} reworkMinutes={a.params.failure_rework_minutes} />
                  </>
                ) : (
                  <EmptyState
                    title="Nothing to compare yet"
                    actions={
                      <Button icon={<Plus />} onClick={() => navigate(`/datasets/new?workspace=${ws.slug}&kind=direct_tasks`)}>
                        Add a direct tasks dataset
                      </Button>
                    }
                  >
                    Record how long people take to do the same task categories directly in the software, and this section compares the two.
                  </EmptyState>
                )}
              </Question>

              <p className="caption subtle provenance">
                Computed from {plural(a.data.period_agent_runs, 'agent run')} and {plural(a.data.period_direct_tasks, 'direct task')} in {fmtPeriod(period)} with the {ws.name} ROI
                assumptions{a.provenance.assumptions_updated_at ? ` (saved ${fmtDate(a.provenance.assumptions_updated_at)})` : ''}, layered on the org defaults. The sample datasets
                are generated for demonstration.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
