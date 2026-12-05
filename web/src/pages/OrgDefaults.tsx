import { useEffect, useMemo, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Upload } from 'lucide-react';
import { diffObjects } from '@agent-ledger/engine';
import { api } from '../api/client';
import { keys, useMe, useOrgDefaults } from '../api/queries';
import type { LabourRateRow, OrgDefaults, TokenPriceRow } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { Button, Input, NumberInput } from '../ui/controls';
import { Badge, Banner, DiffView, ErrorState, TableSkeleton } from '../ui/display';
import { ConfirmDialog, useToast } from '../ui/overlay';
import { fmtDateTime, plural, relativeTime } from '../lib/format';

type Rate = LabourRateRow & { _k: number };
type Price = TokenPriceRow & { _k: number };
let seq = 1;
const PRICE_LABEL = { input: 'Input $/1M', output: 'Output $/1M', cached_input: 'Cached $/1M' } as const;

function toMaps(rates: LabourRateRow[], prices: TokenPriceRow[]) {
  return {
    labour_rates: Object.fromEntries(rates.map((r) => [r.key, r.loaded_hourly_usd])),
    token_prices: Object.fromEntries(prices.map((p) => [p.model, { input: p.input, output: p.output, cached_input: p.cached_input }])),
  };
}

export function OrgDefaultsPage() {
  const q = useOrgDefaults();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = me.data?.user.org_role === 'admin';
  const [rates, setRates] = useState<Rate[]>([]);
  const [prices, setPrices] = useState<Price[]>([]);
  const [confirm, setConfirm] = useState(false);
  const data = q.data;

  const reset = (d: OrgDefaults) => {
    setRates(d.labour_rates.map((r) => ({ ...r, _k: seq++ })));
    setPrices(d.token_prices.map((p) => ({ ...p, _k: seq++ })));
  };
  useEffect(() => {
    if (data) reset(data);
  }, [data]);

  const strip = <T extends { _k: number }>(rows: T[]) => rows.map(({ _k, ...r }) => r);
  const changes = useMemo(() => (data ? diffObjects(toMaps(data.labour_rates, data.token_prices), toMaps(strip(rates), strip(prices))) : []), [data, rates, prices]);
  const labelChanged = data ? JSON.stringify(data.labour_rates.map((r) => r.label)) !== JSON.stringify(rates.map((r) => r.label)) : false;
  const dirty = changes.length > 0 || labelChanged;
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

  const errors = useMemo(() => {
    const e: string[] = [];
    const keysSeen = new Set<string>();
    if (!rates.some((r) => r.key.trim() === 'default')) e.push('A "default" labour rate is required.');
    for (const r of rates) {
      if (!r.key.trim()) e.push('Every labour rate needs a category.');
      else if (keysSeen.has(r.key.trim())) e.push(`"${r.key}" appears twice in labour rates.`);
      keysSeen.add(r.key.trim());
      if (!Number.isFinite(r.loaded_hourly_usd) || r.loaded_hourly_usd < 0) e.push(`Rate for "${r.key || 'new row'}" must be zero or more.`);
    }
    const models = new Set<string>();
    for (const p of prices) {
      if (!p.model.trim()) e.push('Every token price needs a model id.');
      else if (models.has(p.model.trim())) e.push(`"${p.model}" appears twice in token prices.`);
      models.add(p.model.trim());
    }
    return [...new Set(e)];
  }, [rates, prices]);

  const publish = useMutation({
    mutationFn: () =>
      api.put<OrgDefaults>('/org/defaults', {
        labour_rates: strip(rates).map((r) => ({ ...r, key: r.key.trim(), label: r.label.trim() })),
        token_prices: strip(prices).map((p) => ({ ...p, model: p.model.trim() })),
      }),
    onSuccess: async (d) => {
      setConfirm(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.orgDefaults }),
        qc.invalidateQueries({ queryKey: ['analysis'] }),
        qc.invalidateQueries({ queryKey: ['rollup'] }),
        qc.invalidateQueries({ queryKey: ['model'] }),
      ]);
      toast.success(`Published org defaults v${d.version}`);
    },
  });

  const setRate = (k: number, patch: Partial<LabourRateRow>) => setRates(rates.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const setPrice = (k: number, patch: Partial<TokenPriceRow>) => setPrices(prices.map((p) => (p._k === k ? { ...p, ...patch } : p)));
  const readOnly = !isAdmin;

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Admin' }]}
        title="Org defaults"
        titleAddon={data && <Badge tone="positive">v{data.version}</Badge>}
        actions={
          isAdmin && (
            <>
              {dirty && (
                <Button variant="ghost" onClick={() => data && reset(data)}>
                  Discard
                </Button>
              )}
              <Button variant="primary" icon={<Upload />} disabled={!dirty || errors.length > 0} onClick={() => setConfirm(true)}>
                Publish v{(data?.version ?? 0) + 1}
              </Button>
            </>
          )
        }
        meta={
          data && (
            <>
              <MetaItem>
                Published {relativeTime(data.updated_at)}
                {data.updated_by ? ` by ${data.updated_by}` : ''}
              </MetaItem>
              <MetaItem>Every ROI model inherits these unless a version overrides them</MetaItem>
            </>
          )
        }
      />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {readOnly && me.data && (
        <Banner tone="info" title="View only">
          Only org admins can publish new defaults.
        </Banner>
      )}
      {isAdmin && errors.length > 0 && (
        <Banner tone="error" title="Fix before publishing">
          {errors.join(' ')}
        </Banner>
      )}
      {q.isLoading ? (
        <TableSkeleton rows={6} cols={3} />
      ) : (
        <>
          <section className="section">
            <div className="section__head">
              <div className="section__titles">
                <h2>Labour rates</h2>
                <p className="section__desc">Loaded USD per hour by task category. "default" applies to every category without its own rate.</p>
              </div>
              {isAdmin && (
                <div className="section__actions">
                  <Button
                    icon={<Plus />}
                    onClick={() =>
                      setRates([...rates, { key: '', label: '', loaded_hourly_usd: data?.labour_rates.find((r) => r.key === 'default')?.loaded_hourly_usd ?? 85, _k: seq++ }])
                    }
                  >
                    Add rate
                  </Button>
                </div>
              )}
            </div>
            <div className="table-wrap">
              <table className="table table--compact table--stack">
                <caption className="sr-only">Labour rates</caption>
                <thead>
                  <tr>
                    <th scope="col">Task category</th>
                    <th scope="col">Label</th>
                    <th scope="col" className="num" style={{ width: 170 }}>
                      Loaded rate
                    </th>
                    {isAdmin && (
                      <th scope="col" style={{ width: 48 }}>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r._k}>
                      <td data-label="Task category">
                        {readOnly || r.key === 'default' ? (
                          <span className={r.key === 'default' ? 'cell-main' : undefined}>{r.key}</span>
                        ) : (
                          <Input size_="sm" aria-label="Task category" value={r.key} onChange={(e) => setRate(r._k, { key: e.target.value })} placeholder="e.g. Invoice matching" />
                        )}
                      </td>
                      <td data-label="Label">
                        {readOnly ? (
                          <span className="muted">{r.label || '—'}</span>
                        ) : (
                          <Input size_="sm" aria-label={`Label for ${r.key || 'new rate'}`} value={r.label} onChange={(e) => setRate(r._k, { label: e.target.value })} />
                        )}
                      </td>
                      <td className="num" data-label="Loaded rate">
                        <NumberInput
                          size="sm"
                          width={150}
                          unit="$/h"
                          value={r.loaded_hourly_usd}
                          disabled={readOnly}
                          ariaLabel={`Rate for ${r.key || 'new rate'}`}
                          onChange={(v) => setRate(r._k, { loaded_hourly_usd: v ?? NaN })}
                        />
                      </td>
                      {isAdmin && (
                        <td className="stack-action">
                          {r.key !== 'default' && (
                            <Button
                              variant="danger-ghost"
                              size="sm"
                              iconOnly
                              icon={<Trash2 />}
                              aria-label={`Remove rate ${r.key || 'new row'}`}
                              onClick={() => setRates(rates.filter((x) => x._k !== r._k))}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="section">
            <div className="section__head">
              <div className="section__titles">
                <h2>Token prices</h2>
                <p className="section__desc">USD per 1M tokens. Seeded from public list prices in the reference data; adjust to your negotiated rates.</p>
              </div>
              {isAdmin && (
                <div className="section__actions">
                  <Button icon={<Plus />} onClick={() => setPrices([...prices, { model: '', input: 0, output: 0, cached_input: 0, _k: seq++ }])}>
                    Add model
                  </Button>
                </div>
              )}
            </div>
            <div className="table-wrap">
              <table className="table table--compact table--stack table--stack-prices">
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
                    {isAdmin && (
                      <th scope="col" style={{ width: 48 }}>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {prices.map((p) => (
                    <tr key={p._k}>
                      <td className="stack-head" data-label="Model">
                        {readOnly ? (
                          <span className="mono">{p.model}</span>
                        ) : (
                          <Input
                            size_="sm"
                            className="mono"
                            aria-label="Model id"
                            value={p.model}
                            onChange={(e) => setPrice(p._k, { model: e.target.value })}
                            placeholder="model-id"
                          />
                        )}
                      </td>
                      {(['input', 'output', 'cached_input'] as const).map((f) => (
                        <td key={f} className="num stack-cell" data-label={PRICE_LABEL[f]}>
                          <NumberInput
                            size="sm"
                            width={120}
                            unit="$"
                            step={0.05}
                            value={p[f]}
                            disabled={readOnly}
                            ariaLabel={`${f.replace('_', ' ')} price for ${p.model || 'new model'}`}
                            onChange={(v) => setPrice(p._k, { [f]: v ?? 0 })}
                          />
                        </td>
                      ))}
                      {isAdmin && (
                        <td className="stack-action">
                          <Button
                            variant="danger-ghost"
                            size="sm"
                            iconOnly
                            icon={<Trash2 />}
                            aria-label={`Remove price ${p.model || 'new row'}`}
                            onClick={() => setPrices(prices.filter((x) => x._k !== p._k))}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {data?.history && data.history.length > 0 && (
            <section className="section">
              <div className="section__titles">
                <h2>History</h2>
                <p className="section__desc">Each publish creates a new version. Analyses report which version they used; details are in the audit log.</p>
              </div>
              <div className="table-wrap">
                <table className="table table--compact">
                  <caption className="sr-only">Org defaults history</caption>
                  <thead>
                    <tr>
                      <th scope="col">Version</th>
                      <th scope="col">Published</th>
                      <th scope="col">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.history.map((h) => (
                      <tr key={h.id}>
                        <td>
                          v{h.version} {h.version === data.version && <Badge tone="positive">Current</Badge>}
                        </td>
                        <td className="muted">{fmtDateTime(h.updated_at)}</td>
                        <td>{h.updated_by ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title={`Discard unsaved changes to org defaults v${(data?.version ?? 0) + 1}?`}
        description="You are leaving this page. Your edits have not been published."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.state === 'blocked' && blocker.proceed()}
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        danger={false}
        title={`Publish org defaults v${(data?.version ?? 0) + 1}?`}
        description={`${plural(changes.length, 'value')} change${labelChanged && changes.length === 0 ? ' (labels only)' : ''}. Every workspace's analysis is recomputed with the new defaults wherever its model does not override them.`}
        confirmLabel="Publish"
        loading={publish.isPending}
        onConfirm={() => publish.mutate()}
      >
        {publish.error && <ErrorState error={publish.error} title="Not published" />}
        {changes.length > 0 && <DiffView changes={changes} beforeLabel={`v${data?.version ?? 0}`} afterLabel={`v${(data?.version ?? 0) + 1}`} />}
      </ConfirmDialog>
    </div>
  );
}
