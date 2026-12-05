import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Archive, CalendarDays, Database, Download, FileUp, PencilLine, Plus, Trash2, User as UserIcon, X } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { api, postDownload, qs, type ApiError } from '../api/client';
import { keys, useDataset, type RecordQuery } from '../api/queries';
import type { CommitResult, DatasetDetail, RecordRow, UploadPreview } from '../api/types';
import { PageHeader, MetaItem } from '../components/PageHeader';
import { RecordsGrid, parseCell } from '../components/RecordsGrid';
import { useCurrentWorkspace } from '../components/WorkspaceLayout';
import { Button, Field, Input, NumberInput, Select, SearchInput, Tabs, TabsContent, TabsList, Textarea } from '../ui/controls';
import { Combobox } from '../ui/combobox';
import { useDebounced } from '../lib/useDebounced';
import { Badge, Banner, EmptyState, ErrorState, NoPermission, Skeleton, Stepper, TableSkeleton } from '../ui/display';
import { ConfirmDialog, Dialog, useToast } from '../ui/overlay';
import { count, fmtDate, fmtShortDate, KIND_LABEL, plural, relativeTime } from '../lib/format';

const NONE = '__none__';
const OUTCOMES = ['success', 'partial', 'failed'];
const ALL = '__all__';

function useInvalidateDataset(id: string, slug: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.records(id) }),
      qc.invalidateQueries({ queryKey: keys.dataset(id) }),
      qc.invalidateQueries({ queryKey: keys.datasets(slug) }),
      qc.invalidateQueries({ queryKey: ['analysis'] }),
      qc.invalidateQueries({ queryKey: ['inputs'] }),
      qc.invalidateQueries({ queryKey: ['rollup'] }),
    ]);
}

