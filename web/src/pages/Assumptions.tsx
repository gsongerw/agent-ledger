import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Save, TriangleAlert } from 'lucide-react';
import { analyze, resolveParams, validateParams, DEFAULT_SCALARS, type ModelParams, type TokenPrice, type Totals } from '@agent-ledger/engine';
import { api } from '../api/client';
import { ANALYSIS_KEYS, useAnalysisInputs, useAssumptions } from '../api/queries';
import type { AssumptionsResponse } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { useCurrentWorkspace } from '../components/WorkspaceLayout';
import { resolvePeriod } from '../lib/period';
import { fmtPeriod, hours, minutes, money, moneyFull, ratio, relativeTime } from '../lib/format';
import { Button, NumberInput } from '../ui/controls';
import { Badge, ErrorState, Skeleton } from '../ui/display';
import { ConfirmDialog, InfoTip, Tooltip, useToast } from '../ui/overlay';

type ScalarKey = keyof typeof DEFAULT_SCALARS;

const SCALAR_META: Record<ScalarKey, { label: string; unit: string; step: number; max?: number; help: string }> = {
  default_review_minutes: { label: 'Review time per run', unit: 'min', step: 0.5, help: 'Minutes a person spends checking each agent run, when the record does not say.' },
  partial_credit: { label: 'Value of a partial result (0–1)', unit: 'of full', step: 0.05, max: 1, help: 'Share of the time saved that counts when a run only partly succeeds: 0.5 means half the baseline minutes.' },
  failure_rework_minutes: { label: 'Rework per failure', unit: 'min', step: 1, help: 'Extra minutes a person spends fixing or redoing the work when a run fails.' },
  platform_cost_monthly: { label: 'Platform cost', unit: '$/month', step: 100, help: 'Licences and infrastructure for this workspace per month, prorated by day.' },
};

function clean(p: ModelParams): ModelParams {
  const out: ModelParams = { ...p };
  for (const k of ['labour_rates', 'token_prices', 'category_baselines'] as const) {
    if (out[k] && Object.keys(out[k]!).length === 0) delete out[k];
  }
  for (const k of Object.keys(DEFAULT_SCALARS) as ScalarKey[]) if (out[k] === undefined) delete out[k];
  return out;
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section className="param-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="section__titles">
        <h2 id={`${id}-title`}>{title}</h2>
        <p className="section__desc">{description}</p>
      </div>
      {children}
    </section>
  );
}

function ResetButton({ label, onReset }: { label: string; onReset: () => void }) {
  return (
    <Tooltip content="Reset to the inherited value">
      <Button variant="ghost" size="sm" iconOnly icon={<RotateCcw />} aria-label={`Reset ${label}`} onClick={onReset} />
    </Tooltip>
  );
}

// ------------------------------------------------------------ Live preview
type Tone = 'pos' | 'neg' | 'subtle' | 'neutral';

function PreviewRow({ label, value, saved, format, tone, main }: { label: string; value: number | null; saved: number | null; format: (v: number | null) => string; tone: (d: number) => Tone; main?: boolean }) {
  const d = value !== null && saved !== null ? value - saved : null;
  const changed = d !== null && Math.abs(d) > 1e-6;
  return (
    <div className="preview__row">
      <span className="preview__label">{label}</span>
      <span className="preview__value">
        <span className={main ? 'preview__main' : undefined}>{format(value)}</span>
        <span className={`preview__delta ${changed ? tone(d!) : 'subtle'}`} data-testid={main ? 'preview-delta' : undefined}>
          {changed ? `${d! > 0 ? '+' : '−'}${format(Math.abs(d!)).replace(/^[−-]/, '')} vs saved` : 'No change'}
        </span>
      </span>
    </div>
  );
}

function LivePreview({ totals, saved, loading, periodLabel }: { totals: Totals | null; saved: Totals | null; loading: boolean; periodLabel: string }) {
  // Green for improvements. Cost changes stay neutral; red is reserved for a negative net.
  const netTone = (d: number): Tone => (totals && totals.net_usd < 0 ? 'neg' : d > 0 ? 'pos' : 'neutral');
  const upGood = (d: number): Tone => (d > 0 ? 'pos' : 'neutral');
  return (
    <aside className="panel" aria-label="Live impact preview" aria-live="polite">
      <div className="panel__head">
        <div>
          <div className="cell-main">Live impact</div>
          <div className="caption subtle">{periodLabel}</div>
        </div>
      </div>
      <div className="panel__body">
        {loading || !totals || !saved ? (
          <div className="stack-sm">
            <Skeleton height={28} />
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <div className="preview" data-testid="live-preview">
            <PreviewRow main label="Net value" value={totals.net_usd} saved={saved.net_usd} format={(v) => moneyFull(v)} tone={netTone} />
            <PreviewRow label="ROI" value={totals.roi_ratio} saved={saved.roi_ratio} format={(v) => ratio(v)} tone={upGood} />
            <PreviewRow label="Value" value={totals.value_usd} saved={saved.value_usd} format={(v) => money(v)} tone={upGood} />
            <PreviewRow label="Cost" value={totals.cost_usd} saved={saved.cost_usd} format={(v) => money(v)} tone={() => 'neutral'} />
            <PreviewRow label="Hours saved" value={totals.hours_saved} saved={saved.hours_saved} format={(v) => hours(v)} tone={upGood} />
          </div>
        )}
        <p className="caption subtle" style={{ marginTop: 12 }}>
          Recomputed in your browser by the same engine the server uses, as you type. Save applies the change to every page straight away.
        </p>
      </div>
    </aside>
  );
}

