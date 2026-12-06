import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Database, Download, FileUp, Plus, Trash2, X } from 'lucide-react';
import { api, qs, type ApiError } from '../api/client';
import { keys, useDataset, type RecordQuery } from '../api/queries';
import type { DatasetDetail, RecordRow } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { RecordsGrid, parseCell } from '../components/RecordsGrid';
import { UploadWizard, useInvalidateDataset } from '../components/UploadWizard';
import { Button, Field, Input, Select, SearchInput, Tabs, TabsContent, TabsList, Textarea } from '../ui/controls';
import { Combobox } from '../ui/combobox';
import { useDebounced } from '../lib/useDebounced';
import { Badge, EmptyState, ErrorState, Skeleton, TableSkeleton } from '../ui/display';
import { ConfirmDialog, Dialog, useToast } from '../ui/overlay';
import { count, fmtDate, fmtShortDate, KIND_LABEL, plural, relativeTime } from '../lib/format';

const OUTCOMES = ['success', 'partial', 'failed'];
const ALL = '__all__';

// ------------------------------------------------------------------ Records
function AddRecordDialog({ open, onOpenChange, dataset }: { open: boolean; onOpenChange: (v: boolean) => void; dataset: DatasetDetail }) {
  const blank = () =>
    Object.fromEntries(dataset.fields.map((f) => [f.key, f.type === 'outcome' ? 'success' : f.type === 'datetime' ? new Date().toISOString().slice(0, 16).replace('T', ' ') : '']));
  const [values, setValues] = useState<Record<string, string>>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toast = useToast();
  const invalidate = useInvalidateDataset(dataset.id);
  useEffect(() => {
    if (open) {
      setValues(blank());
      setErrors({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const m = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<RecordRow>(`/datasets/${dataset.id}/records`, body),
    onSuccess: async (r) => {
      await invalidate();
      toast.success(`Added record ${r.task_ref ?? r.task_category}`);
      onOpenChange(false);
    },
  });
  const submit = () => {
    const body: Record<string, unknown> = {};
    const errs: Record<string, string> = {};
    for (const f of dataset.fields) {
      const [v, err] = parseCell(f, values[f.key] ?? '');
      if (err) errs[f.key] = err;
      else if (v !== null) body[f.key] = v;
    }
    setErrors(errs);
    if (Object.keys(errs).length === 0) m.mutate(body);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title="Add record"
      description={`Add one ${dataset.kind === 'agent_runs' ? 'agent run' : 'direct task'} to ${dataset.name}. Times are UTC.`}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} onClick={submit}>
            Add record
          </Button>
        </>
      }
    >
      {m.error && <ErrorState error={m.error} title="Record not added" />}
      <div className="form-grid">
        {dataset.fields.map((f) => (
          <Field
            key={f.key}
            label={
              <>
                {f.label}
                {!f.required && <span className="subtle"> · optional</span>}
              </>
            }
            htmlFor={`rec-${f.key}`}
            error={errors[f.key]}
            hint={f.type === 'datetime' ? 'YYYY-MM-DD HH:MM' : undefined}
          >
            {f.type === 'outcome' ? (
              <Select id={`rec-${f.key}`} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} options={OUTCOMES.map((o) => ({ value: o, label: o }))} />
            ) : f.key === 'task_category' || f.key === 'model' ? (
              <Combobox
                id={`rec-${f.key}`}
                freeText
                value={values[f.key] ?? ''}
                invalid={!!errors[f.key]}
                onChange={(v) => setValues((cur) => ({ ...cur, [f.key]: v }))}
                options={(f.key === 'model' ? dataset.facets.model : dataset.facets.task_category).map((o) => ({ value: o.value, label: o.value, meta: count(o.count) }))}
                placeholder={f.key === 'model' ? 'Pick or type a model id' : 'Pick or type a category'}
                inputClassName={f.key === 'model' ? 'mono' : undefined}
              />
            ) : (
              <Input
                id={`rec-${f.key}`}
                value={values[f.key] ?? ''}
                aria-invalid={!!errors[f.key] || undefined}
                inputMode={f.type === 'int' || f.type === 'number' ? 'decimal' : undefined}
                className={f.type === 'int' || f.type === 'number' ? 'tnum' : undefined}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            )}
          </Field>
        ))}
      </div>
    </Dialog>
  );
}

const FILTER_KEYS = ['category', 'outcome', 'model', 'q', 'issue', 'from', 'to'] as const;
const ISSUE_OPTIONS = [
  { value: ALL, label: 'All rows' },
  { value: 'any', label: 'Any issue' },
  { value: 'missing_baseline', label: 'Missing baseline' },
  { value: 'unpriced_model', label: 'Unpriced model' },
  { value: 'failed', label: 'Failed runs' },
];
const ISSUE_LABEL: Record<string, string> = Object.fromEntries(ISSUE_OPTIONS.map((o) => [o.value, o.label.toLowerCase()]));