// ------------------------------------------------------------------ Records
function AddRecordDialog({ open, onOpenChange, dataset }: { open: boolean; onOpenChange: (v: boolean) => void; dataset: DatasetDetail }) {
  const blank = () =>
    Object.fromEntries(dataset.fields.map((f) => [f.key, f.type === 'outcome' ? 'success' : f.type === 'datetime' ? new Date().toISOString().slice(0, 16).replace('T', ' ') : '']));
  const [values, setValues] = useState<Record<string, string>>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toast = useToast();
  const invalidate = useInvalidateDataset(dataset.id, dataset.workspace.slug);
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

type BulkField = 'task_category' | 'outcome' | 'human_baseline_minutes';

function BulkEditDialog({
  open,
  onOpenChange,
  field,
  dataset,
  countLabel,
  onApply,
  loading,
  error,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  field: BulkField;
  dataset: DatasetDetail;
  countLabel: string;
  onApply: (value: string | number | null) => void;
  loading: boolean;
  error: unknown;
}) {
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState('success');
  const [minutes, setMinutes] = useState<number | null>(null);
  useEffect(() => {
    if (open) {
      setText('');
      setOutcome('success');
      setMinutes(null);
    }
  }, [open]);
  const label = { task_category: 'category', outcome: 'outcome', human_baseline_minutes: 'human baseline' }[field];
  const value = field === 'task_category' ? text.trim() : field === 'outcome' ? outcome : minutes;
  const valid = field === 'task_category' ? !!text.trim() : true;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Set ${label} on ${countLabel}`}
      description={
        field === 'human_baseline_minutes'
          ? 'Leave empty to clear the per-record baseline so the category baseline applies.'
          : 'Every selected record gets the same value. The change is recorded in the activity log.'
      }
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!valid} loading={loading} onClick={() => onApply(value)}>
            Set {label}
          </Button>
        </>
      }
    >
      {!!error && <ErrorState error={error} title="Not updated" />}
      {field === 'task_category' && (
        <Field label="Task category" htmlFor="bulk-cat" hint="Pick an existing category or type a new one.">
          <Combobox
            id="bulk-cat"
            freeText
            value={text}
            onChange={setText}
            options={dataset.facets.task_category.map((f) => ({ value: f.value, label: f.value, meta: count(f.count) }))}
            autoFocus
          />
        </Field>
      )}
      {field === 'outcome' && (
        <Field label="Outcome" htmlFor="bulk-outcome">
          <Select id="bulk-outcome" value={outcome} onChange={setOutcome} options={OUTCOMES.map((o) => ({ value: o, label: o }))} />
        </Field>
      )}
      {field === 'human_baseline_minutes' && (
        <Field label="Human baseline" htmlFor="bulk-min" hint="Minutes a person would spend on this task without the agent.">
          <NumberInput id="bulk-min" unit="min" value={minutes} onChange={setMinutes} placeholder="Empty clears it" />
        </Field>
      )}
    </Dialog>
  );
}

function RecordsTab({ dataset }: { dataset: DatasetDetail }) {
  const editable = dataset.can_edit && !dataset.archived_at;
  const [sp, setSp] = useSearchParams();
  const urlQuery = useMemo(() => recordFiltersFrom(sp), [sp]);
  const [search, setSearch] = useState(urlQuery.q ?? '');
  const debounced = useDebounced(search.trim(), 250);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [counts, setCounts] = useState({ total: 0, totalAll: dataset.record_count, loaded: 0, loadedIds: [] as string[] });
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bulkField, setBulkField] = useState<BulkField | null>(null);
  const toast = useToast();
  const invalidate = useInvalidateDataset(dataset.id, dataset.workspace.slug);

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
  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
  }, [filterKey]);

  const filterParams = Object.fromEntries(FILTER_KEYS.map((k) => [k, query[k]]).filter(([, v]) => v)) as Record<string, string>;
  const selection = allMatching ? { filter: filterParams } : { ids: [...selected] };
  const selCount = allMatching ? counts.total : selected.size;
  const selLabel = plural(selCount, 'record');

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
    mutationFn: () => api.post<{ deleted_count: number; deleted: RecordRow[] }>(`/datasets/${dataset.id}/records/bulk-delete`, { selection }),
    onSuccess: async (r) => {
      setConfirm(false);
      setSelected(new Set());
      setAllMatching(false);
      await invalidate();
      toast.success(`Deleted ${plural(r.deleted_count, 'record')}`, { action: { label: 'Undo', onClick: () => restore.mutate(r.deleted) } });
    },
  });
  const bulk = useMutation({
    mutationFn: (v: { field: BulkField; value: string | number | null }) =>
      api.post<{ updated_count: number }>(`/datasets/${dataset.id}/records/bulk-update`, { selection, set: { [v.field]: v.value } }),
    onSuccess: async (r, v) => {
      setBulkField(null);
      await invalidate();
      const label = { task_category: 'category', outcome: 'outcome', human_baseline_minutes: 'human baseline' }[v.field];
      toast.success(`Updated ${label} on ${plural(r.updated_count, 'record')}`);
    },
  });
  const exportSelected = async () => {
    try {
      if (allMatching) {
        window.location.href = `/api/v1/datasets/${dataset.id}/export.csv${qs(filterParams)}`;
        return;
      }
      await postDownload(`/datasets/${dataset.id}/export.csv`, { ids: [...selected] }, `${dataset.name}-selected.csv`);
    } catch (e) {
      toast.error('Export failed', (e as Error).message);
    }
  };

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
  const allLoadedSelected = !allMatching && counts.loaded > 0 && selected.size === counts.loaded && counts.loadedIds.every((id) => selected.has(id));

  if (dataset.record_count === 0) {
    return (
      <EmptyState
        title="No records yet"
        actions={
          editable && (
            <>
              <Link className="btn btn--primary" to="?tab=upload">
                <FileUp aria-hidden />
                Upload a file
              </Link>
              <Button icon={<Plus />} onClick={() => setAdding(true)}>
                Add a record
              </Button>
            </>
          )
        }
      >
        {editable ? 'Upload a CSV or JSON export and map its columns, or add records one at a time.' : 'An editor in this workspace can upload records to this dataset.'}
        {editable && <AddRecordDialog open={adding} onOpenChange={setAdding} dataset={dataset} />}
      </EmptyState>
    );
  }

  return (
    <div className="stack-md">
      <div className="toolbar" role="group" aria-label="Record filters">
        <SearchInput label="Search records" placeholder="Search ref, actor, category…" value={search} onChange={setSearch} width={220} />
        <Select
          ariaLabel="Task category"
          value={query.category ?? ALL}
          onChange={(v) => setParam({ category: v })}
          options={facetOptions(dataset.facets.task_category, 'All categories')}
          width={180}
        />
        <Select
          ariaLabel="Outcome"
          value={query.outcome ?? ALL}
          onChange={(v) => setParam({ outcome: v })}
          options={facetOptions(dataset.facets.outcome, 'All outcomes')}
          width={140}
        />
        {dataset.kind === 'agent_runs' && (
          <>
            <Select ariaLabel="Model" value={query.model ?? ALL} onChange={(v) => setParam({ model: v })} options={facetOptions(dataset.facets.model, 'All models')} width={170} />
            <Select ariaLabel="Issues" value={query.issue ?? ALL} onChange={(v) => setParam({ issue: v })} options={ISSUE_OPTIONS} width={160} />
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
        {filtered && (
          <Button variant="ghost" onClick={clearAll}>
            Clear filters
          </Button>
        )}
        <span className="toolbar__spacer" />
        {editable && (
          <Button icon={<Plus />} onClick={() => setAdding(true)}>
            Add record
          </Button>
        )}
      </div>
      <div className="split records-summary" style={{ justifyContent: 'space-between', minHeight: 32 }}>
        <span aria-live="polite" data-testid="records-count">
          {filtered ? (
            <>
              Showing <strong className="tnum">{count(counts.total)}</strong> of <span className="tnum">{count(counts.totalAll)}</span> records
              {query.issue && query.issue !== ALL ? ` with ${ISSUE_LABEL[query.issue] ?? 'issues'}` : ''}
            </>
          ) : (
            <>
              <strong className="tnum">{count(counts.totalAll)}</strong> records
            </>
          )}
        </span>
        {editable && selCount > 0 && (
          <div className="bulk-bar" role="toolbar" aria-label="Bulk actions" data-testid="bulk-bar">
            <span className="bulk-bar__count">{allMatching ? `All ${selLabel} matching selected` : `${count(selCount)} selected`}</span>
            {allLoadedSelected && counts.total > counts.loaded && (
              <Button variant="ghost" size="sm" onClick={() => setAllMatching(true)}>
                Select all {count(counts.total)} matching
              </Button>
            )}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button size="sm" icon={<PencilLine />}>
                  Set…
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="menu" align="end" sideOffset={4}>
                  <DropdownMenu.Item className="menu__item" onSelect={() => setBulkField('task_category')}>
                    Category
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu__item" onSelect={() => setBulkField('outcome')}>
                    Outcome
                  </DropdownMenu.Item>
                  {dataset.kind === 'agent_runs' && (
                    <DropdownMenu.Item className="menu__item" onSelect={() => setBulkField('human_baseline_minutes')}>
                      Human baseline
                    </DropdownMenu.Item>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <Button size="sm" icon={<Download />} onClick={exportSelected}>
              Export
            </Button>
            <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => setConfirm(true)}>
              Delete
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelected(new Set());
                setAllMatching(false);
              }}
            >
              Clear
            </Button>
          </div>
        )}
      </div>
      <RecordsGrid
        datasetId={dataset.id}
        fields={dataset.fields}
        editable={editable}
        query={query}
        onSortChange={(v) => setParam({ sort: v === 'occurred_at:desc' ? undefined : v })}
        selected={selected}
        onSelectedChange={setSelected}
        allMatching={allMatching}
        onAllMatchingChange={setAllMatching}
        suggestions={suggestions}
        onCounts={setCounts}
      />
      {editable && <AddRecordDialog open={adding} onOpenChange={setAdding} dataset={dataset} />}
      {bulkField && (
        <BulkEditDialog
          open
          onOpenChange={(o) => {
            if (!o) {
              setBulkField(null);
              bulk.reset();
            }
          }}
          field={bulkField}
          dataset={dataset}
          countLabel={selLabel}
          loading={bulk.isPending}
          error={bulk.error}
          onApply={(value) => bulk.mutate({ field: bulkField, value })}
        />
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${selLabel}?`}
        description={`The selected ${selLabel} will be removed from ${dataset.name} and from every analysis that uses it. You can undo right after.`}
        confirmLabel={`Delete ${selLabel}`}
        loading={del.isPending}
        onConfirm={() => del.mutate()}
      >
        {del.error && <ErrorState error={del.error} title="Not deleted" />}
      </ConfirmDialog>
    </div>
  );
}

