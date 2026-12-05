import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Wand2 } from 'lucide-react';
import { useAnalysisInputs, useWorkspaces, useReference } from '../api/queries';
import type { Reference } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { ChartFrame, GroupedHBarChart, HBarChart, Legend, LinesChart, useChartColors } from '../components/charts/Charts';
import { resolvePeriod } from '../lib/period';
import { count, money, num } from '../lib/format';
import { Button, Field, Input, NumberInput, Select } from '../ui/controls';
import { DataTable, EmptyState, ErrorState, Skeleton } from '../ui/display';
import { Dialog } from '../ui/overlay';

function Source({ refData, id, note }: { refData: Reference; id: string; note?: string }) {
  const s = refData.sources.find((x) => x.id === id);
  if (!s) return null;
  return (
    <p className="source">
      Source:{' '}
      <a href={s.url} target="_blank" rel="noreferrer" className="split" style={{ gap: 4, display: 'inline-flex' }}>
        {s.name}
        <ExternalLink aria-hidden />
      </a>
      {note && <span> · {note}</span>}
    </p>
  );
}

const pctFmt = (v: number) => `${v.toFixed(1)}%`;
const xFmt = (v: number) => `${v.toFixed(1)}×`;

function BaselineDialog({ open, onOpenChange, minutes, context }: { open: boolean; onOpenChange: (v: boolean) => void; minutes: number; context: string }) {
  const ws = useWorkspaces();
  const editable = (ws.data?.items ?? []).filter((w) => (w.role === 'editor' || w.role === 'admin') && !w.archived_at);
  const [slug, setSlug] = useState<string>('');
  const [category, setCategory] = useState('');
  const [value, setValue] = useState<number | null>(minutes);
  const period = useMemo(() => resolvePeriod('90d'), []);
  const target = slug || editable[0]?.slug || '';
  const inputs = useAnalysisInputs(target, period);
  const categories = useMemo(() => [...new Set((inputs.data?.runs ?? []).map((r) => r.task_category))].sort(), [inputs.data]);
  const navigate = useNavigate();
  const go = () => {
    if (!target || !category.trim() || value === null) return;
    navigate(`/w/${target}/model?addBaseline=${encodeURIComponent(category.trim())}&minutes=${value}`);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Use as category baseline"
      description={`Pre-fills a baseline in the workspace's draft ROI model (${context}). Nothing is saved until you save the draft there.`}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!target || !category.trim() || value === null} onClick={go}>
            Open draft model
          </Button>
        </>
      }
    >
      {editable.length === 0 ? (
        <EmptyState title="No workspace you can edit">You need editor or admin access in a workspace to change its ROI model.</EmptyState>
      ) : (
        <>
          <Field label="Workspace" htmlFor="bl-ws">
            <Select id="bl-ws" value={target} onChange={setSlug} options={editable.map((w) => ({ value: w.slug, label: w.name }))} />
          </Field>
          <Field
            label="Task category"
            htmlFor="bl-cat"
            hint={categories.length ? `In this workspace: ${categories.join(', ')}` : 'Type the category exactly as it appears in your records.'}
          >
            <Input id="bl-cat" list="bl-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder={categories[0] ?? 'e.g. Policy question'} />
            <datalist id="bl-cats">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Human-only minutes per task" htmlFor="bl-min" hint="Benchmarks are averages across many tasks; adjust to what your team actually spends.">
            <NumberInput id="bl-min" unit="min" step={1} value={value} onChange={setValue} />
          </Field>
        </>
      )}
    </Dialog>
  );
}