// --------------------------------------------------------------- Editor
function Editor({ data, params, setParams, highlight }: { data: AssumptionsResponse; params: ModelParams; setParams: (p: ModelParams) => void; highlight: string | null }) {
  const org = data.org_defaults;
  const issues = useMemo(() => new Map(validateParams(params).map((i) => [i.path, i.message])), [params]);
  const orgRate = (k: string) => org.labour_rates.find((r) => r.key === k)?.loaded_hourly_usd;
  const orgDefaultRate = orgRate('default') ?? 85;
  const orgPrice = (m: string): TokenPrice | undefined => {
    const p = org.token_prices.find((t) => t.model === m);
    return p ? { input: p.input, output: p.output, cached_input: p.cached_input } : undefined;
  };
  const setMap = (key: 'labour_rates' | 'category_baselines', k: string, v: number | null) => {
    const next: Record<string, number> = { ...(params[key] ?? {}) };
    if (v === null) delete next[k];
    else next[k] = v;
    setParams(clean({ ...params, [key]: next }));
  };
  const setPrice = (m: string, field: keyof TokenPrice, v: number | null) => {
    const prices = { ...(params.token_prices ?? {}) };
    const inherited = orgPrice(m) ?? { input: 0, output: 0, cached_input: 0 };
    const next = { ...(prices[m] ?? inherited), [field]: v ?? inherited[field] };
    if (JSON.stringify(next) === JSON.stringify(orgPrice(m))) delete prices[m];
    else prices[m] = next;
    setParams(clean({ ...params, token_prices: prices }));
  };
  const resetPrice = (m: string) => {
    const prices = { ...(params.token_prices ?? {}) };
    delete prices[m];
    setParams(clean({ ...params, token_prices: prices }));
  };
  const setScalar = (k: ScalarKey, v: number | null) => setParams(clean({ ...params, [k]: v ?? undefined }));

  const categories = data.categories.map((c) => c.name);
  const labourKeys = ['default', ...[...new Set([...categories, ...Object.keys(params.labour_rates ?? {})])].filter((k) => k !== 'default').sort((a, b) => a.localeCompare(b))];
  const priceModels = [...new Set([...data.models.map((m) => m.name), ...Object.keys(params.token_prices ?? {})])].sort();
  const baselineKeys = [...new Set([...categories, ...Object.keys(params.category_baselines ?? {})])].sort((a, b) => a.localeCompare(b));
  const cat = new Map(data.categories.map((c) => [c.name, c]));
  const hl = (id: string) => (highlight === id ? 'row-highlight' : undefined);

  return (
    <div>
      <Section
        id="baselines"
        title="Human baseline per task category"
        description={`Minutes a person needs to do the task without an agent. Runs with no baseline of their own use this; runs with neither earn no value. Counts are for the last 90 days (${fmtPeriod(data.period)}).`}
      >
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Baselines</caption>
            <thead>
              <tr>
                <th scope="col">Task category</th>
                <th scope="col" className="num">
                  Runs earning no value
                </th>
                <th scope="col" className="num">
                  Direct tasks · median
                </th>
                <th scope="col" className="num" style={{ width: 160 }}>
                  Baseline
                </th>
              </tr>
            </thead>
            <tbody>
              {baselineKeys.map((c) => {
                const own = params.category_baselines?.[c];
                const info = cat.get(c);
                const gaps = info?.agent_runs_without_record_baseline ?? 0;
                const median = info?.direct_median_minutes ?? null;
                return (
                  <tr key={c} id={`baseline-${c}`} className={hl(`baseline-${c}`)} data-testid={`baseline-row-${c}`}>
                    <td>{c}</td>
                    <td className="num">
                      {gaps > 0 && own === undefined ? (
                        <Badge tone="warning">
                          <TriangleAlert aria-hidden />
                          {gaps.toLocaleString('en-US')} earn no value
                        </Badge>
                      ) : (
                        <span className="subtle" title={gaps > 0 ? `${gaps.toLocaleString('en-US')} runs without a baseline of their own use this value` : undefined}>
                          —
                        </span>
                      )}
                    </td>
                    <td className="num">
                      {median !== null ? (
                        <span className="split" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          <span className="muted">
                            {(info?.direct_tasks ?? 0).toLocaleString('en-US')} · {minutes(median)}
                          </span>
                          {own !== median && (
                            <Button size="sm" variant="ghost" onClick={() => setMap('category_baselines', c, median)} aria-label={`Use ${minutes(median)} as the baseline for ${c}`}>
                              Use
                            </Button>
                          )}
                        </span>
                      ) : (
                        <span className="subtle">No direct tasks</span>
                      )}
                    </td>
                    <td className="num">
                      <NumberInput
                        size="sm"
                        width={128}
                        unit="min"
                        step={1}
                        value={own ?? null}
                        placeholder="None"
                        ariaLabel={`Baseline minutes for ${c}`}
                        invalid={issues.has(`category_baselines.${c}`)}
                        onChange={(v) => setMap('category_baselines', c, v)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="oversight" title="Review, rework and platform cost" description="How much human attention runs need, how partial results count, and the fixed monthly cost. Blank fields use the default shown.">
        <div className="param-grid">
          {(Object.keys(SCALAR_META) as ScalarKey[]).map((k) => {
            const m = SCALAR_META[k];
            const own = params[k];
            return (
              <div className="field" key={k}>
                <span className="split" style={{ justifyContent: 'space-between', minHeight: 28 }}>
                  <label className="field__label" htmlFor={`p-${k}`}>
                    <InfoTip label={m.label} text={m.help} />
                  </label>
                  {own !== undefined ? <ResetButton label={m.label.toLowerCase()} onReset={() => setScalar(k, null)} /> : <span className="inherit-tag">Default {DEFAULT_SCALARS[k]}</span>}
                </span>
                <NumberInput
                  id={`p-${k}`}
                  unit={m.unit}
                  step={m.step}
                  max={m.max}
                  value={own ?? null}
                  placeholder={String(DEFAULT_SCALARS[k])}
                  invalid={issues.has(k)}
                  onChange={(v) => setScalar(k, v)}
                />
                {issues.get(k) ? <span className="field__error">{issues.get(k)}</span> : <span className="field__hint">{m.help}</span>}
              </div>
            );
          })}
        </div>
      </Section>

      <Section id="labour" title="Hourly labour rates" description="Loaded cost per hour of the people whose time an agent saves or uses. Blank cells inherit the org default shown in grey.">
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Labour rates</caption>
            <thead>
              <tr>
                <th scope="col">Task category</th>
                <th scope="col" className="num" style={{ width: 160 }}>
                  Rate
                </th>
                <th scope="col" style={{ width: 44 }}>
                  <span className="sr-only">Reset</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {labourKeys.map((k) => {
                const own = params.labour_rates?.[k];
                const inherited = k === 'default' ? orgDefaultRate : (orgRate(k) ?? params.labour_rates?.default ?? orgDefaultRate);
                const label = k === 'default' ? 'Default (every other category)' : k;
                return (
                  <tr key={k} data-testid={`labour-row-${k}`}>
                    <td className={k === 'default' ? 'cell-main' : undefined}>{label}</td>
                    <td className="num">
                      <NumberInput
                        size="sm"
                        width={128}
                        unit="$/h"
                        step={1}
                        value={own ?? null}
                        placeholder={String(inherited)}
                        ariaLabel={`Labour rate for ${label}`}
                        invalid={issues.has(`labour_rates.${k}`)}
                        onChange={(v) => setMap('labour_rates', k, v)}
                      />
                    </td>
                    <td>{own !== undefined && <ResetButton label={`labour rate for ${label}`} onReset={() => setMap('labour_rates', k, null)} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="prices" title="Token prices" description="USD per million tokens for the models in this workspace’s data. Blank cells inherit the org default shown in grey.">
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Token prices</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col" className="num">
                  Input
                </th>
                <th scope="col" className="num">
                  Output
                </th>
                <th scope="col" className="num">
                  Cached input
                </th>
                <th scope="col" style={{ width: 44 }}>
                  <span className="sr-only">Reset</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {priceModels.map((m) => {
                const own = params.token_prices?.[m];
                const inherited = orgPrice(m);
                return (
                  <tr key={m} id={`price-${m}`} className={hl(`price-${m}`)} data-testid={`price-row-${m}`}>
                    <td>
                      <span className="split" style={{ gap: 6 }}>
                        <span className="mono">{m}</span>
                        {!inherited && !own && (
                          <Badge tone="warning">
                            <TriangleAlert aria-hidden />
                            No price
                          </Badge>
                        )}
                      </span>
                    </td>
                    {(['input', 'output', 'cached_input'] as const).map((f) => (
                      <td key={f} className="num">
                        <NumberInput
                          size="sm"
                          width={104}
                          step={0.05}
                          value={own?.[f] ?? null}
                          placeholder={inherited ? String(inherited[f]) : '0'}
                          ariaLabel={`${f === 'cached_input' ? 'Cached input' : f === 'input' ? 'Input' : 'Output'} price for ${m}`}
                          invalid={issues.has(`token_prices.${m}.${f}`)}
                          onChange={(v) => setPrice(m, f, v)}
                        />
                      </td>
                    ))}
                    <td>{own && <ResetButton label={`price for ${m}`} onReset={() => resetPrice(m)} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- Page
export function AssumptionsPage() {
  const ws = useCurrentWorkspace();
  const q = useAssumptions(ws.slug);
  const period = useMemo(() => resolvePeriod('90d'), []);
  const inputs = useAnalysisInputs(ws.slug, period);
  const [sp] = useSearchParams();
  const highlight = sp.get('addBaseline') ? `baseline-${sp.get('addBaseline')}` : sp.get('addPrice') ? `price-${sp.get('addPrice')}` : null;
  const [draft, setDraft] = useState<ModelParams | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const saved = q.data?.params ?? null;
  const params = draft ?? saved ?? {};
  const dirty = draft !== null && saved !== null && JSON.stringify(clean(draft)) !== JSON.stringify(clean(saved));
  const issues = validateParams(params);
  const deferred = useDeferredValue(params);

  useEffect(() => {
    if (highlight && q.data) document.getElementById(highlight)?.scrollIntoView({ block: 'center' });
  }, [highlight, q.data]);

  const preview = useMemo(() => {
    if (!q.data || !inputs.data) return null;
    return analyze(inputs.data.runs, inputs.data.direct, resolveParams(q.data.org_defaults, deferred), inputs.data.period).totals;
  }, [q.data, inputs.data, deferred]);
  const savedTotals = useMemo(() => {
    if (!q.data || !inputs.data) return null;
    return analyze(inputs.data.runs, inputs.data.direct, resolveParams(q.data.org_defaults, q.data.params), inputs.data.period).totals;
  }, [q.data, inputs.data]);

  const save = useMutation({
    mutationFn: () => api.put(`/workspaces/${ws.slug}/assumptions`, { params: clean(params) }),
    onSuccess: async () => {
      await Promise.all(ANALYSIS_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      setDraft(null);
      toast.success('ROI assumptions saved', { description: `Every ${ws.name} number now uses them.` });
    },
  });

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);

  return (
    <div className="page">
      <PageHeader
        docTitle={`ROI assumptions · ${ws.name}`}
        crumbs={[
          { label: 'Overview', to: '/' },
          { label: ws.name, to: `/w/${ws.slug}` },
        ]}
        title="ROI assumptions"
        titleAddon={dirty ? <Badge tone="warning">Unsaved changes</Badge> : undefined}
        actions={
          <>
            <Button disabled={!dirty} onClick={() => setDraft(null)}>
              Discard
            </Button>
            <Button variant="primary" icon={<Save />} disabled={!dirty || issues.length > 0} loading={save.isPending} onClick={() => save.mutate()} data-testid="save-assumptions">
              Save
            </Button>
          </>
        }
        meta={
          <>
            <MetaItem>One set for {ws.name}, layered on the org defaults</MetaItem>
            {q.data?.updated_at && <MetaItem>Saved {relativeTime(q.data.updated_at)}</MetaItem>}
          </>
        }
      />
      <p className="muted page-lede" style={{ maxWidth: 820 }}>
        These values turn the raw records into money and hours. Change a value to see its impact on the right; Save applies it to the{' '}
        <Link to={`/w/${ws.slug}`}>workspace analysis</Link> straight away.
      </p>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {save.error && <ErrorState error={save.error} title="Not saved" />}
      {q.data ? (
        <div className="assume-layout">
          <Editor data={q.data} params={params} setParams={(p) => setDraft(p)} highlight={highlight} />
          <div className="assume-layout__rail">
            <LivePreview totals={preview} saved={savedTotals} loading={inputs.isLoading} periodLabel={`Last 90 days · ${fmtPeriod(period)}`} />
          </div>
        </div>
      ) : (
        !q.error && <Skeleton height={400} />
      )}
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.reset?.()}
        title="Leave without saving?"
        description="Your changes to the ROI assumptions will be lost."
        confirmLabel="Leave without saving"
        onConfirm={() => blocker.proceed?.()}
      />
    </div>
  );
}