/** Record filters as URL params, so drill-down links and reloads land on the same rows. */
export function recordFiltersFrom(sp: URLSearchParams): RecordQuery {
  const get = (k: string) => sp.get(k) || undefined;
  return {
    sort: get('sort') ?? 'occurred_at:desc',
    category: get('category'),
    outcome: get('outcome'),
    model: get('model'),
    q: get('q'),
    issue: get('issue'),
    from: get('from'),
    to: get('to'),
  };
}

function RecordsTab({ dataset, onUpload }: { dataset: DatasetDetail; onUpload: () => void }) {
  const [sp, setSp] = useSearchParams();
  const urlQuery = useMemo(() => recordFiltersFrom(sp), [sp]);
  const [search, setSearch] = useState(urlQuery.q ?? '');
  const debounced = useDebounced(search.trim(), 250);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState({ total: 0, totalAll: dataset.record_count, loaded: 0, loadedIds: [] as string[] });
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const invalidate = useInvalidateDataset(dataset.id);

  const setParam = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    setSp(next, { replace: true });
  };
  useEffect(() => {
    if ((urlQuery.q ?? '') !== debounced) setParam({ q: debounced || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  useEffect(() => setSearch(urlQuery.q ?? ''), [urlQuery.q]);

  const query: RecordQuery = urlQuery;
  const filterKey = JSON.stringify(query);
  useEffect(() => setSelected(new Set()), [filterKey]);
  const selLabel = plural(selected.size, 'record');

  const restore = useMutation({
    mutationFn: (rows: RecordRow[]) =>
      api.post<{ items: RecordRow[] }>(`/datasets/${dataset.id}/records`, {
        records: rows.map(({ id: _id, dataset_id: _d, issues: _i, ...rest }) => rest),
      }),
    onSuccess: async (r) => {
      await invalidate();
      toast.success(`Restored ${plural(r.items.length, 'record')}`);
    },
    onError: (e) => toast.error('Could not restore records', (e as Error).message),
  });
  const del = useMutation({
    mutationFn: () => api.post<{ deleted_count: number; deleted: RecordRow[] }>(`/datasets/${dataset.id}/records/bulk-delete`, { ids: [...selected] }),
    onSuccess: async (r) => {
      setConfirm(false);
      setSelected(new Set());
      await invalidate();
      toast.success(`Deleted ${plural(r.deleted_count, 'record')}`, { action: { label: 'Undo', onClick: () => restore.mutate(r.deleted) } });
    },
  });

  const facetOptions = (list: { value: string; count: number }[], allLabel: string) => [
    { value: ALL, label: allLabel },
    ...list.map((f) => ({ value: f.value, label: f.value, meta: count(f.count) })),
  ];
  const filtered = FILTER_KEYS.some((k) => !!query[k]);
  const clearAll = () => {
    setSearch('');
    setParam(Object.fromEntries(FILTER_KEYS.map((k) => [k, undefined])));
  };
  const suggestions = useMemo(() => ({ task_category: dataset.facets.task_category.map((f) => f.value), model: dataset.facets.model.map((f) => f.value) }), [dataset.facets]);

  if (dataset.record_count === 0) {
    return (
      <EmptyState
        title="No records yet"
        actions={
          <>
            <Button variant="primary" icon={<FileUp />} onClick={onUpload}>
              Upload a CSV
            </Button>
            <Button icon={<Plus />} onClick={() => setAdding(true)}>
              Add a record
            </Button>
          </>
        }
      >
        Upload a CSV and map its columns, or add records one at a time.
        <AddRecordDialog open={adding} onOpenChange={setAdding} dataset={dataset} />
      </EmptyState>
    );
  }

  return (
    <div className="stack-md">
      <div className="toolbar" role="group" aria-label="Record filters">
        <SearchInput label="Search records" placeholder="Search ref, actor…" value={search} onChange={setSearch} width={200} />
        <Select
          ariaLabel="Task category"
          value={query.category ?? ALL}
          onChange={(v) => setParam({ category: v })}
          options={facetOptions(dataset.facets.task_category, 'All categories')}
          width={160}
        />
        <Select ariaLabel="Outcome" value={query.outcome ?? ALL} onChange={(v) => setParam({ outcome: v })} options={facetOptions(dataset.facets.outcome, 'All outcomes')} width={130} />
        {dataset.kind === 'agent_runs' && (
          <>
            <Select ariaLabel="Model" value={query.model ?? ALL} onChange={(v) => setParam({ model: v })} options={facetOptions(dataset.facets.model, 'All models')} width={160} />
            <Select ariaLabel="Issues" value={query.issue ?? ALL} onChange={(v) => setParam({ issue: v })} options={ISSUE_OPTIONS} width={150} />
          </>
        )}
        {(query.from || query.to) && (
          <span className="filter-chip" data-testid="date-chip">
            <CalendarDays aria-hidden />
            {query.from && query.to ? `${fmtShortDate(query.from)} – ${fmtDate(query.to)}` : query.from ? `From ${fmtDate(query.from)}` : `Until ${fmtDate(query.to!)}`}
            <button type="button" aria-label="Remove date filter" onClick={() => setParam({ from: undefined, to: undefined })}>
              <X aria-hidden />
            </button>
          </span>
        )}
        <span className="toolbar__spacer" />
        <Button icon={<Plus />} onClick={() => setAdding(true)}>
          Add record
        </Button>
      </div>
      <div className="split records-summary" style={{ justifyContent: 'space-between', minHeight: 32 }}>
        <span aria-live="polite" data-testid="records-count">
          {filtered ? (
            <>
              Showing <strong className="tnum">{count(counts.total)}</strong> of <span className="tnum">{count(counts.totalAll)}</span> records
              {query.issue && query.issue !== ALL ? ` with ${ISSUE_LABEL[query.issue] ?? 'issues'}` : ''}
              {' · '}
              <button type="button" className="link-btn" onClick={clearAll}>
                Clear filters
              </button>
            </>
          ) : (
            <>
              <strong className="tnum">{count(counts.totalAll)}</strong> records · double-click a cell to edit it
            </>
          )}
        </span>
        {selected.size > 0 && (
          <div className="bulk-bar" role="toolbar" aria-label="Selected records" data-testid="bulk-bar">
            <span className="bulk-bar__count">{count(selected.size)} selected</span>
            <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => setConfirm(true)}>
              Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}
      </div>
      <RecordsGrid
        datasetId={dataset.id}
        fields={dataset.fields}
        editable
        query={query}
        onSortChange={(v) => setParam({ sort: v === 'occurred_at:desc' ? undefined : v })}
        selected={selected}
        onSelectedChange={setSelected}
        suggestions={suggestions}
        onCounts={setCounts}
      />
      <AddRecordDialog open={adding} onOpenChange={setAdding} dataset={dataset} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${selLabel}?`}
        description={`The selected ${selLabel} will be removed from ${dataset.name} and from the analysis. You can undo right after.`}
        confirmLabel={`Delete ${selLabel}`}
        loading={del.isPending}
        onConfirm={() => del.mutate()}
      >
        {del.error && <ErrorState error={del.error} title="Not deleted" />}
      </ConfirmDialog>
    </div>
  );
}

// ------------------------------------------------------------------ Details
function DetailsTab({ dataset }: { dataset: DatasetDetail }) {
  const [name, setName] = useState(dataset.name);
  const [description, setDescription] = useState(dataset.description);
  const [sourceNote, setSourceNote] = useState(dataset.source_note);
  const [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const invalidate = useInvalidateDataset(dataset.id);
  const dirty = name !== dataset.name || description !== dataset.description || sourceNote !== dataset.source_note;
  const save = useMutation({
    mutationFn: () => api.patch(`/datasets/${dataset.id}`, { name, description, source_note: sourceNote }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Dataset details saved');
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/datasets/${dataset.id}`),
    onSuccess: async () => {
      setConfirm(false);
      qc.removeQueries({ queryKey: keys.dataset(dataset.id) });
      await invalidate();
      toast.success(`Deleted ${dataset.name}`);
      navigate('/datasets');
    },
  });
  return (
    <div className="stack-lg" style={{ maxWidth: 640 }}>
      <section className="section">
        {save.error && <ErrorState error={save.error} title="Not saved" />}
        <Field label="Name" htmlFor="set-name" error={name.trim() ? null : 'Name is required'}>
          <Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description" htmlFor="set-desc">
          <Textarea id="set-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Source" htmlFor="set-src" hint="Where this data comes from.">
          <Input id="set-src" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} />
        </Field>
        <div className="split">
          <Button variant="primary" disabled={!dirty || !name.trim()} loading={save.isPending} onClick={() => save.mutate()}>
            Save changes
          </Button>
          {dirty && (
            <Button
              variant="ghost"
              onClick={() => {
                setName(dataset.name);
                setDescription(dataset.description);
                setSourceNote(dataset.source_note);
              }}
            >
              Discard
            </Button>
          )}
        </div>
      </section>
      <hr className="rule" />
      <section className="section">
        <div className="section__titles">
          <h2>Delete dataset</h2>
          <p className="section__desc">Removes the dataset and its {plural(dataset.record_count, 'record')}. The workspace analysis updates straight away.</p>
        </div>
        <div>
          <Button variant="danger" icon={<Trash2 />} onClick={() => setConfirm(true)}>
            Delete dataset
          </Button>
        </div>
      </section>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${dataset.name}?`}
        description={`Its ${plural(dataset.record_count, 'record')} will be removed for good.`}
        confirmLabel="Delete dataset"
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

// --------------------------------------------------------------------- Page
export function DatasetDetailPage() {
  const { datasetId = '' } = useParams();
  const q = useDataset(datasetId);
  const [sp, setSp] = useSearchParams();
  const d = q.data;
  const tab = sp.get('tab') ?? 'records';
  const setTab = (t: string) => {
    const next = new URLSearchParams(sp);
    if (t === 'records') next.delete('tab');
    else next.set('tab', t);
    setSp(next, { replace: true });
  };
  const rf = recordFiltersFrom(sp);
  const exportParams = Object.fromEntries(FILTER_KEYS.map((k) => [k, rf[k]]).filter(([, v]) => v)) as Record<string, string>;
  const exportFiltered = Object.keys(exportParams).length > 0 && tab === 'records';
  const crumbs = [{ label: 'Datasets', to: '/datasets' }, ...(d ? [{ label: d.workspace.name, to: `/datasets?workspace=${d.workspace.slug}` }] : [])];

  if (q.isLoading) {
    return (
      <div className="page">
        <PageHeader crumbs={crumbs} title={<Skeleton width={280} height={24} />} />
        <TableSkeleton rows={8} cols={8} />
      </div>
    );
  }
  if (q.error || !d) {
    const status = (q.error as ApiError | null)?.status;
    return (
      <div className="page">
        <PageHeader crumbs={crumbs} title={status === 404 || status === 400 ? 'Dataset not found' : 'Dataset'} />
        {status === 404 || status === 400 ? (
          <EmptyState title="This dataset does not exist">
            It may have been deleted. Go back to <Link to="/datasets">all datasets</Link>.
          </EmptyState>
        ) : (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        )}
      </div>
    );
  }

  const isSample = /^sample data/i.test(d.description);
  return (
    <div className="page">
      <PageHeader
        crumbs={crumbs}
        title={d.name}
        titleAddon={
          <span className="split" style={{ gap: 6 }}>
            <Badge tone={d.kind === 'agent_runs' ? 'accent' : 'neutral'}>{KIND_LABEL[d.kind]}</Badge>
            {isSample && <Badge tone="outline">Sample data</Badge>}
          </span>
        }
        actions={
          <a
            className="btn btn--secondary"
            href={`/api/v1/datasets/${d.id}/export.csv${qs(tab === 'records' ? exportParams : {})}`}
            download
            data-testid="export-csv"
            title={exportFiltered ? 'Exports the rows matching the current filters, with every column' : 'Exports every record with every column'}
          >
            <Download aria-hidden />
            {exportFiltered ? 'Export filtered CSV' : 'Export CSV'}
          </a>
        }
        meta={
          <>
            <MetaItem icon={<Database aria-hidden />}>
              {plural(d.record_count, 'record')} in <Link to={`/w/${d.workspace.slug}`}>{d.workspace.name}</Link>
            </MetaItem>
            <MetaItem icon={<CalendarDays aria-hidden />}>{d.first_at ? `${fmtShortDate(d.first_at)} – ${fmtDate(d.last_at)}` : 'No records yet'}</MetaItem>
            <MetaItem>Updated {relativeTime(d.updated_at)}</MetaItem>
          </>
        }
      />
      {(d.description || d.source_note) && (
        <p className="muted page-lede" style={{ maxWidth: 820 }}>
          {d.description}
          {d.source_note && (
            <>
              {d.description && <br />}
              <span className="subtle">Source: {d.source_note}</span>
            </>
          )}
        </p>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          ariaLabel="Dataset sections"
          tabs={[
            { value: 'records', label: 'Records', count: count(d.record_count) },
            { value: 'upload', label: 'Upload CSV' },
            { value: 'details', label: 'Details' },
          ]}
        />
        <TabsContent value="records" className="tabs__panel">
          <RecordsTab dataset={d} onUpload={() => setTab('upload')} />
        </TabsContent>
        <TabsContent value="upload" className="tabs__panel">
          <UploadWizard dataset={d} onDone={() => setTab('records')} />
        </TabsContent>
        <TabsContent value="details" className="tabs__panel">
          <DetailsTab key={d.updated_at} dataset={d} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
