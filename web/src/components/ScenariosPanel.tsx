import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { analyze, compareScenarios, computeScenario, resolveParams, validateParams, type ScenarioOverrides, type Totals } from '@agent-ledger/engine';
import { api } from '../api/client';
import { keys } from '../api/queries';
import type { AnalysisInputs, ModelResponse, Scenario } from '../api/types';
import { count, fmtDate, hours, moneyFull, pct, plural, ratio } from '../lib/format';
import { Button, Checkbox, Field, Input, NumberInput } from '../ui/controls';
import { Badge, EmptyState, ErrorState, Skeleton } from '../ui/display';
import { ConfirmDialog, Dialog, useToast } from '../ui/overlay';

const LEVERS: { key: keyof ScenarioOverrides & string; label: string; unit: string; step: number; hint: string; format: (v: number) => string }[] = [
  { key: 'labour_rate_multiplier', label: 'Labour rates', unit: '×', step: 0.05, hint: '0.85 = every rate 15% lower', format: (v) => `rates ×${v}` },
  { key: 'token_price_multiplier', label: 'Token prices', unit: '×', step: 0.05, hint: '1.2 = every price 20% higher', format: (v) => `token prices ×${v}` },
  { key: 'partial_credit', label: 'Partial credit', unit: '× value', step: 0.05, hint: 'Between 0 and 1', format: (v) => `partial credit ${v}` },
  { key: 'adoption_multiplier', label: 'Adoption', unit: '× volume', step: 0.1, hint: '1.5 = 50% more runs', format: (v) => `volume ×${v}` },
  { key: 'platform_cost_monthly', label: 'Platform cost', unit: '$/month', step: 100, hint: 'Replaces the version value', format: (v) => `platform ${moneyFull(v)}/mo` },
];

export function describeOverrides(o: ScenarioOverrides): string {
  const parts: string[] = [];
  for (const l of LEVERS) {
    const v = o[l.key as keyof ScenarioOverrides];
    if (typeof v === 'number') parts.push(l.format(v));
  }
  const maps = (['labour_rates', 'token_prices', 'category_baselines'] as const).filter((k) => o[k] && Object.keys(o[k]!).length);
  for (const k of maps) parts.push(`${Object.keys(o[k]!).length} ${k.replace('_', ' ').replace('category baselines', 'baselines')}`);
  if (typeof o.default_review_minutes === 'number') parts.push(`review ${o.default_review_minutes} min`);
  if (typeof o.failure_rework_minutes === 'number') parts.push(`rework ${o.failure_rework_minutes} min`);
  return parts.join(' · ') || 'No overrides';
}

function NewScenarioDialog({ open, onOpenChange, slug }: { open: boolean; onOpenChange: (v: boolean) => void; slug: string }) {
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, number | null>>({});
  const qc = useQueryClient();
  const toast = useToast();
  const overrides = useMemo(() => {
    const o: Record<string, number> = {};
    for (const [k, v] of Object.entries(values)) if (v !== null) o[k] = v;
    return o as ScenarioOverrides;
  }, [values]);
  const issues = validateParams(overrides);
  const m = useMutation({
    mutationFn: () => api.post<Scenario>(`/workspaces/${slug}/model/scenarios`, { name: name.trim(), overrides }),
    onSuccess: async (s) => {
      await qc.invalidateQueries({ queryKey: keys.model(slug) });
      toast.success(`Created scenario ${s.name}`);
      setName('');
      setValues({});
      onOpenChange(false);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New scenario"
      description="A scenario layers what-if overrides on top of a model version without changing it. Leave a lever blank to keep the version value."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim() || issues.length > 0} loading={m.isPending} onClick={() => m.mutate()}>
            Create scenario
          </Button>
        </>
      }
    >
      {m.error && <ErrorState error={m.error} title="Scenario not created" />}
      <Field label="Name" htmlFor="sc-name">
        <Input id="sc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Conservative" autoFocus />
      </Field>
      <div className="form-grid">
        {LEVERS.map((l) => (
          <Field key={l.key} label={l.label} htmlFor={`sc-${l.key}`} hint={l.hint} error={issues.find((i) => i.path === l.key)?.message}>
            <NumberInput id={`sc-${l.key}`} unit={l.unit} step={l.step} value={values[l.key] ?? null} onChange={(v) => setValues({ ...values, [l.key]: v })} />
          </Field>
        ))}
      </div>
    </Dialog>
  );
}

const METRICS: { key: keyof Totals; label: string; format: (v: number | null) => string; goodWhen: 'up' | 'down' }[] = [
  { key: 'net_usd', label: 'Net value', format: moneyFull, goodWhen: 'up' },
  { key: 'roi_ratio', label: 'ROI', format: ratio, goodWhen: 'up' },
  { key: 'value_usd', label: 'Value', format: moneyFull, goodWhen: 'up' },
  { key: 'cost_usd', label: 'Cost', format: moneyFull, goodWhen: 'down' },
  { key: 'hours_saved', label: 'Hours saved', format: hours, goodWhen: 'up' },
  { key: 'runs', label: 'Runs', format: count, goodWhen: 'up' },
  { key: 'success_rate', label: 'Success rate', format: (v) => pct(v), goodWhen: 'up' },
];