// ------------------------------------------------------------------- Upload
const UPLOAD_STEPS = ['Choose file', 'Map columns', 'Review & import'];

function UploadTab({ dataset, onDone }: { dataset: DatasetDetail; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const [over, setOver] = useState(false);
  const [result, setResult] = useState<CommitResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const invalidate = useInvalidateDataset(dataset.id, dataset.workspace.slug);
  const toast = useToast();

  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post<UploadPreview>(`/datasets/${dataset.id}/upload/preview`, fd);
    },
    onSuccess: (p) => {
      setPreview(p);
      setMapping(p.mapping);
      setStep(1);
    },
  });
  const validate = useMutation({
    mutationFn: () => api.post<UploadPreview>(`/datasets/${dataset.id}/upload/validate`, { upload_id: preview!.upload_id, mapping }),
    onSuccess: (p) => {
      setPreview(p);
      setStep(2);
    },
  });
  const commit = useMutation({
    mutationFn: () => api.post<CommitResult>(`/datasets/${dataset.id}/upload/commit`, { upload_id: preview!.upload_id, mapping, mode }),
    onSuccess: async (r) => {
      setResult(r);
      setStep(3);
      await invalidate();
      toast.success(`Imported ${plural(r.inserted, 'record')}`);
    },
  });

  const reset = () => {
    setStep(0);
    setPreview(null);
    setMapping({});
    setResult(null);
    setMode('append');
    upload.reset();
    validate.reset();
    commit.reset();
  };
  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) upload.mutate(f);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files);
  };

  const used = new Set(Object.values(mapping).filter(Boolean));
  const missingRequired = preview?.fields.filter((f) => f.required && !mapping[f.key]) ?? [];
  const unmappedColumns = preview?.columns.filter((c) => !used.has(c.name)) ?? [];

  return (
    <div className="stack-lg" style={{ maxWidth: 1080 }}>
      <Stepper steps={UPLOAD_STEPS} current={Math.min(step, 3)} />

      {step === 0 && (
        <>
          {upload.error && <ErrorState error={upload.error} title="Could not read the file" />}
          <label className="dropzone" data-over={over} onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={onDrop}>
            {upload.isPending ? <span className="spinner" aria-hidden /> : <FileUp aria-hidden />}
            <span className="cell-main">{upload.isPending ? 'Reading file…' : 'Drop a CSV or JSON file here, or choose one'}</span>
            <span className="muted">
              Up to 20 MB. JSON can be an array of objects or {'{'} "records": [...] {'}'}. We suggest a column mapping next; nothing is saved until you import.
            </span>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="sr-only"
              aria-label="Choose a CSV or JSON file"
              data-testid="upload-input"
              onChange={(e) => pick(e.target.files)}
            />
            <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={upload.isPending}>
              Choose file
            </Button>
          </label>
          <p className="caption subtle">
            Expected fields for {KIND_LABEL[dataset.kind]?.toLowerCase()}: {dataset.fields.map((f) => f.label + (f.required ? '*' : '')).join(', ')}. * required.{' '}
            <a href={`/api/v1/datasets/${dataset.id}/template.csv`} download>
              Download a CSV template
            </a>
          </p>
        </>
      )}

      {step === 1 && preview && (
        <>
          <Banner tone="info" title={`${preview.filename} · ${plural(preview.row_count, 'row')} · ${plural(preview.columns.length, 'column')}`}>
            {preview.mapping_source === 'remembered' ? 'We reused the column mapping from the last import into this dataset. ' : 'We matched columns by name. '}
            Check each field, then review the rows before importing. Columns you leave unmapped are kept as extra data on each record.
          </Banner>
          {validate.error && <ErrorState error={validate.error} title="Mapping not valid" />}
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Column mapping</caption>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Column in your file</th>
                  <th scope="col">Sample values</th>
                </tr>
              </thead>
              <tbody>
                {preview.fields.map((f) => {
                  const col = mapping[f.key] ?? null;
                  const samples = preview.columns.find((c) => c.name === col)?.samples ?? [];
                  return (
                    <tr key={f.key} data-testid={`map-${f.key}`}>
                      <td>
                        <span className="cell-main">{f.label}</span> {f.required ? <Badge tone="outline">Required</Badge> : <span className="subtle">optional</span>}
                      </td>
                      <td style={{ width: 280 }}>
                        <Select
                          ariaLabel={`Column for ${f.label}`}
                          value={col ?? NONE}
                          onChange={(v) => setMapping({ ...mapping, [f.key]: v === NONE ? null : v })}
                          width={260}
                          options={[
                            { value: NONE, label: 'Not mapped' },
                            ...preview.columns.map((c) => ({
                              value: c.name,
                              label: c.name,
                              meta: c.inferred_type,
                              disabled: used.has(c.name) && col !== c.name,
                            })),
                          ]}
                        />
                      </td>
                      <td className="muted truncate" style={{ maxWidth: 360 }}>
                        {samples.length ? samples.join(' · ') : <span className="subtle">{col ? 'No values' : '—'}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {unmappedColumns.length > 0 && <p className="caption muted">Kept as extra data: {unmappedColumns.map((c) => c.name).join(', ')}</p>}
          <div className="split" style={{ justifyContent: 'space-between' }}>
            <Button onClick={reset}>Choose another file</Button>
            <div className="split">
              {missingRequired.length > 0 && <span className="muted">Map {missingRequired.map((f) => f.label).join(', ')} to continue</span>}
              <Button variant="primary" disabled={missingRequired.length > 0} loading={validate.isPending} onClick={() => validate.mutate()}>
                Review rows
              </Button>
            </div>
          </div>
        </>
      )}

      {step === 2 && preview && (
        <>
          {preview.validation.error_count === 0 ? (
            <Banner tone="positive" title={`All ${count(preview.row_count)} rows are valid`}>
              Ready to import into {dataset.name}.{preview.warnings?.length ? ' Check the warnings below: they do not block the import but affect the analysis.' : ''}
            </Banner>
          ) : (
            <Banner
              tone="error"
              title={`${count(preview.validation.error_count)} ${preview.validation.error_count === 1 ? 'row has' : 'rows have'} errors · ${count(preview.validation.valid_count)} valid`}
            >
              Rows with errors are skipped on import. Fix them in your file and upload again, or import the valid rows now.
            </Banner>
          )}
          {preview.warnings?.length > 0 && (
            <section className="section" aria-labelledby="upload-warnings">
              <div className="section__titles">
                <h2 id="upload-warnings">
                  Warnings <span className="subtle tnum">{preview.warnings.length}</span>
                </h2>
                <p className="section__desc">These rows import fine, but the analysis treats them specially until you fix the model.</p>
              </div>
              <ul className="warning-list" data-testid="upload-warnings">
                {preview.warnings.map((w) => (
                  <li key={`${w.kind}-${w.value}`}>
                    <AlertTriangle aria-hidden />
                    <span style={{ flex: 1 }}>{w.message}</span>
                    {w.kind === 'unpriced_model' ? (
                      <Link to={`/w/${dataset.workspace.slug}/model?addPrice=${encodeURIComponent(w.value)}`}>Add price</Link>
                    ) : (
                      <Link to={`/w/${dataset.workspace.slug}/model?addBaseline=${encodeURIComponent(w.value)}`}>Add baseline</Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="section">
            <div className="section__titles">
              <h2>First {Math.min(20, preview.row_count)} rows</h2>
              <p className="section__desc">As they will be stored. Problem cells are highlighted.</p>
            </div>
            <div className="table-wrap" style={{ maxHeight: 420 }}>
              <table className="table table--compact">
                <caption className="sr-only">Mapped rows preview</caption>
                <thead>
                  <tr>
                    <th scope="col" className="num">
                      Row
                    </th>
                    {preview.fields
                      .filter((f) => mapping[f.key])
                      .map((f) => (
                        <th key={f.key} scope="col">
                          {f.label}
                        </th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.row} className={r.errors.length ? 'row-error' : undefined}>
                      <td className="num subtle">{r.row}</td>
                      {preview.fields
                        .filter((f) => mapping[f.key])
                        .map((f) => {
                          const err = r.errors.find((e) => e.field === f.key);
                          const v = r.raw[mapping[f.key]!] ?? '';
                          return (
                            <td key={f.key} className={err ? 'cell-error' : undefined} title={err?.message}>
                              {v || <span className="subtle">—</span>}
                            </td>
                          );
                        })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {preview.validation.errors.length > 0 && (
            <section className="section">
              <div className="section__titles">
                <h2>
                  Errors <span className="subtle tnum">{count(preview.validation.error_count)}</span>
                </h2>
                <p className="section__desc">
                  {preview.validation.errors.length < preview.validation.error_count ? `Showing the first ${preview.validation.errors.length}. ` : ''}Each row is listed once per
                  problem field.
                </p>
              </div>
              <div className="table-wrap" style={{ maxHeight: 280 }}>
                <table className="table table--compact">
                  <caption className="sr-only">Row errors</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="num">
                        Row
                      </th>
                      <th scope="col">Column</th>
                      <th scope="col">Value</th>
                      <th scope="col">Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.validation.errors.map((e, i) => (
                      <tr key={`${e.row}-${e.field}-${i}`}>
                        <td className="num">{e.row}</td>
                        <td>{e.column ?? preview.fields.find((f) => f.key === e.field)?.label}</td>
                        <td className="mono">{e.value || <span className="subtle">empty</span>}</td>
                        <td className="wrap">{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="field__label" style={{ marginBottom: 6 }}>
              Import mode
            </legend>
            <div className="form-grid">
              <label className="radio-card">
                <input type="radio" name="mode" checked={mode === 'append'} onChange={() => setMode('append')} />
                <span>
                  <span className="cell-main">Append</span>
                  <span className="field__hint" style={{ display: 'block' }}>
                    Add these rows to the {count(dataset.record_count)} existing records.
                  </span>
                </span>
              </label>
              <label className="radio-card">
                <input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                <span>
                  <span className="cell-main">Replace</span>
                  <span className="field__hint" style={{ display: 'block' }}>
                    Delete the {count(dataset.record_count)} existing records first.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>
          {commit.error && <ErrorState error={commit.error} title="Import failed" />}
          <div className="split" style={{ justifyContent: 'space-between' }}>
            <Button onClick={() => setStep(1)}>Back to mapping</Button>
            <Button variant={mode === 'replace' ? 'danger' : 'primary'} disabled={preview.validation.valid_count === 0} loading={commit.isPending} onClick={() => commit.mutate()}>
              {mode === 'replace' ? 'Replace with' : 'Import'} {plural(preview.validation.valid_count, 'valid row')}
            </Button>
          </div>
        </>
      )}

      {step === 3 && result && (
        <EmptyState
          title={`Imported ${plural(result.inserted, 'record')}`}
          actions={
            <>
              <Button variant="primary" onClick={onDone}>
                View records
              </Button>
              <Button onClick={reset}>Upload another file</Button>
            </>
          }
        >
          {result.replaced > 0 && `Replaced ${plural(result.replaced, 'existing record')}. `}
          {result.rejected_count > 0 ? `${plural(result.rejected_count, 'row')} with errors ${result.rejected_count === 1 ? 'was' : 'were'} skipped. ` : 'No rows were skipped. '}
          The column mapping is saved on the dataset and the analysis is updated.
        </EmptyState>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- Settings
function SettingsTab({ dataset }: { dataset: DatasetDetail }) {
  const [name, setName] = useState(dataset.name);
  const [description, setDescription] = useState(dataset.description);
  const [sourceNote, setSourceNote] = useState(dataset.source_note);
  const [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const invalidate = useInvalidateDataset(dataset.id, dataset.workspace.slug);
  const dirty = name !== dataset.name || description !== dataset.description || sourceNote !== dataset.source_note;
  const save = useMutation({
    mutationFn: () => api.patch(`/datasets/${dataset.id}`, { name, description, source_note: sourceNote }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Dataset details saved');
    },
  });
  const archive = useMutation({
    mutationFn: () => api.delete(`/datasets/${dataset.id}`),
    onSuccess: async () => {
      setConfirm(false);
      await invalidate();
      qc.removeQueries({ queryKey: keys.dataset(dataset.id) });
      toast.success(`Archived ${dataset.name}`);
      navigate(`/w/${dataset.workspace.slug}/datasets`);
    },
  });
  return (
    <div className="stack-lg" style={{ maxWidth: 640 }}>
      <section className="section">
        <div className="section__titles">
          <h2>Details</h2>
        </div>
        {save.error && <ErrorState error={save.error} title="Not saved" />}
        <Field label="Name" htmlFor="set-name" error={name.trim() ? null : 'Name is required'}>
          <Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description" htmlFor="set-desc">
          <Textarea id="set-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Source" htmlFor="set-src" hint="Where this data comes from and how often it is refreshed.">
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
          <h2>Archive dataset</h2>
          <p className="section__desc">Archived datasets are excluded from analysis and hidden from the list. Records are kept, and the action is recorded in the activity log.</p>
        </div>
        <div>
          <Button variant="danger" icon={<Archive />} onClick={() => setConfirm(true)}>
            Archive dataset
          </Button>
        </div>
      </section>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Archive ${dataset.name}?`}
        description={`Its ${plural(dataset.record_count, 'record')} will stop counting toward this workspace's ROI from now on.`}
        confirmLabel="Archive dataset"
        loading={archive.isPending}
        onConfirm={() => archive.mutate()}
      />
    </div>
  );
}

// --------------------------------------------------------------------- Page
export function DatasetDetailPage() {
  const ws = useCurrentWorkspace();
  const { datasetId = '' } = useParams();
  const q = useDataset(datasetId);
  const [sp, setSp] = useSearchParams();
  const d = q.data;
  const editable = !!d?.can_edit && !d.archived_at;
  const tabParam = sp.get('tab') ?? 'records';
  const tab = !editable && tabParam !== 'records' ? 'records' : tabParam;
  const setTab = (t: string) => {
    const next = new URLSearchParams(sp);
    if (t === 'records') next.delete('tab');
    else next.set('tab', t);
    setSp(next, { replace: true });
  };
  const rf = recordFiltersFrom(sp);
  const exportParams = Object.fromEntries(FILTER_KEYS.map((k) => [k, rf[k]]).filter(([, v]) => v)) as Record<string, string>;
  const exportFiltered = Object.keys(exportParams).length > 0;
  const crumbs = [
    { label: 'Workspaces', to: '/workspaces' },
    { label: ws.name, to: `/w/${ws.slug}` },
    { label: 'Datasets', to: `/w/${ws.slug}/datasets` },
  ];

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
        <PageHeader crumbs={crumbs} title={status === 404 ? 'Dataset not found' : 'Dataset'} />
        {status === 404 ? (
          <EmptyState title="This dataset does not exist">
            It may have been archived. Go back to <Link to={`/w/${ws.slug}/datasets`}>the datasets in {ws.name}</Link>.
          </EmptyState>
        ) : status === 403 ? (
          <NoPermission title="You cannot open this dataset">It belongs to a workspace you are not a member of.</NoPermission>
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
            {d.archived_at && <Badge tone="warning">Archived</Badge>}
          </span>
        }
        actions={
          <a
            className="btn btn--secondary"
            href={`/api/v1/datasets/${d.id}/export.csv${qs(tab === 'records' ? exportParams : {})}`}
            download
            title={
              exportFiltered && tab === 'records'
                ? 'Exports the rows matching the current filters, with every column including extra data'
                : 'Exports every record with every column, including extra data'
            }
          >
            <Download aria-hidden />
            {exportFiltered && tab === 'records' ? 'Export filtered CSV' : 'Export CSV'}
          </a>
        }
        meta={
          <>
            <MetaItem icon={<Database aria-hidden />}>{plural(d.record_count, 'record')}</MetaItem>
            <MetaItem icon={<CalendarDays aria-hidden />}>{d.first_at ? `${fmtShortDate(d.first_at)} – ${fmtDate(d.last_at)}` : 'No records yet'}</MetaItem>
            {d.owner && <MetaItem icon={<UserIcon aria-hidden />}>Owner {d.owner.name}</MetaItem>}
            <MetaItem>Updated {relativeTime(d.updated_at)}</MetaItem>
          </>
        }
      />
      {(d.description || d.source_note) && (
        <p className="muted" style={{ maxWidth: 820, marginTop: -8 }}>
          {d.description}
          {d.source_note && <span className="subtle"> · Source: {d.source_note}</span>}
        </p>
      )}
      {d.archived_at && (
        <Banner tone="warning" title="This dataset is archived">
          It is read-only and excluded from analysis.
        </Banner>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          ariaLabel="Dataset sections"
          tabs={[
            { value: 'records', label: 'Records', count: count(d.record_count) },
            ...(editable
              ? [
                  { value: 'upload', label: 'Upload' },
                  { value: 'settings', label: 'Settings' },
                ]
              : []),
          ]}
        />
        <TabsContent value="records" className="tabs__panel">
          <RecordsTab dataset={d} />
        </TabsContent>
        {editable && (
          <>
            <TabsContent value="upload" className="tabs__panel">
              <UploadTab dataset={d} onDone={() => setTab('records')} />
            </TabsContent>
            <TabsContent value="settings" className="tabs__panel">
              <SettingsTab key={d.updated_at} dataset={d} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
