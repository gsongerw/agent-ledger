import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import { keys, useDatasets } from '../api/queries';
import type { Dataset, DatasetKind } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { canEdit, useCurrentWorkspace } from '../components/WorkspaceLayout';
import { Button, Field, Input, Textarea } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { Dialog, useToast } from '../ui/overlay';
import { count, fmtShortDate, fmtDate, KIND_LABEL, relativeTime } from '../lib/format';

function NewDatasetDialog({ open, onOpenChange, slug }: { open: boolean; onOpenChange: (v: boolean) => void; slug: string }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DatasetKind>('agent_runs');
  const [description, setDescription] = useState('');
  const [sourceNote, setSourceNote] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const m = useMutation({
    mutationFn: () => api.post<Dataset>(`/workspaces/${slug}/datasets`, { name, kind, description, source_note: sourceNote }),
    onSuccess: async (d) => {
      await qc.invalidateQueries({ queryKey: keys.datasets(slug) });
      toast.success(`Created dataset ${d.name}`);
      onOpenChange(false);
      navigate(`/w/${slug}/datasets/${d.id}?tab=upload`);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New dataset"
      description="A dataset holds records of one kind. You can upload a file right after creating it."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} disabled={!name.trim()} onClick={() => m.mutate()}>
            Create dataset
          </Button>
        </>
      }
    >
      <Field label="Name" htmlFor="ds-name" error={m.error?.message}>
        <Input id="ds-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Invoice agent runs – Q4" autoFocus />
      </Field>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field__label" style={{ marginBottom: 6 }}>
          Kind
        </legend>
        <div className="stack-sm">
          <label className="radio-card">
            <input type="radio" name="kind" checked={kind === 'agent_runs'} onChange={() => setKind('agent_runs')} />
            <span>
              <span className="cell-main">Agent runs</span>
              <span className="field__hint" style={{ display: 'block' }}>
                One row per agent run: model, tokens, outcome, optional human baseline.
              </span>
            </span>
          </label>
          <label className="radio-card">
            <input type="radio" name="kind" checked={kind === 'direct_tasks'} onChange={() => setKind('direct_tasks')} />
            <span>
              <span className="cell-main">Direct tasks</span>
              <span className="field__hint" style={{ display: 'block' }}>
                One row per task a person did directly in software, with hands-on minutes.
              </span>
            </span>
          </label>
        </div>
      </fieldset>
      <Field label="Description" htmlFor="ds-desc">
        <Textarea id="ds-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is in this dataset?" />
      </Field>
      <Field label="Source" htmlFor="ds-src" hint="Where the data comes from, e.g. “weekly export from the orchestration logs”.">
        <Input id="ds-src" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}

export function DatasetsPage() {
  const ws = useCurrentWorkspace();
  const q = useDatasets(ws.slug);
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const open = sp.get('new') === '1';
  const setOpen = (v: boolean) => setSp(v ? { new: '1' } : {}, { replace: true });
  const editable = canEdit(ws);
  const rows = q.data?.items ?? [];
  return (
    <div className="page">
      <PageHeader
        crumbs={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: ws.name, to: `/w/${ws.slug}` },
        ]}
        title="Datasets"
        actions={
          editable && (
            <Button variant="primary" size="lg" icon={<Plus />} onClick={() => setOpen(true)}>
              New dataset
            </Button>
          )
        }
        meta={<span>Agent runs and direct-task records that feed the analysis. Archived datasets are excluded.</span>}
      />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <TableSkeleton rows={3} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No datasets yet"
          actions={editable && <Button variant="primary" onClick={() => setOpen(true)}>Create a dataset</Button>}
        >
          {editable
            ? 'Create an agent-runs dataset, upload a CSV or JSON export of your agent logs and map its columns. Add a direct-tasks dataset to compare agents with people doing the work.'
            : 'An editor in this workspace can create datasets and upload agent logs.'}
        </EmptyState>
      ) : (
        <DataTable
          caption="Datasets"
          rows={rows}
          rowKey={(d) => d.id}
          onRowClick={(d) => navigate(`/w/${ws.slug}/datasets/${d.id}`)}
          rowLabel={(d) => `Open dataset ${d.name}`}
          initialSort={{ key: 'name', dir: 'asc' }}
          columns={[
            {
              key: 'name',
              header: 'Name',
              sticky: true,
              sortValue: (d) => d.name.toLowerCase(),
              cell: (d) => (
                <div style={{ maxWidth: 420 }}>
                  <div className="cell-main">{d.name}</div>
                  <div className="cell-sub truncate">{d.description || d.source_note || 'No description'}</div>
                </div>
              ),
            },
            { key: 'kind', header: 'Kind', sortValue: (d) => d.kind, cell: (d) => <Badge tone={d.kind === 'agent_runs' ? 'accent' : 'neutral'}>{KIND_LABEL[d.kind]}</Badge> },
            { key: 'records', header: 'Records', numeric: true, sortValue: (d) => d.record_count, cell: (d) => count(d.record_count) },
            {
              key: 'range',
              header: 'Date range',
              sortValue: (d) => d.first_at,
              cell: (d) => (d.first_at ? `${fmtShortDate(d.first_at)} – ${fmtDate(d.last_at)}` : <span className="subtle">No records</span>),
            },
            { key: 'updated', header: 'Last updated', sortValue: (d) => d.updated_at, cell: (d) => <span className="muted">{relativeTime(d.updated_at)}</span> },
            { key: 'owner', header: 'Owner', sortValue: (d) => d.owner?.name ?? '', cell: (d) => d.owner?.name ?? '—' },
          ]}
        />
      )}
      {editable && <NewDatasetDialog open={open} onOpenChange={setOpen} slug={ws.slug} />}
    </div>
  );
}
