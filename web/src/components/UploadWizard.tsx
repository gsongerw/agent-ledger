import { useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileUp } from 'lucide-react';
import { api } from '../api/client';
import { ANALYSIS_KEYS, keys } from '../api/queries';
import type { CommitResult, DatasetDetail, UploadPreview } from '../api/types';
import { Button, Select } from '../ui/controls';
import { Badge, Banner, EmptyState, ErrorState, Stepper } from '../ui/display';
import { useToast } from '../ui/overlay';
import { count, KIND_LABEL, plural } from '../lib/format';

const NONE = '__none__';

/** Everything that can change when a dataset's records change. */
export function useInvalidateDataset(id: string) {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: keys.records(id) }), qc.invalidateQueries({ queryKey: keys.dataset(id) }), ...ANALYSIS_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] }))]);
}

const UPLOAD_STEPS = ['Upload a CSV', 'Map columns', 'Review errors', 'Import'];

/**
 * Upload → map → review → import, for one dataset. `leadSteps` lets the Add dataset
 * flow show its own first step ("Name and kind") in the same stepper.
 */
export function UploadWizard({ dataset, onDone, leadSteps = [] }: { dataset: DatasetDetail; onDone: () => void; leadSteps?: string[] }) {
  const [step, setStep] = useState(0);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const [over, setOver] = useState(false);
  const [result, setResult] = useState<CommitResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const invalidate = useInvalidateDataset(dataset.id);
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
      <Stepper steps={[...leadSteps, ...UPLOAD_STEPS]} current={leadSteps.length + (result ? 4 : step)} />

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
            {KIND_LABEL[dataset.kind]} need {dataset.fields
              .filter((f) => f.required)
              .map((f) => f.label)
              .join(', ')}
            . Optional: {dataset.fields
              .filter((f) => !f.required)
              .map((f) => f.label)
              .join(', ')}
            .{' '}
            <a href={`/api/v1/datasets/${dataset.id}/template.csv`} download data-testid="template-link">
              <Download aria-hidden className="inline-icon" />
              Download the CSV template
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
                <p className="section__desc">These rows import, but the analysis cannot fully value them until you add the missing price or baseline in the ROI assumptions.</p>
              </div>
              <ul className="warning-list" data-testid="upload-warnings">
                {preview.warnings.map((w) => (
                  <li key={`${w.kind}-${w.value}`}>
                    <AlertTriangle aria-hidden />
                    <span style={{ flex: 1 }}>{w.message}</span>
                    {w.kind === 'unpriced_model' ? (
                      <Link to={`/w/${dataset.workspace.slug}/assumptions?addPrice=${encodeURIComponent(w.value)}`}>Add price</Link>
                    ) : (
                      <Link to={`/w/${dataset.workspace.slug}/assumptions?addBaseline=${encodeURIComponent(w.value)}`}>Add baseline</Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="section">
            <div className="section__titles">
              <h2>First {Math.min(20, preview.row_count)} rows</h2>
              <p className="section__desc">Valid rows show the values as they will be stored (dates in UTC, numbers and outcomes cleaned up). Rows with errors show the file’s values, with the problem cells highlighted.</p>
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
                          const stored = r.stored?.[f.key];
                          const v = r.stored ? (stored === null || stored === undefined ? '' : f.key === 'occurred_at' ? String(stored).slice(0, 16).replace('T', ' ') : String(stored)) : (r.raw[mapping[f.key]!] ?? '');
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
              <Link className="btn btn--secondary" to={`/w/${dataset.workspace.slug}`}>
                See the {dataset.workspace.name} analysis
              </Link>
              <Button onClick={reset}>Upload another file</Button>
            </>
          }
        >
          {result.replaced > 0 && `Replaced ${plural(result.replaced, 'existing record')}. `}
          {result.rejected_count > 0 ? `${plural(result.rejected_count, 'row')} with errors ${result.rejected_count === 1 ? 'was' : 'were'} skipped. ` : 'No rows were skipped. '}
          The column mapping is saved for next time, and the workspace analysis already includes the new records.
        </EmptyState>
      )}
    </div>
  );
}

