import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Database, Clock, SlidersHorizontal } from 'lucide-react';
import { useAnalysis, useDatasets } from '../api/queries';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { PeriodPicker } from '../components/PeriodPicker';
import { ModelSelector } from '../components/ModelSelector';
import { canEdit, useCurrentWorkspace } from '../components/WorkspaceLayout';
import { BreakdownTable, buildKpis, ComparisonTable, DataQualityPanel, TrendSection } from '../components/analysisBits';
import { useParamState, usePeriodState } from '../lib/urlState';
import { count, fmtDate, fmtPeriod, relativeTime } from '../lib/format';
import { presetLabel } from '../lib/period';
import { Button } from '../ui/controls';
import { EmptyState, ErrorState, KpiStrip, ModelChip, Skeleton, TableSkeleton } from '../ui/display';

export function AnalysisPage() {
  const ws = useCurrentWorkspace();
  const { preset, period, setPreset } = usePeriodState();
  const [modelVersion, setModelVersion] = useParamState('model', 'approved');
  const [scenario, setScenario] = useParamState('scenario', '');
  const q = useAnalysis(ws.slug, period, modelVersion, scenario || null);
  const datasets = useDatasets(ws.slug);
  const navigate = useNavigate();
  const a = q.data;
  const stale = q.isFetching && !q.isLoading;
  const noData = datasets.data && datasets.data.items.length === 0;

  return (
    <div className="page">
      <PageHeader
        crumbs={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: ws.name, to: `/w/${ws.slug}` },
        ]}
        title="Analysis"
        titleAddon={a && <ModelChip version={a.model_version} scenario={a.scenario?.name ?? null} />}
        actions={
          <Button icon={<SlidersHorizontal />} onClick={() => navigate(`/w/${ws.slug}/model`)}>
            {canEdit(ws) ? 'Edit ROI model' : 'View ROI model'}
          </Button>
        }
        meta={
          <>
            <MetaItem icon={<CalendarDays aria-hidden />}>
              {presetLabel(preset)} · {fmtPeriod(period)}
            </MetaItem>
            {a && (
              <>
                <MetaItem icon={<Database aria-hidden />}>
                  {count(a.data.agent_runs)} agent runs · {count(a.data.direct_tasks)} direct tasks
                </MetaItem>
                <MetaItem icon={<Clock aria-hidden />}>
                  Data through {fmtDate(a.data.last_record_at)} · updated {relativeTime(a.data.last_updated_at)}
                </MetaItem>
                {a.org_defaults_version !== null && <MetaItem>Org defaults v{a.org_defaults_version}</MetaItem>}
              </>
            )}
          </>
        }
      />
      <div className="toolbar" role="group" aria-label="Analysis filters">
        <PeriodPicker preset={preset} period={period} onChange={setPreset} />
        <span className="toolbar__spacer" />
        <ModelSelector
          slug={ws.slug}
          modelVersion={modelVersion}
          scenario={scenario}
          onModelVersion={(v) => setModelVersion(v)}
          onScenario={(v) => setScenario(v || null)}
        />
      </div>

      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}

      {noData ? (
        <EmptyState
          title="No data in this workspace yet"
          actions={
            canEdit(ws) && (
              <Button variant="primary" onClick={() => navigate(`/w/${ws.slug}/datasets?new=1`)}>
                Create a dataset
              </Button>
            )
          }
        >
          <div>Three steps to your first numbers:</div>
          <div className="steps">
            <span className="steps__item">
              <span className="steps__num">1</span>Create a dataset
            </span>
            <span>→</span>
            <span className="steps__item">
              <span className="steps__num">2</span>Map your agent logs
            </span>
            <span>→</span>
            <span className="steps__item">
              <span className="steps__num">3</span>Approve an ROI model
            </span>
          </div>
        </EmptyState>
      ) : a?.status === 'no_model' ? (
        <EmptyState
          title={modelVersion === 'approved' ? 'No approved ROI model yet' : 'This model version has no numbers'}
          actions={
            <>
              <Button variant="primary" onClick={() => setModelVersion('draft')}>
                Preview with the draft model
              </Button>
              <Button onClick={() => navigate(`/w/${ws.slug}/model`)}>Open ROI model</Button>
            </>
          }
        >
          Numbers on this page come from the workspace's approved ROI model, so leadership sees governed figures. A workspace admin can approve the current draft
          from the ROI model page.
        </EmptyState>
      ) : (
        <>
          <KpiStrip items={buildKpis(a?.analysis?.totals, a?.previous_totals, period)} loading={q.isLoading} />
          {q.isLoading || !a?.analysis ? (
            <>
              <Skeleton height={260} />
              <TableSkeleton rows={4} cols={9} />
            </>
          ) : (
            <>
              <TrendSection months={a.analysis.by_month} stale={stale} />
              <DataQualityPanel warnings={a.analysis.warnings} slug={ws.slug} excluded={a.analysis.excluded_count} canFix={canEdit(ws)} />
              <BreakdownTable
                title="By task category"
                description="Platform cost is shown only in the totals; category rows are before platform cost."
                rows={a.analysis.by_category}
                keyHeader="Task category"
                total={a.analysis.totals}
              />
              <section className="section">
                <div className="section__head">
                  <div className="section__titles">
                    <h2>Agent vs direct</h2>
                    <p className="section__desc">
                      For categories done both ways in this period: what a successful task costs and how much human time it takes. Based on {count(a.analysis.direct.tasks)} direct
                      tasks.
                    </p>
                  </div>
                </div>
                {a.analysis.comparison.length ? (
                  <ComparisonTable rows={a.analysis.comparison} />
                ) : (
                  <EmptyState title="No overlapping categories">
                    Upload a <Link to={`/w/${ws.slug}/datasets`}>direct tasks dataset</Link> with the same task categories as your agent runs to compare the two.
                  </EmptyState>
                )}
              </section>
              <BreakdownTable title="By model" description="Token cost differs by model; review and rework time follow the task category." rows={a.analysis.by_model} keyHeader="Model" total={a.analysis.totals} />
              <p className="caption subtle">
                Computed in {a.computed_ms} ms by the ROI engine from {a.model_version ? `model v${a.model_version.version}` : 'the selected model'}
                {a.scenario ? ` with the "${a.scenario.name}" scenario` : ''}. Seeded data is sample data generated for demonstration.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