export function BenchmarksPage() {
  const q = useReference();
  const workspaces = useWorkspaces();
  // Only people who can edit some workspace's model can use a benchmark as a baseline.
  const canUseBaseline = (workspaces.data?.items ?? []).some((w) => (w.role === 'editor' || w.role === 'admin') && !w.archived_at);
  const colors = useChartColors();
  const [helper, setHelper] = useState<{ minutes: number; context: string } | null>(null);
  const d = q.data;
  const series = [colors.c1, colors.c2, colors.c3, colors.c4];
  const modelKeys = d ? Object.keys(d.task_length_success[0] ?? {}).filter((k) => k !== 'bucket' && k !== 'order') : [];
  const agent = d?.channels.find((c) => c.channel === 'agent');
  const direct = d?.channels.find((c) => c.channel === 'direct');

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Example Corp' }]}
        title="Benchmarks"
        meta={<span>Public reference data to sanity-check your assumptions. Read-only; it never feeds analysis directly.</span>}
      />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading || !d ? (
        <>
          <Skeleton height={200} />
          <Skeleton height={320} />
        </>
      ) : (
        <>
          <section className="section" aria-labelledby="bm-channels">
            <div className="section__head">
              <div className="section__titles">
                <h2 id="bm-channels">Speed-up and automation by channel</h2>
                <p className="section__desc">
                  How long tasks take a person alone versus with AI, and how much of the work is fully delegated, for agents (API) versus people working directly in a chat tool.
                </p>
              </div>
              {agent && canUseBaseline && (
                <div className="section__actions">
                  <Button
                    icon={<Wand2 />}
                    onClick={() => setHelper({ minutes: agent.human_only_minutes, context: `${agent.label}: ${agent.human_only_minutes} human-only minutes` })}
                  >
                    Use as category baseline
                  </Button>
                </div>
              )}
            </div>
            <div className="grid-2">
              <DataTable
                caption="Channel benchmarks"
                rows={[
                  { k: 'Human-only time per task', f: (c: Reference['channels'][number]) => `${num(c.human_only_minutes, 1)} min` },
                  { k: 'Time with AI', f: (c: Reference['channels'][number]) => `${num(c.with_ai_minutes, 1)} min` },
                  { k: 'Speed-up', f: (c: Reference['channels'][number]) => xFmt(c.speedup_x) },
                  { k: 'Automation share', f: (c: Reference['channels'][number]) => pctFmt(c.automation_pct) },
                  { k: 'Data month', f: (c: Reference['channels'][number]) => c.month.slice(0, 7) },
                ]}
                rowKey={(r) => r.k}
                columns={[
                  { key: 'k', header: 'Metric', cell: (r) => r.k },
                  ...d.channels.map((c) => ({ key: c.channel, header: c.label, numeric: true, cell: (r: { f: (c: Reference['channels'][number]) => string }) => r.f(c) })),
                ]}
              />
              {agent && direct && (
                <ChartFrame
                  title="Collaboration patterns"
                  description="Share of conversations by interaction pattern."
                  height={6 * 44}
                  legend={
                    <Legend
                      items={[
                        { label: agent.label, color: colors.c1 },
                        { label: direct.label, color: colors.direct },
                      ]}
                    />
                  }
                  table={
                    <DataTable
                      caption="Collaboration patterns by channel"
                      rows={(['directive_pct', 'feedback_loop_pct', 'task_iteration_pct', 'learning_pct', 'validation_pct'] as const).map((k) => ({ k }))}
                      rowKey={(r) => r.k}
                      columns={[
                        { key: 'k', header: 'Pattern', cell: (r) => r.k.replace('_pct', '').replace('_', ' ') },
                        ...d.channels.map((c) => ({ key: c.channel, header: c.label, numeric: true, cell: (r: { k: keyof typeof c }) => pctFmt(c[r.k] as number) })),
                      ]}
                    />
                  }
                >
                  <GroupedHBarChart
                    data={(
                      [
                        ['Directive', 'directive_pct'],
                        ['Feedback loop', 'feedback_loop_pct'],
                        ['Task iteration', 'task_iteration_pct'],
                        ['Learning', 'learning_pct'],
                        ['Validation', 'validation_pct'],
                      ] as const
                    ).map(([label, k]) => ({ label, agent: agent[k], direct: direct[k] }))}
                    series={[
                      { key: 'agent', label: agent.label, color: colors.c1 },
                      { key: 'direct', label: direct.label, color: colors.direct },
                    ]}
                    format={pctFmt}
                  />
                </ChartFrame>
              )}
            </div>
            <Source refData={d} id="aei" note="global, May 2026" />
          </section>

          <section className="section" aria-labelledby="bm-occ">
            <div className="section__titles">
              <h2 id="bm-occ">By occupation</h2>
              <p className="section__desc">
                Share of AI usage, automation and speed-up by occupational group. Use it to judge whether your team's assumed speed-up is in a plausible range.
              </p>
            </div>
            <DataTable
              caption="Occupation benchmarks"
              rows={d.occupations}
              rowKey={(o) => o.occupation}
              initialSort={{ key: 'share_api', dir: 'desc' }}
              columns={[
                { key: 'occ', header: 'Occupation group', sticky: true, sortValue: (o) => o.occupation, cell: (o) => <span className="cell-main">{o.occupation}</span> },
                { key: 'share_api', header: 'Share · agent', numeric: true, sortValue: (o) => o.share_api, cell: (o) => pctFmt(o.share_api) },
                { key: 'share_chat', header: 'Share · direct', numeric: true, sortValue: (o) => o.share_chat, cell: (o) => pctFmt(o.share_chat) },
                { key: 'auto_api', header: 'Automation · agent', numeric: true, sortValue: (o) => o.automation_api, cell: (o) => pctFmt(o.automation_api) },
                { key: 'auto_chat', header: 'Automation · direct', numeric: true, sortValue: (o) => o.automation_chat, cell: (o) => pctFmt(o.automation_chat) },
                { key: 'sp_api', header: 'Speed-up · agent', numeric: true, sortValue: (o) => o.speedup_api, cell: (o) => xFmt(o.speedup_api) },
                { key: 'sp_chat', header: 'Speed-up · direct', numeric: true, sortValue: (o) => o.speedup_chat, cell: (o) => xFmt(o.speedup_chat) },
              ]}
            />
            <Source refData={d} id="aei" note="SOC major groups, May 2026" />
          </section>

          <section className="section" aria-labelledby="bm-work">
            <div className="stack-lg">
              <div className="section">
                <div className="section__titles">
                  <h2 id="bm-work">Agent session cost by workload</h2>
                  <p className="section__desc">Median per session across open agent traces. A reference for your token budget per run.</p>
                </div>
                <DataTable
                  caption="Workload benchmarks"
                  rows={d.workloads}
                  rowKey={(w) => w.workload}
                  initialSort={{ key: 'cost', dir: 'desc' }}
                  columns={[
                    { key: 'w', header: 'Workload', sticky: true, sortValue: (w) => w.workload, cell: (w) => <span className="cell-main">{w.workload}</span> },
                    { key: 'sessions', header: 'Sessions', numeric: true, sortValue: (w) => w.sessions, cell: (w) => count(w.sessions) },
                    { key: 'tin', header: 'Tokens in', numeric: true, sortValue: (w) => w.tokens_in, cell: (w) => count(w.tokens_in) },
                    { key: 'tout', header: 'Tokens out', numeric: true, sortValue: (w) => w.tokens_out, cell: (w) => count(w.tokens_out) },
                    { key: 'calls', header: 'LLM calls', numeric: true, sortValue: (w) => w.llm_calls, cell: (w) => count(w.llm_calls) },
                    { key: 'cost', header: 'Cost', numeric: true, sortValue: (w) => w.cost_usd, cell: (w) => money(w.cost_usd, { precise: true }) },
                    { key: 'dur', header: 'Duration', numeric: true, sortValue: (w) => w.duration_s, cell: (w) => `${num(w.duration_s / 60, 1)} min` },
                  ]}
                />
              </div>
              <ChartFrame
                title="Cost per session"
                description="Median USD per agent session."
                height={d.workloads.length * 44}
                table={
                  <DataTable
                    caption="Cost per session"
                    rows={d.workloads}
                    rowKey={(w) => w.workload}
                    columns={[
                      { key: 'w', header: 'Workload', cell: (w) => w.workload },
                      { key: 'c', header: 'Cost', numeric: true, cell: (w) => money(w.cost_usd, { precise: true }) },
                    ]}
                  />
                }
              >
                <HBarChart
                  data={[...d.workloads].sort((a, b) => b.cost_usd - a.cost_usd).map((w) => ({ label: w.workload, value: w.cost_usd }))}
                  format={(v) => money(v, { precise: true })}
                  tooltipLabel="Median cost"
                />
              </ChartFrame>
            </div>
            <Source refData={d} id="exgentic" note="1,781 OpenTelemetry agent traces" />
          </section>

          <section className="section" aria-labelledby="bm-len">
            <ChartFrame
              title="Agent success by human task length"
              description="Share of tasks completed successfully, by how long the task takes a skilled person. Success drops on long tasks: weigh partial credit and rework accordingly."
              height={280}
              legend={<Legend items={modelKeys.map((k, i) => ({ label: k, color: series[i % series.length]!, kind: 'line' as const }))} />}
              table={
                <DataTable
                  caption="Success by task length"
                  rows={d.task_length_success}
                  rowKey={(r) => r.bucket}
                  columns={[
                    { key: 'b', header: 'Human task length', cell: (r) => r.bucket },
                    ...modelKeys.map((k) => ({ key: k, header: k, numeric: true, cell: (r: Reference['task_length_success'][number]) => pctFmt(Number(r[k])) })),
                  ]}
                />
              }
            >
              <LinesChart
                data={[...d.task_length_success].sort((a, b) => a.order - b.order)}
                xKey="bucket"
                series={modelKeys.map((k, i) => ({ key: k, label: k, color: series[i % series.length]! }))}
                formatX={(v) => v}
                formatY={(v) => `${v}%`}
                formatTooltipValue={pctFmt}
                tooltipTitle={(r) => `Tasks of ${String(r.bucket)}`}
                endLabels={false}
                yDomain={[0, 100]}
              />
            </ChartFrame>
            <Source refData={d} id="metr" note="time-horizon runs" />
          </section>

          <p className="caption subtle">{d._about}</p>
        </>
      )}
      {helper && <BaselineDialog open onOpenChange={(o) => !o && setHelper(null)} minutes={helper.minutes} context={helper.context} />}
    </div>
  );
}
