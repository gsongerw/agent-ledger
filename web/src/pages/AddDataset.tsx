import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { api } from '../api/client';
import { ANALYSIS_KEYS, useDataset, useWorkspaces } from '../api/queries';
import type { Dataset, DatasetKind } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { UploadWizard } from '../components/UploadWizard';
import { Button, Field, Input, Select, Textarea } from '../ui/controls';
import { ErrorState, Skeleton, Stepper } from '../ui/display';

const LEAD = ['Name and kind'];
const ALL_STEPS = [...LEAD, 'Upload a CSV', 'Map columns', 'Review errors', 'Import'];

const KINDS: { value: DatasetKind; title: string; hint: string }[] = [
  { value: 'agent_runs', title: 'Agent runs', hint: 'One row per agent run: task category, model, tokens, outcome, and optionally the minutes a person would have needed.' },
  { value: 'direct_tasks', title: 'Direct tasks', hint: 'One row per task a person did directly in the software: task category, hands-on minutes and outcome.' },
];

function DetailsStep({ onCreated }: { onCreated: (d: Dataset) => void }) {
  const [sp] = useSearchParams();
  const workspaces = useWorkspaces();
  const [workspace, setWorkspace] = useState(sp.get('workspace') ?? '');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DatasetKind>(sp.get('kind') === 'direct_tasks' ? 'direct_tasks' : 'agent_runs');
  const [description, setDescription] = useState('');
  const [sourceNote, setSourceNote] = useState('');
  const qc = useQueryClient();
  const ws = workspaces.data?.items.find((w) => w.slug === workspace);
  const m = useMutation({
    mutationFn: () => api.post<Dataset>('/datasets', { workspace_id: ws!.id, name, kind, description, source_note: sourceNote }),
    onSuccess: async (d) => {
      await Promise.all(ANALYSIS_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      onCreated(d);
    },
  });
  const ready = !!ws && name.trim().length > 0;
  return (
    <form
      className="wizard-card stack-md"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) m.mutate();
      }}
    >
      {m.error && <ErrorState error={m.error} title="Dataset not created" />}
      <div className="form-grid">
        <Field label="Workspace" htmlFor="ds-ws" hint="The team whose analysis this data feeds.">
          <Select
            id="ds-ws"
            ariaLabel="Workspace"
            value={workspace || '__none__'}
            onChange={(v) => setWorkspace(v === '__none__' ? '' : v)}
            options={[{ value: '__none__', label: 'Choose a workspace', disabled: true }, ...(workspaces.data?.items ?? []).map((w) => ({ value: w.slug, label: w.name }))]}
          />
        </Field>
        <Field label="Dataset name" htmlFor="ds-name">
          <Input id="ds-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Invoice agent runs, Q4" autoFocus />
        </Field>
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field__label" style={{ marginBottom: 6 }}>
          What does each row describe?
        </legend>
        <div className="form-grid">
          {KINDS.map((k) => (
            <label key={k.value} className="radio-card">
              <input type="radio" name="kind" checked={kind === k.value} onChange={() => setKind(k.value)} />
              <span>
                <span className="cell-main">{k.title}</span>
                <span className="field__hint" style={{ display: 'block' }}>
                  {k.hint}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="form-grid">
        <Field label="Description" htmlFor="ds-desc" hint="Optional.">
          <Textarea id="ds-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is in this dataset?" />
        </Field>
        <Field label="Source" htmlFor="ds-src" hint="Optional. Where the data comes from, e.g. “weekly export from the orchestration logs”.">
          <Input id="ds-src" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} />
        </Field>
      </div>
      <div className="split" style={{ justifyContent: 'space-between' }}>
        <Link to="/datasets">Cancel</Link>
        <Button type="submit" variant="primary" disabled={!ready} loading={m.isPending} icon={<ArrowRight />}>
          Create and upload a CSV
        </Button>
      </div>
    </form>
  );
}

/** Deletes scheduled for datasets whose flow was left; cancelled if the page mounts again (e.g. React StrictMode). */
const pendingCleanup = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * The dataset is created at the first step so the upload can be checked against it. If the
 * flow is left before anything is imported, the empty dataset is deleted again.
 */
function useDeleteIfAbandoned(id: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!id) return;
    const t = pendingCleanup.get(id);
    if (t) clearTimeout(t);
    pendingCleanup.delete(id);
    return () => {
      pendingCleanup.set(
        id,
        setTimeout(() => {
          pendingCleanup.delete(id);
          void api
            .get<Dataset>(`/datasets/${id}`)
            .then((d) => (d.record_count === 0 ? api.delete(`/datasets/${id}`) : null))
            .then(() => Promise.all(ANALYSIS_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] }))))
            .catch(() => undefined);
        }, 200),
      );
    };
  }, [id, qc]);
}

/** Guided flow: name, workspace and kind → upload CSV (or template) → map → review → import. */
export function AddDatasetPage() {
  const [sp, setSp] = useSearchParams();
  const id = sp.get('id') ?? '';
  const navigate = useNavigate();
  const dataset = useDataset(id);
  useDeleteIfAbandoned(id);
  return (
    <div className="page">
      <PageHeader crumbs={[{ label: 'Datasets', to: '/datasets' }]} title="Add dataset" meta={<span>Bring your own agent logs or direct-task records and get the same analysis as the sample teams.</span>} />
      {!id ? (
        <div className="stack-lg" style={{ maxWidth: 1080 }}>
          <Stepper steps={ALL_STEPS} current={0} />
          <DetailsStep onCreated={(d) => setSp({ id: d.id }, { replace: true })} />
        </div>
      ) : dataset.error ? (
        <ErrorState error={dataset.error} onRetry={() => dataset.refetch()} />
      ) : !dataset.data ? (
        <Skeleton height={240} />
      ) : (
        <UploadWizard dataset={dataset.data} leadSteps={LEAD} onDone={() => navigate(`/datasets/${id}`)} />
      )}
    </div>
  );
}
