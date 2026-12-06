import { useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { useReference } from '../api/queries';
import type { Reference } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { ChartFrame, GroupedHBarChart, HBarChart, Legend, LinesChart, useChartColors } from '../components/charts/Charts';
import { count, money, num } from '../lib/format';
import { Tabs, TabsContent, TabsList } from '../ui/controls';
import { DataTable, ErrorState, Skeleton } from '../ui/display';

function Source({ refData, id, note }: { refData: Reference; id: string; note?: string }) {
  const s = refData.sources.find((x) => x.id === id);
  if (!s) return null;
  return (
    <p className="source" data-testid={`source-${id}`}>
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

/** "< 4 min" -> "under 4 min", "4 h +" -> "over 4 h", for use in a sentence. */
function bucketPhrase(b: string | undefined) {
  if (!b) return '';
  const t = b.trim();
  if (t.startsWith('<')) return `under ${t.slice(1).trim()}`;
  if (t.endsWith('+')) return `over ${t.slice(0, -1).trim()}`;
  return t;
}

function Answer({ question, children }: { question: string; children: string }) {
  return (
    <header className="question__head question__head--plain">
      <div>
        <h2 className="question__title">{question}</h2>
        <p className="question__answer">{children}</p>
      </div>
    </header>
  );
}

const TABS = [
  { value: 'aei', label: 'Anthropic Economic Index' },
  { value: 'metr', label: 'METR task length' },
  { value: 'exgentic', label: 'Exgentic agent traces' },
];

export function BenchmarksPage() {
  const q = useReference();
  const colors = useChartColors();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((t) => t.value === sp.get('tab')) ? sp.get('tab')! : 'aei';
  const d = q.data;
  const series = [colors.c1, colors.c2, colors.c3, colors.c4];
  const modelKeys = d ? Object.keys(d.task_length_success[0] ?? {}).filter((k) => k !== 'bucket' && k !== 'order') : [];
  const agent = d?.channels.find((c) => c.channel === 'agent');
  const direct = d?.channels.find((c) => c.channel === 'direct');
  const buckets = d ? [...d.task_length_success].sort((a, b) => a.order - b.order) : [];
  const best = (r: Reference['task_length_success'][number] | undefined) => (r ? Math.max(...modelKeys.map((k) => Number(r[k]))) : 0);
  const work = d ? [...d.workloads].sort((a, b) => b.cost_usd - a.cost_usd) : [];

  return (
    <div className="page">
      <PageHeader title="Benchmarks" meta={<span>What three public datasets say about agents versus people working directly. Reference only: they never change your numbers.</span>} />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading || !d ? (
        <>
          <Skeleton height={200} />
          <Skeleton height={320} />
        </>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setSp(v === 'aei' ? {} : { tab: v }, { replace: true })}>
          <TabsList ariaLabel="Benchmark dataset" tabs={TABS} />

          <TabsContent value="aei" className="tabs__panel stack-lg">
            {agent && direct && (
              <Answer question="Do people delegate more to agents than they do working directly?">
                {`Yes. Through an agent (API), ${pctFmt(agent.automation_pct)} of tasks are fully automated, against ${pctFmt(direct.automation_pct)} when people work directly in a chat tool, and tasks finish ${xFmt(agent.speedup_x)} faster (${xFmt(direct.speedup_x)} directly).`}
              </Answer>
            )}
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
            <section className="section" aria-labelledby="bm-occ">
              <div className="section__titles">
                <h2 id="bm-occ">By occupation</h2>
                <p className="section__desc">Share of AI usage, automation and speed-up by occupational group, to judge whether a team’s assumed speed-up is plausible.</p>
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
            </section>
            <Source refData={d} id="aei" note="global, May 2026" />
          </TabsContent>

          <TabsContent value="metr" className="tabs__panel stack-lg">
            <Answer question="How does agent success change with the length of the task?">
              {`Agents succeed on up to ${pctFmt(best(buckets[0]))} of tasks that take a person ${bucketPhrase(buckets[0]?.bucket)}, but at best ${pctFmt(best(buckets[buckets.length - 1]))} of tasks that take ${bucketPhrase(buckets[buckets.length - 1]?.bucket)}. Long tasks need more review and rework.`}
            </Answer>
            <ChartFrame
              title="Agent success by human task length"
              description="Share of tasks completed successfully, by how long the task takes a skilled person. Success drops on long tasks: set the value of partial results and rework minutes accordingly."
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
            <Source refData={d} id="metr" note="time-horizon runs against timed human baselines" />
          </TabsContent>

          <TabsContent value="exgentic" className="tabs__panel stack-lg">
            <Answer question="What does an agent session cost?">
              {`A median agent session costs between ${money(work[work.length - 1]?.cost_usd ?? 0, { precise: true })} and ${money(work[0]?.cost_usd ?? 0, { precise: true })}, depending on the workload; ${work[0]?.workload ?? ''} is the most expensive.`}
            </Answer>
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
            <Source refData={d} id="exgentic" note="1,781 OpenTelemetry agent traces" />
          </TabsContent>
          <p className="caption subtle" style={{ marginTop: 32 }}>{d._about}</p>
        </Tabs>
      )}
    </div>
  );
}