export function ScenariosPanel({ data, slug, inputs, inputsLoading }: { data: ModelResponse; slug: string; inputs: AnalysisInputs | null; inputsLoading: boolean }) {
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<Scenario | null>(null);
  const [picked, setPicked] = useState<string[]>(() => data.scenarios.slice(0, 2).map((s) => s.id));
  const qc = useQueryClient();
  const toast = useToast();
  const base = data.versions.find((v) => v.status === 'approved') ?? [...data.versions].sort((a, b) => b.version - a.version)[0];
  const canEdit = data.permissions.can_edit;

  const del = useMutation({
    mutationFn: (s: Scenario) => api.delete(`/scenarios/${s.id}`),
    onSuccess: async (_r, s) => {
      setToDelete(null);
      setPicked((p) => p.filter((id) => id !== s.id));
      await qc.invalidateQueries({ queryKey: keys.model(slug) });
      toast.success(`Deleted scenario ${s.name}`);
    },
  });

  const rows = useMemo(() => {
    if (!inputs || !base) return null;
    const baseParams = resolveParams(data.org_defaults, base.params);
    const entries = [
      { id: 'base', name: `v${base.version} · Base`, totals: analyze(inputs.runs, inputs.direct, baseParams, inputs.period).totals },
      ...picked
        .map((id) => data.scenarios.find((s) => s.id === id))
        .filter((s): s is Scenario => !!s)
        .map((s) => ({ id: s.id, name: s.name, totals: analyze(inputs.runs, inputs.direct, computeScenario(baseParams, s.overrides), inputs.period).totals })),
    ];
    return compareScenarios(entries);
  }, [inputs, base, picked, data]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));

  return (
    <div className="stack-lg">
      <section className="section">
        <div className="section__head">
          <div className="section__titles">
            <h2>Scenarios</h2>
            <p className="section__desc">Named what-ifs on top of the {base ? `v${base.version} ${base.status}` : ''} model. Pick up to 3 to compare. The Analysis page can also show any scenario.</p>
          </div>
          {canEdit && (
            <div className="section__actions">
              <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
                New scenario
              </Button>
            </div>
          )}
        </div>
        {data.scenarios.length === 0 ? (
          <EmptyState title="No scenarios yet" actions={canEdit && <Button onClick={() => setCreating(true)}>Create a scenario</Button>}>
            Try "Conservative: labour rates ×0.85, partial credit 0.3" to see how sensitive the ROI is to your assumptions.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Scenarios</caption>
              <thead>
                <tr>
                  <th scope="col" style={{ width: 48 }}>
                    <span className="sr-only">Compare</span>
                  </th>
                  <th scope="col">Scenario</th>
                  <th scope="col">Overrides</th>
                  <th scope="col">Created</th>
                  {canEdit && (
                    <th scope="col" style={{ width: 56 }}>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.scenarios.map((s) => {
                  const on = picked.includes(s.id);
                  return (
                    <tr key={s.id}>
                      <td>
                        <Checkbox checked={on} disabled={!on && picked.length >= 3} ariaLabel={`Compare ${s.name}`} onChange={() => toggle(s.id)} />
                      </td>
                      <td className="cell-main">{s.name}</td>
                      <td className="muted wrap">{describeOverrides(s.overrides)}</td>
                      <td className="muted">
                        {s.created_by?.name ?? '—'} · {fmtDate(s.created_at)}
                      </td>
                      {canEdit && (
                        <td>
                          <Button variant="danger-ghost" size="sm" iconOnly icon={<Trash2 />} aria-label={`Delete scenario ${s.name}`} onClick={() => setToDelete(s)} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.scenarios.length > 0 && (
        <section className="section">
          <div className="section__titles">
            <h2>Side by side</h2>
            <p className="section__desc">Last 90 days, computed in your browser by the ROI engine. Differences are against the base model.</p>
          </div>
          {inputsLoading || !rows ? (
            inputsLoading ? <Skeleton height={240} /> : <EmptyState title="No model version to compare">Create and approve a model version first.</EmptyState>
          ) : (
            <div className="table-wrap" data-testid="scenario-compare">
              <table className="table">
                <caption className="sr-only">Scenario comparison</caption>
                <thead>
                  <tr>
                    <th scope="col">Metric</th>
                    {rows.map((r) => (
                      <th key={r.id} scope="col" className="num">
                        {r.id === 'base' ? <Badge tone="positive">{r.name}</Badge> : r.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {METRICS.map((m) => (
                    <tr key={m.key}>
                      <th scope="row" className="cell-main" style={{ fontWeight: 500 }}>
                        {m.label}
                      </th>
                      {rows.map((r) => {
                        const v = r.totals[m.key] as number | null;
                        const d = r.id === 'base' ? null : ((r.delta as Record<string, number | null>)[m.key] ?? null);
                        const changed = d !== null && Math.abs(d) > 1e-6;
                        const good = changed && (m.goodWhen === 'up' ? d! > 0 : d! < 0);
                        return (
                          <td key={r.id} className="num">
                            <div>{m.format(v)}</div>
                            {r.id !== 'base' && (
                              <div className={`caption ${changed ? (good ? 'pos' : 'neg') : 'subtle'}`}>
                                {changed ? `${d! > 0 ? '+' : '−'}${m.key === 'success_rate' ? `${(Math.abs(d!) * 100).toFixed(1)} pts` : m.format(Math.abs(d!))}` : 'same'}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {picked.length === 0 && <p className="muted">Select scenarios above to compare them with the base model.</p>}
          {picked.length >= 3 && <p className="caption subtle">Comparing the maximum of 3 scenarios. Clear one to pick another.</p>}
        </section>
      )}

      {canEdit && <NewScenarioDialog open={creating} onOpenChange={setCreating} slug={slug} />}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete scenario ${toDelete?.name ?? ''}?`}
        description={`"${toDelete?.name ?? ''}" will be removed for everyone in this workspace. Model versions are not affected.`}
        confirmLabel="Delete scenario"
        loading={del.isPending}
        onConfirm={() => toDelete && del.mutate(toDelete)}
      />
      <p className="caption subtle">{plural(data.scenarios.length, 'scenario')}.</p>
    </div>
  );
}
