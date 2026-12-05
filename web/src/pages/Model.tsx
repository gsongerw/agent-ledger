import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FilePlus2, GitCompare, RotateCcw, Save, Send, TriangleAlert, Undo2 } from 'lucide-react';
import { analyze, diffObjects, resolveParams, validateParams, DEFAULT_SCALARS, type ModelParams, type RoiParams, type TokenPrice, type Totals } from '@agent-ledger/engine';
import { api } from '../api/client';
import { keys, useAnalysisInputs, useMe, useModel } from '../api/queries';
import type { ModelResponse, ModelVersion } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { useCurrentWorkspace } from '../components/WorkspaceLayout';
import { ScenariosPanel } from '../components/ScenariosPanel';
import { resolvePeriod } from '../lib/period';
import { fmtDate, fmtPeriod, hours, money, moneyFull, plural, ratio, relativeTime } from '../lib/format';
import { Button, Field, NumberInput, Select, Tabs, TabsContent, TabsList, Textarea } from '../ui/controls';
import { Badge, Banner, DiffView, EmptyState, ErrorState, Skeleton, StatusChip } from '../ui/display';
import { ConfirmDialog, Dialog, InfoTip, Tooltip, useToast } from '../ui/overlay';

const SCALAR_META: Record<keyof typeof DEFAULT_SCALARS, { label: string; unit: string; step: number; max?: number; help: string }> = {
  default_review_minutes: { label: 'Review time per run', unit: 'min', step: 0.5, help: 'Human oversight minutes per agent run when a record has no review time.' },
  partial_credit: { label: 'Partial credit', unit: '× value', step: 0.05, max: 1, help: 'Share of the human-time value credited when a run is only partly successful (0–1).' },
  failure_rework_minutes: { label: 'Rework after a failure', unit: 'min', step: 1, help: 'Extra human minutes spent fixing or redoing the work when a run fails.' },
  platform_cost_monthly: {
    label: 'Platform cost',
    unit: '$/month',
    step: 100,
    help: 'Licences and infrastructure allocated to this workspace per calendar month, prorated by days.',
  },
  adoption_multiplier: {
    label: 'Adoption multiplier',
    unit: '× volume',
    step: 0.1,
    help: 'Projection lever that scales run volume (value, variable cost and hours). Keep at 1 for actuals.',
  },
};

export function pathLabel(path: string): string {
  const [head, ...rest] = path.replace(/^params\./, '').split('.');
  const tail = rest.join('.');
  switch (head) {
    case 'labour_rates':
      return `Labour rate · ${tail === 'default' ? 'Default' : tail}`;
    case 'token_prices': {
      const field = rest[rest.length - 1];
      const model = rest.slice(0, -1).join('.');
      return `Token price · ${model} · ${field === 'cached_input' ? 'cached input' : field}`;
    }
    case 'category_baselines':
      return `Baseline · ${tail}`;
    default:
      return SCALAR_META[head as keyof typeof DEFAULT_SCALARS]?.label ?? path;
  }
}

/** Removes empty maps so stored params stay minimal. */
function clean(p: ModelParams): ModelParams {
  const out: ModelParams = { ...p };
  for (const k of ['labour_rates', 'token_prices', 'category_baselines'] as const) {
    if (out[k] && Object.keys(out[k]!).length === 0) delete out[k];
  }
  for (const k of Object.keys(DEFAULT_SCALARS) as (keyof typeof DEFAULT_SCALARS)[]) if (out[k] === undefined) delete out[k];
  return out;
}

function Section({ id, title, description, children, aside }: { id: string; title: string; description: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="param-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="section__head">
        <div className="section__titles">
          <h2 id={`${id}-title`}>{title}</h2>
          <p className="section__desc">{description}</p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function OverrideCell({ overridden, onReset, label, disabled }: { overridden: boolean; onReset: () => void; label: string; disabled: boolean }) {
  if (!overridden) return <span className="inherit-tag">Inherited</span>;
  return (
    <span className="split" style={{ gap: 4, justifyContent: 'flex-end' }}>
      <Badge tone="accent">Override</Badge>
      {!disabled && (
        <Tooltip content="Reset to the inherited value">
          <Button variant="ghost" size="sm" iconOnly icon={<RotateCcw />} aria-label={`Reset ${label}`} onClick={onReset} />
        </Tooltip>
      )}
    </span>
  );
}

// ------------------------------------------------------------ Live preview
function deltaText(value: number | null, base: number | null, format: (v: number | null) => string, goodWhen: 'up' | 'down') {
  const d = value !== null && base !== null ? value - base : null;
  const changed = d !== null && Math.abs(d) > 1e-6;
  const good = d !== null && (goodWhen === 'up' ? d > 0 : d < 0);
  return { changed, cls: changed ? (good ? 'pos' : 'neg') : 'subtle', text: changed ? `${d! > 0 ? '+' : '−'}${format(Math.abs(d!)).replace(/^-/, '')}` : '' };
}

function PreviewRow({
  label,
  value,
  base,
  saved,
  format,
  goodWhen = 'up',
  main,
}: {
  label: ReactNode;
  value: number | null;
  base: number | null;
  /** The draft as last saved: when given, a second delta shows what the unsaved edits change. */
  saved?: number | null;
  format: (v: number | null) => string;
  goodWhen?: 'up' | 'down';
  main?: boolean;
}) {
  const vsApproved = deltaText(value, base, format, goodWhen);
  const vsSaved = saved !== undefined ? deltaText(value, saved, format, goodWhen) : null;
  return (
    <div className="preview__row">
      <span className="preview__label">{label}</span>
      <span className="preview__value">
        <span className={main ? 'preview__main' : undefined}>{format(value)}</span>
        <span className={`preview__delta ${vsApproved.cls}`} data-testid={main ? 'preview-delta' : undefined}>
          {base === null ? 'No approved version' : vsApproved.changed ? `${vsApproved.text} vs approved` : 'No change vs approved'}
        </span>
        {vsSaved?.changed && (
          <span className={`preview__delta preview__delta--edits ${vsSaved.cls}`} data-testid={main ? 'preview-edits-delta' : undefined}>
            {vsSaved.text} from your edits
          </span>
        )}
      </span>
    </div>
  );
}

function LivePreview({
  totals,
  base,
  saved,
  loading,
  periodLabel,
  hasApproved,
}: {
  totals: Totals | null;
  base: Totals | null;
  saved: Totals | null;
  loading: boolean;
  periodLabel: string;
  hasApproved: boolean;
}) {
  const sv = <K extends keyof Totals>(k: K) => (saved ? (saved[k] as number | null) : undefined);
  return (
    <aside className="panel" aria-label="Live impact preview" aria-live="polite">
      <div className="panel__head">
        <div>
          <div className="cell-main">Live impact preview</div>
          <div className="caption subtle">{periodLabel}</div>
        </div>
      </div>
      <div className="panel__body">
        {loading || !totals ? (
          <div className="stack-sm">
            <Skeleton height={28} />
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <div className="preview" data-testid="live-preview">
            <PreviewRow main label="Net value" value={totals.net_usd} base={base?.net_usd ?? null} saved={sv('net_usd')} format={(v) => moneyFull(v)} />
            <PreviewRow label="ROI" value={totals.roi_ratio} base={base?.roi_ratio ?? null} saved={sv('roi_ratio')} format={(v) => ratio(v)} />
            <PreviewRow label="Value" value={totals.value_usd} base={base?.value_usd ?? null} saved={sv('value_usd')} format={(v) => money(v)} />
            <PreviewRow label="Cost" value={totals.cost_usd} base={base?.cost_usd ?? null} saved={sv('cost_usd')} format={(v) => money(v)} goodWhen="down" />
            <PreviewRow label="Hours saved" value={totals.hours_saved} base={base?.hours_saved ?? null} saved={sv('hours_saved')} format={(v) => hours(v)} />
          </div>
        )}
        <p className="caption subtle" style={{ marginTop: 12 }}>
          {hasApproved
            ? `Recomputed in your browser by the same ROI engine the server uses, as you type. Deltas compare with the approved version${saved ? ', and with the draft as last saved' : ''}.`
            : 'No approved version yet, so deltas compare with nothing. Recomputed in your browser as you type.'}
        </p>
      </div>
    </aside>
  );
}

// ------------------------------------------------------------- Diff dialog
/** Resolved-parameter diff computed in the browser, so it includes unsaved edits. */
export function resolvedDiff(data: ModelResponse, base: ModelParams, next: ModelParams) {
  return diffObjects(resolveParams(data.org_defaults, base) as unknown as Record<string, unknown>, resolveParams(data.org_defaults, next) as unknown as Record<string, unknown>);
}

function DiffDialog({
  open,
  onOpenChange,
  data,
  version,
  against,
  params,
  dirty,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  data: ModelResponse;
  version: ModelVersion;
  against: ModelVersion;
  params: ModelParams;
  dirty: boolean;
}) {
  const changes = useMemo(() => (open ? resolvedDiff(data, against.params, params) : []), [open, data, against, params]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={`v${version.version}${dirty ? ' (with unsaved edits)' : ''} vs approved v${against.version}`}
      description="Resolved parameters side by side. Inherited org defaults are included, so only real differences show."
    >
      <div data-testid="diff-view">
        <DiffView
          changes={changes}
          beforeLabel={`v${against.version} (approved)`}
          afterLabel={`v${version.version}${dirty ? ' (unsaved)' : ` (${version.status})`}`}
          pathLabel={pathLabel}
        />
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------- Approval dialogs
function RequestApprovalDialog({
  open,
  onOpenChange,
  data,
  version,
  meId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  data: ModelResponse;
  version: ModelVersion;
  meId: string | undefined;
  onDone: (v: ModelVersion) => void;
}) {
  const contributors = new Set([version.created_by?.id, ...version.edited_by.map((u) => u.id)].filter(Boolean));
  const eligible = data.approvers.filter((a) => a.id !== meId && (a.org_admin || !contributors.has(a.id)));
  const [approver, setApprover] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) {
      setApprover(eligible.find((a) => !a.org_admin)?.id ?? eligible[0]?.id ?? '');
      setNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const m = useMutation({
    mutationFn: () => api.post<ModelVersion>(`/model-versions/${version.id}/submit`, { approver_id: approver, note }),
    onSuccess: (v) => onDone(v),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Request approval of draft v${version.version}`}
      description="The approver sees it on their Overview and in the sidebar. Editing the draft afterwards withdraws the request."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" icon={<Send />} disabled={!approver} loading={m.isPending} onClick={() => m.mutate()}>
            Request approval
          </Button>
        </>
      }
    >
      {m.error && <ErrorState error={m.error} title="Request not sent" />}
      {eligible.length === 0 ? (
        <Banner tone="warning" title="No eligible approver">
          Everyone who can approve worked on this draft. Ask an org admin to review it.
        </Banner>
      ) : (
        <Field label="Approver" htmlFor="approver" hint="Workspace admins and org admins who did not work on this draft.">
          <Select
            id="approver"
            value={approver}
            onChange={setApprover}
            options={eligible.map((a) => ({ value: a.id, label: a.name, meta: a.org_admin ? 'Org admin' : 'Workspace admin' }))}
          />
        </Field>
      )}
      <Field label="Note for the approver" htmlFor="submit-note" hint="Optional: what changed and why.">
        <Textarea id="submit-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Raised review time to match the Q3 audit sample." />
      </Field>
    </Dialog>
  );
}

function ApproveDialog({
  open,
  onOpenChange,
  data,
  version,
  approved,
  wsName,
  impact,
  onApprove,
  loading,
  error,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  data: ModelResponse;
  version: ModelVersion;
  approved: ModelVersion | undefined;
  wsName: string;
  impact: { next: Totals | null; current: Totals | null };
  onApprove: (note: string) => void;
  loading: boolean;
  error: unknown;
}) {
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) setNote('');
  }, [open]);
  const changes = useMemo(() => (open && approved ? resolvedDiff(data, approved.params, version.params) : []), [open, data, approved, version]);
  const n = impact.next;
  const c = impact.current;
  const delta = n && c ? n.net_usd - c.net_usd : null;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={`Approve v${version.version} of the ${wsName} ROI model?`}
      description={
        approved
          ? `v${approved.version} will be superseded, and the Analysis and Overview pages will use v${version.version} from now on.`
          : `The Analysis and Overview pages will use v${version.version} from now on.`
      }
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" icon={<CheckCircle2 />} disabled={!note.trim()} loading={loading} onClick={() => onApprove(note.trim())}>
            Approve v{version.version}
          </Button>
        </>
      }
    >
      {!!error && <ErrorState error={error} title="Not approved" />}
      {version.awaiting_approval && version.submitted_by && (
        <p className="muted">
          Requested by {version.submitted_by.name} {relativeTime(version.submitted_at)}
          {version.submit_note ? `: "${version.submit_note}"` : '.'}
        </p>
      )}
      <section className="stack-sm" aria-label="Impact">
        <h3 className="field__label">Impact on the last 90 days</h3>
        {n ? (
          <div className="impact-grid" data-testid="approve-impact">
            <span>Net value</span>
            <span className="tnum">{moneyFull(n.net_usd)}</span>
            <span className={delta === null ? 'subtle' : delta >= 0 ? 'pos tnum' : 'neg tnum'}>
              {delta === null ? 'No approved version to compare' : `${delta >= 0 ? '+' : '−'}${moneyFull(Math.abs(delta))} vs v${approved?.version}`}
            </span>
            <span>ROI</span>
            <span className="tnum">{ratio(n.roi_ratio)}</span>
            <span className="subtle tnum">{c ? `was ${ratio(c.roi_ratio)}` : ''}</span>
            <span>Hours saved</span>
            <span className="tnum">{hours(n.hours_saved)}</span>
            <span className="subtle tnum">{c ? `was ${hours(c.hours_saved)}` : ''}</span>
          </div>
        ) : (
          <Skeleton height={60} />
        )}
      </section>
      {approved && (
        <section className="stack-sm" aria-label="Changes">
          <h3 className="field__label">Changes vs approved v{approved.version}</h3>
          <DiffView changes={changes} beforeLabel={`v${approved.version}`} afterLabel={`v${version.version}`} pathLabel={pathLabel} />
        </section>
      )}
      <Field label="Approval note" htmlFor="approve-note" hint="Required. Recorded in the activity log with the approval.">
        <Textarea id="approve-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you checked and why these numbers are OK." />
      </Field>
    </Dialog>
  );
}

// --------------------------------------------------------- Parameter editor
interface EditorProps {
  params: ModelParams;
  setParams: (p: ModelParams) => void;
  data: ModelResponse;
  readOnly: boolean;
  categories: string[];
  models: string[];
  baselineGaps: Map<string, number>;
  highlight: string | null;
}

function ParamEditor({ params, setParams, data, readOnly, categories, models, baselineGaps, highlight }: EditorProps) {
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
    const cur = prices[m] ?? inherited;
    const next = { ...cur, [field]: v ?? inherited[field] };
    if (JSON.stringify(next) === JSON.stringify(orgPrice(m))) delete prices[m];
    else prices[m] = next;
    setParams(clean({ ...params, token_prices: prices }));
  };
  const resetPrice = (m: string) => {
    const prices = { ...(params.token_prices ?? {}) };
    delete prices[m];
    setParams(clean({ ...params, token_prices: prices }));
  };
  const setScalar = (k: keyof typeof DEFAULT_SCALARS, v: number | null) => setParams(clean({ ...params, [k]: v ?? undefined }));

  // Only categories this workspace actually has (plus overrides); other org rates stay out of the way.
  const labourKeys = ['default', ...[...new Set([...categories, ...Object.keys(params.labour_rates ?? {})])].filter((k) => k !== 'default').sort((a, b) => a.localeCompare(b))];
  const otherOrgRates = org.labour_rates.filter((r) => r.key !== 'default' && !labourKeys.includes(r.key)).length;
  const priceModels = [...new Set([...models, ...Object.keys(params.token_prices ?? {})])].sort();
  const otherOrgPriced = org.token_prices.filter((p) => !priceModels.includes(p.model)).length;
  const baselineKeys = [...new Set([...categories, ...Object.keys(params.category_baselines ?? {})])].sort();
  const hl = (id: string) => (highlight === id ? { boxShadow: 'inset 3px 0 0 var(--accent)', background: 'var(--accent-subtle)' } : undefined);

  return (
    <div>
      <Section
        id="labour"
        title="Labour rates"
        description={`Loaded cost per hour of the people whose time an agent saves or spends, for the categories in this workspace's data. Blank cells inherit the org default${otherOrgRates ? ` (${otherOrgRates} other categories have org rates)` : ''}.`}
      >
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Labour rates</caption>
            <thead>
              <tr>
                <th scope="col">Task category</th>
                <th scope="col" className="num">
                  Org default
                </th>
                <th scope="col" className="num" style={{ width: 130 }}>
                  This version
                </th>
              </tr>
            </thead>
            <tbody>
              {labourKeys.map((k) => {
                const own = params.labour_rates?.[k];
                const inherited = k === 'default' ? orgDefaultRate : (orgRate(k) ?? orgDefaultRate);
                const label = k === 'default' ? 'Default (all other categories)' : k;
                return (
                  <tr key={k} id={`labour-${k}`} data-testid={`labour-row-${k}`}>
                    <td>
                      <span className="split" style={{ justifyContent: 'space-between' }}>
                        <span>
                          <span className={k === 'default' ? 'cell-main' : undefined}>{label}</span>
                          {k !== 'default' && orgRate(k) === undefined && <span className="subtle"> · uses default</span>}
                        </span>
                        <OverrideCell overridden={own !== undefined} disabled={readOnly} label={`labour rate for ${label}`} onReset={() => setMap('labour_rates', k, null)} />
                      </span>
                    </td>
                    <td className="num muted">{moneyFull(inherited)}/h</td>
                    <td className="num">
                      <NumberInput
                        size="sm"
                        width={112}
                        unit="$/h"
                        step={1}
                        value={own ?? null}
                        placeholder={String(inherited)}
                        disabled={readOnly}
                        ariaLabel={`Labour rate for ${label}`}
                        invalid={issues.has(`labour_rates.${k}`)}
                        onChange={(v) => setMap('labour_rates', k, v)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="prices"
        title="Token prices"
        description={`USD per 1M tokens for the models in this workspace's data. Blank cells inherit org defaults${otherOrgPriced ? ` (${otherOrgPriced} other models are priced there)` : ''}.`}
      >
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Token prices</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col" className="num">
                  Input <span className="th-unit">$/1M tok</span>
                </th>
                <th scope="col" className="num">
                  Output <span className="th-unit">$/1M tok</span>
                </th>
                <th scope="col" className="num">
                  Cached input <span className="th-unit">$/1M tok</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {priceModels.map((m) => {
                const own = params.token_prices?.[m];
                const inherited = orgPrice(m);
                return (
                  <tr key={m} id={`price-${m}`} style={hl(`price-${m}`)} data-testid={`price-row-${m}`}>
                    <td>
                      <span className="split" style={{ justifyContent: 'space-between' }}>
                        <span className="mono">{m}</span>
                        {!inherited && !own ? (
                          <Badge tone="warning">
                            <TriangleAlert aria-hidden />
                            No price
                          </Badge>
                        ) : (
                          <OverrideCell overridden={own !== undefined} disabled={readOnly} label={`price for ${m}`} onReset={() => resetPrice(m)} />
                        )}
                      </span>
                    </td>
                    {(['input', 'output', 'cached_input'] as const).map((f) => (
                      <td key={f} className="num">
                        <NumberInput
                          size="sm"
                          width={96}
                          step={0.05}
                          value={own?.[f] ?? null}
                          placeholder={inherited ? String(inherited[f]) : '0'}
                          disabled={readOnly}
                          ariaLabel={`${f === 'cached_input' ? 'Cached input' : f === 'input' ? 'Input' : 'Output'} price for ${m}`}
                          invalid={issues.has(`token_prices.${m}.${f}`)}
                          onChange={(v) => setPrice(m, f, v)}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="baselines"
        title="Category baselines"
        description="Minutes a person needs to do the task without an agent. Used when a run has no baseline of its own; runs with neither earn no value."
      >
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">Category baselines</caption>
            <thead>
              <tr>
                <th scope="col">Task category</th>
                <th scope="col" className="num">
                  Runs lacking one
                </th>
                <th scope="col" className="num" style={{ width: 130 }}>
                  Baseline
                </th>
              </tr>
            </thead>
            <tbody>
              {baselineKeys.map((c) => {
                const own = params.category_baselines?.[c];
                const gaps = baselineGaps.get(c) ?? 0;
                return (
                  <tr key={c} id={`baseline-${c}`} style={hl(`baseline-${c}`)} data-testid={`baseline-row-${c}`}>
                    <td>{c}</td>
                    <td className="num">
                      {gaps > 0 && own === undefined ? (
                        <Badge tone="warning">
                          <TriangleAlert aria-hidden />
                          {gaps.toLocaleString('en-US')} excluded
                        </Badge>
                      ) : (
                        <span className="muted">{gaps.toLocaleString('en-US')}</span>
                      )}
                    </td>
                    <td className="num">
                      <NumberInput
                        size="sm"
                        width={112}
                        unit="min"
                        step={1}
                        value={own ?? null}
                        placeholder="None"
                        disabled={readOnly}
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

      {(
        [
          [
            'quality',
            'Oversight & quality',
            'How much human attention runs need, and how partial and failed runs count.',
            ['default_review_minutes', 'partial_credit', 'failure_rework_minutes'],
          ],
          ['fixed', 'Fixed costs & volume', 'Costs that do not scale with runs, and the projection lever for volume.', ['platform_cost_monthly', 'adoption_multiplier']],
        ] as const
      ).map(([id, title, desc, ks]) => (
        <Section key={id} id={id} title={title} description={desc}>
          <div className="param-grid">
            {ks.map((k) => {
              const m = SCALAR_META[k];
              const own = params[k];
              return (
                <div className="field" key={k}>
                  <span className="split" style={{ justifyContent: 'space-between' }}>
                    <label className="field__label" htmlFor={`p-${k}`}>
                      <InfoTip label={m.label} text={m.help} />
                    </label>
                    {own !== undefined ? (
                      <OverrideCell overridden disabled={readOnly} label={m.label.toLowerCase()} onReset={() => setScalar(k, null)} />
                    ) : (
                      <span className="inherit-tag">Inherited · {DEFAULT_SCALARS[k]}</span>
                    )}
                  </span>
                  <NumberInput
                    id={`p-${k}`}
                    unit={m.unit}
                    step={m.step}
                    max={m.max}
                    value={own ?? null}
                    placeholder={String(DEFAULT_SCALARS[k])}
                    disabled={readOnly}
                    invalid={issues.has(k)}
                    onChange={(v) => setScalar(k, v)}
                  />
                  {issues.get(k) && <span className="field__error">{issues.get(k)}</span>}
                </div>
              );
            })}
          </div>
        </Section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------- Page
export function ModelPage() {
  const ws = useCurrentWorkspace();
  const q = useModel(ws.slug);
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const period = useMemo(() => resolvePeriod('90d'), []);
  const inputs = useAnalysisInputs(ws.slug, period);
  const data = q.data;
  const versions = useMemo(() => [...(data?.versions ?? [])].sort((a, b) => b.version - a.version), [data]);
  const draft = versions.find((v) => v.status === 'draft');
  const approved = versions.find((v) => v.status === 'approved');
  const selectedId = sp.get('v') ?? draft?.id ?? approved?.id ?? versions[0]?.id;
  const selected = versions.find((v) => v.id === selectedId) ?? versions[0];
  const tab = sp.get('tab') === 'scenarios' ? 'scenarios' : 'parameters';
  const addBaseline = sp.get('addBaseline');
  const addPrice = sp.get('addPrice');
  const prefillMinutes = sp.get('minutes');
  const highlight = addBaseline ? `baseline-${addBaseline}` : addPrice ? `price-${addPrice}` : null;

  const setParam = (k: string, v: string | null) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v === null) n.delete(k);
        else n.set(k, v);
        return n;
      },
      { replace: true },
    );

  const [edit, setEdit] = useState<ModelParams>({});
  const [notes, setNotes] = useState('');
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const prefilled = useRef(false);
  const reviewOpened = useRef(false);

  const isDraft = selected?.status === 'draft';
  const canEdit = !!data?.permissions.can_edit && isDraft;
  const savedParams = useMemo(() => clean(selected?.params ?? {}), [selected]);
  const dirty = !!selected && (JSON.stringify(clean(edit)) !== JSON.stringify(savedParams) || notes !== selected.notes);

  // Leaving with unsaved edits: in-app navigation asks first; closing the tab triggers the browser prompt.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  // Reset local edits when the selected version (or its saved params) changes.
  useEffect(() => {
    if (!selected) return;
    setEdit(clean(selected.params));
    setNotes(selected.notes);
    prefilled.current = false;
  }, [selected?.id, selected?.params, selected?.notes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deep links from the data-quality panel and benchmarks: pre-fill a draft baseline.
  useEffect(() => {
    if (!selected || !canEdit || prefilled.current) return;
    if (addBaseline && prefillMinutes && Number.isFinite(Number(prefillMinutes))) {
      prefilled.current = true;
      setEdit((e) => clean({ ...e, category_baselines: { ...(e.category_baselines ?? {}), [addBaseline]: Number(prefillMinutes) } }));
    }
  }, [selected, canEdit, addBaseline, prefillMinutes]);
  useEffect(() => {
    if (!highlight || !data || tab !== 'parameters') return;
    const t = setTimeout(() => {
      const el = document.getElementById(highlight);
      el?.scrollIntoView({ block: 'center' });
      el?.querySelector('input')?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(t);
  }, [highlight, data, tab, selected?.id]);

  // Categories / models present in the data drive which rows the editor shows.
  const { categories, models, baselineGaps } = useMemo(() => {
    const cats = new Set<string>();
    const mods = new Set<string>();
    const gaps = new Map<string, number>();
    for (const r of inputs.data?.runs ?? []) {
      cats.add(r.task_category);
      mods.add(r.model);
      if (r.human_baseline_minutes === null || r.human_baseline_minutes === undefined) gaps.set(r.task_category, (gaps.get(r.task_category) ?? 0) + 1);
    }
    for (const d of inputs.data?.direct ?? []) cats.add(d.task_category);
    if (addBaseline) cats.add(addBaseline);
    if (addPrice) mods.add(addPrice);
    return { categories: [...cats], models: [...mods], baselineGaps: gaps };
  }, [inputs.data, addBaseline, addPrice]);

  // Live preview: the engine runs in the browser on the same inputs the server uses.
  const deferred = useDeferredValue(edit);
  const previewTotals = useMemo(() => {
    if (!inputs.data || !data) return null;
    if (validateParams(deferred).length) return null;
    const params: RoiParams = resolveParams(data.org_defaults, deferred);
    return analyze(inputs.data.runs, inputs.data.direct, params, inputs.data.period).totals;
  }, [deferred, inputs.data, data]);
  const savedTotals = useMemo(() => {
    if (!inputs.data || !data || !selected || !dirty) return null;
    return analyze(inputs.data.runs, inputs.data.direct, resolveParams(data.org_defaults, savedParams), inputs.data.period).totals;
  }, [inputs.data, data, selected, dirty, savedParams]);
  const draftTotals = useMemo(() => {
    if (!inputs.data || !data || !selected || selected.status !== 'draft') return null;
    return analyze(inputs.data.runs, inputs.data.direct, resolveParams(data.org_defaults, selected.params), inputs.data.period).totals;
  }, [inputs.data, data, selected]);
  const approvedTotals = useMemo(() => {
    if (!inputs.data || !data || !approved) return null;
    return analyze(inputs.data.runs, inputs.data.direct, resolveParams(data.org_defaults, approved.params), inputs.data.period).totals;
  }, [inputs.data, data, approved]);

  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.model(ws.slug) }),
      qc.invalidateQueries({ queryKey: keys.workspace(ws.slug) }),
      qc.invalidateQueries({ queryKey: keys.workspaces }),
      qc.invalidateQueries({ queryKey: ['analysis'] }),
      qc.invalidateQueries({ queryKey: ['rollup'] }),
      qc.invalidateQueries({ queryKey: keys.audit }),
    ]);
  const save = useMutation({
    mutationFn: () => api.patch<ModelVersion>(`/model-versions/${selected!.id}`, { params: clean(edit), notes }),
    onSuccess: async (v) => {
      await Promise.all([invalidate(), qc.invalidateQueries({ queryKey: keys.approvals })]);
      toast.success(`Saved draft v${v.version}`, { description: selected?.awaiting_approval ? 'The approval request was withdrawn because the draft changed.' : undefined });
    },
  });
  const createDraft = useMutation({
    mutationFn: () => api.post<ModelVersion>(`/workspaces/${ws.slug}/model/versions`, { params: clean(selected?.params ?? {}), notes: '' }),
    onSuccess: async (v) => {
      await invalidate();
      setParam('v', v.id);
      toast.success(`Created draft v${v.version} from v${selected?.version ?? 0}`);
    },
  });
  const approve = useMutation({
    mutationFn: (note: string) => api.post<ModelVersion>(`/model-versions/${selected!.id}/approve`, { note }),
    onSuccess: async (v) => {
      setConfirmApprove(false);
      setParam('review', null);
      await Promise.all([invalidate(), qc.invalidateQueries({ queryKey: keys.approvals })]);
      toast.success(`Approved v${v.version}`, { description: approved ? `v${approved.version} is now superseded.` : undefined });
    },
  });
  const withdraw = useMutation({
    mutationFn: () => api.post<ModelVersion>(`/model-versions/${selected!.id}/withdraw`, {}),
    onSuccess: async (v) => {
      await Promise.all([invalidate(), qc.invalidateQueries({ queryKey: keys.approvals })]);
      toast.success(`Withdrew the approval request for v${v.version}`);
    },
  });

  // ?review=1 (from the approvals banner) opens the approve dialog for whoever can approve.
  useEffect(() => {
    if (reviewOpened.current || sp.get('review') !== '1' || !data || !selected || selected.status !== 'draft') return;
    reviewOpened.current = true;
    if (data.permissions.can_approve) setConfirmApprove(true);
  }, [sp, data, selected]);

  const crumbs = [
    { label: 'Workspaces', to: '/workspaces' },
    { label: ws.name, to: `/w/${ws.slug}` },
  ];

  if (q.isLoading) {
    return (
      <div className="page">
        <PageHeader crumbs={crumbs} title="ROI model" />
        <div className="model-layout">
          <Skeleton height={220} />
          <Skeleton height={480} />
          <Skeleton height={260} />
        </div>
      </div>
    );
  }
  if (q.error || !data) {
    return (
      <div className="page">
        <PageHeader crumbs={crumbs} title="ROI model" />
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </div>
    );
  }

  const meId = me.data?.user.id;
  const isAuthor = !!selected?.created_by && selected.created_by.id === meId;
  const isEditor = !!selected?.edited_by?.some((u) => u.id === meId);
  const selfBlocked = (isAuthor || isEditor) && !data.permissions.can_self_approve;
  const selfBlockedReason = isAuthor ? 'You created this draft' : 'You edited this draft';
  const awaiting = !!selected?.awaiting_approval;
  const issues = validateParams(edit);
  const select = (id: string) => {
    if (dirty) setPendingSwitch(id);
    else setParam('v', id);
  };

  const actions = (
    <>
      {selected && approved && selected.id !== approved.id && (
        <Button icon={<GitCompare />} onClick={() => setShowDiff(true)}>
          Diff vs approved
        </Button>
      )}
      {data.permissions.can_edit && !draft && selected && (
        <Button icon={<FilePlus2 />} loading={createDraft.isPending} onClick={() => createDraft.mutate()}>
          New draft from v{selected.version}
        </Button>
      )}
      {canEdit && (
        <Button variant={dirty ? 'primary' : 'secondary'} icon={<Save />} disabled={!dirty || issues.length > 0} loading={save.isPending} onClick={() => save.mutate()}>
          Save draft
        </Button>
      )}
      {canEdit && !awaiting && !(data.permissions.can_approve && !selfBlocked) && (
        <Tooltip content={dirty ? 'Save your changes before requesting approval.' : null}>
          <span>
            <Button icon={<Send />} disabled={dirty} onClick={() => setRequesting(true)}>
              Request approval
            </Button>
          </span>
        </Tooltip>
      )}
      {canEdit && awaiting && (
        <Button icon={<Undo2 />} loading={withdraw.isPending} onClick={() => withdraw.mutate()}>
          Withdraw request
        </Button>
      )}
      {isDraft && data.permissions.can_approve && (
        <Tooltip content={selfBlocked ? `${selfBlockedReason}, so another admin must approve it (four-eyes rule).` : dirty ? 'Save your changes before approving.' : null}>
          <span>
            <Button variant="primary" icon={<CheckCircle2 />} disabled={selfBlocked || dirty} onClick={() => setConfirmApprove(true)}>
              Approve v{selected!.version}
            </Button>
          </span>
        </Tooltip>
      )}
    </>
  );

  return (
    <div className="page">
      <PageHeader
        crumbs={crumbs}
        title="ROI model"
        titleAddon={selected && <StatusChip status={awaiting ? 'awaiting' : selected.status} />}
        actions={tab === 'parameters' ? actions : undefined}
        meta={
          <>
            <MetaItem>{approved ? `Approved v${approved.version} drives analysis` : 'No approved version yet'}</MetaItem>
            <MetaItem>Org defaults v{data.org_defaults.version}</MetaItem>
            {dirty && (
              <MetaItem>
                <Badge tone="warning" dot>
                  Unsaved changes
                </Badge>
              </MetaItem>
            )}
          </>
        }
      />
      <Tabs value={tab} onValueChange={(t) => setParam('tab', t === 'parameters' ? null : t)}>
        <TabsList
          ariaLabel="ROI model sections"
          tabs={[
            { value: 'parameters', label: 'Parameters' },
            { value: 'scenarios', label: 'Scenarios', count: data.scenarios.length },
          ]}
        />
        <TabsContent value="parameters" className="tabs__panel">
          {versions.length === 0 || !selected ? (
            <EmptyState
              title="No model versions yet"
              actions={
                data.permissions.can_edit && (
                  <Button variant="primary" loading={createDraft.isPending} onClick={() => createDraft.mutate()}>
                    Create draft v1
                  </Button>
                )
              }
            >
              A model version holds the labour rates, token prices and baselines used to turn agent runs into ROI. Start a draft, then a workspace admin approves it.
            </EmptyState>
          ) : (
            <div className="model-layout">
              <nav aria-label="Model versions">
                <div className="caption subtle" style={{ marginBottom: 6, fontWeight: 600 }}>
                  Versions
                </div>
                <ul className="versions">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <button className="version-item" aria-current={v.id === selected.id} onClick={() => select(v.id)} data-testid={`version-v${v.version}`}>
                        <span className="version-item__top">
                          <span className="version-item__v">v{v.version}</span>
                          <StatusChip status={v.awaiting_approval ? 'awaiting' : v.status} />
                        </span>
                        <span className="version-item__meta">
                          {v.created_by?.name ?? 'Unknown'} · {fmtDate(v.created_at)}
                        </span>
                        {v.approved_by && (
                          <span className="version-item__meta">
                            Approved by {v.approved_by.name} · {fmtDate(v.approved_at)}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>

              <div className="stack-md" style={{ minWidth: 0 }}>
                {!isDraft && (
                  <Banner
                    tone="info"
                    title={`v${selected.version} is ${selected.status} and read-only`}
                    actions={
                      draft ? (
                        <Button size="sm" onClick={() => select(draft.id)}>
                          Open draft v{draft.version}
                        </Button>
                      ) : (
                        data.permissions.can_edit && (
                          <Button size="sm" loading={createDraft.isPending} onClick={() => createDraft.mutate()}>
                            New draft from v{selected.version}
                          </Button>
                        )
                      )
                    }
                  >
                    {draft
                      ? 'Changes happen in the draft, which a workspace admin then approves.'
                      : data.permissions.can_edit
                        ? 'Create a draft to propose changes.'
                        : 'Only editors and admins can propose changes.'}
                  </Banner>
                )}
                {isDraft && !data.permissions.can_edit && (
                  <Banner tone="info" title="View only">
                    You can review this draft. Editors and admins of {ws.name} can change it.
                  </Banner>
                )}
                {isDraft && awaiting && (
                  <Banner
                    tone="info"
                    title={`Awaiting approval from ${selected.submitted_to?.name ?? 'an admin'}`}
                    actions={
                      data.permissions.can_approve && !selfBlocked ? (
                        <Button size="sm" variant="primary" onClick={() => setConfirmApprove(true)}>
                          Review and approve
                        </Button>
                      ) : undefined
                    }
                  >
                    <span data-testid="awaiting-banner">
                      Requested by {selected.submitted_by?.name ?? 'someone'} {relativeTime(selected.submitted_at)}
                      {selected.submit_note ? `: "${selected.submit_note}"` : '.'} Saving changes to the draft withdraws the request.
                    </span>
                  </Banner>
                )}
                {isDraft && (
                  <p className="muted">
                    Draft by {selected.created_by?.name ?? 'unknown'}, created {relativeTime(selected.created_at)}
                    {selected.edited_by.length ? `; edited by ${selected.edited_by.map((u) => u.name).join(', ')}` : ''}.{' '}
                    {data.permissions.can_approve
                      ? selfBlocked
                        ? `${selfBlockedReason}, so another admin must approve it.`
                        : awaiting
                          ? ''
                          : dirty
                            ? 'Save your changes before approving.'
                            : 'You can approve it, or request approval from another admin.'
                      : awaiting
                        ? ''
                        : 'When it is ready, request approval from a workspace admin.'}
                  </p>
                )}
                {(save.error || createDraft.error || withdraw.error) && <ErrorState error={save.error ?? createDraft.error ?? withdraw.error} title="Action failed" />}
                {issues.length > 0 && (
                  <Banner tone="error" title="Fix these values before saving">
                    {issues.map((i) => `${pathLabel(i.path)}: ${i.message}`).join(' · ')}
                  </Banner>
                )}
                {addPrice && !canEdit && (
                  <Banner tone="warning" title={`${addPrice} has no token price`}>
                    {draft ? 'Open the draft to add a price.' : 'Create a draft to add a price.'}
                  </Banner>
                )}
                {addBaseline && !canEdit && (
                  <Banner tone="warning" title={`Add a baseline for ${addBaseline}`}>
                    {draft ? 'Open the draft to add a baseline.' : 'Create a draft to add a baseline.'}
                  </Banner>
                )}
                <ParamEditor
                  params={edit}
                  setParams={setEdit}
                  data={data}
                  readOnly={!canEdit}
                  categories={categories}
                  models={models}
                  baselineGaps={baselineGaps}
                  highlight={highlight}
                />
                <section className="param-section">
                  <label className="field__label" htmlFor="version-notes">
                    <h2>Notes</h2>
                  </label>
                  <Textarea
                    id="version-notes"
                    value={notes}
                    disabled={!canEdit}
                    placeholder={canEdit ? 'Why these numbers? Sources, assumptions, who agreed.' : 'No notes'}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </section>
              </div>

              <div className="model-layout__rail">
                <LivePreview
                  totals={previewTotals}
                  base={approvedTotals}
                  saved={savedTotals}
                  loading={inputs.isLoading}
                  hasApproved={!!approved}
                  periodLabel={`v${selected.version}${dirty ? ' (unsaved)' : ''} · last 90 days · ${fmtPeriod(period)}`}
                />
                {inputs.data && inputs.data.runs.length === 0 && (
                  <p className="caption muted" style={{ marginTop: 8 }}>
                    No agent runs in the last 90 days. <Link to={`/w/${ws.slug}/datasets`}>Add data</Link> to see the impact.
                  </p>
                )}
              </div>
            </div>
          )}
        </TabsContent>
        <TabsContent value="scenarios" className="tabs__panel">
          <ScenariosPanel data={data} slug={ws.slug} inputs={inputs.data ?? null} inputsLoading={inputs.isLoading} />
        </TabsContent>
      </Tabs>

      {selected && approved && selected.id !== approved.id && (
        <DiffDialog open={showDiff} onOpenChange={setShowDiff} data={data} version={selected} against={approved} params={edit} dirty={dirty} />
      )}
      {selected && isDraft && (
        <ApproveDialog
          open={confirmApprove}
          onOpenChange={(o) => {
            setConfirmApprove(o);
            if (!o) approve.reset();
          }}
          data={data}
          version={selected}
          approved={approved}
          wsName={ws.name}
          impact={{ next: draftTotals, current: approvedTotals }}
          onApprove={(note) => approve.mutate(note)}
          loading={approve.isPending}
          error={approve.error}
        />
      )}
      {selected && isDraft && (
        <RequestApprovalDialog
          open={requesting}
          onOpenChange={setRequesting}
          data={data}
          version={selected}
          meId={meId}
          onDone={async (v) => {
            setRequesting(false);
            await Promise.all([invalidate(), qc.invalidateQueries({ queryKey: keys.approvals })]);
            toast.success(`Requested approval of v${v.version}`, { description: v.submitted_to ? `${v.submitted_to.name} will see it on their Overview.` : undefined });
          }}
        />
      )}
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title={`Discard unsaved changes to draft v${selected?.version ?? ''}?`}
        description="You are leaving the ROI model. Your edits have not been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.state === 'blocked' && blocker.proceed()}
      />
      <ConfirmDialog
        open={pendingSwitch !== null}
        onOpenChange={(o) => !o && setPendingSwitch(null)}
        title={`Discard unsaved changes to draft v${selected?.version ?? ''}?`}
        description="Switching versions drops the edits you have not saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          const id = pendingSwitch;
          setPendingSwitch(null);
          if (id) setParam('v', id);
        }}
      />
      <p className="caption subtle">
        {plural(versions.length, 'version')}. Every save, approval and scenario change is recorded in the <Link to={`/w/${ws.slug}/activity`}>activity log</Link>.
      </p>
    </div>
  );
}
