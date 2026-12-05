import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, TriangleAlert } from 'lucide-react';
import { api } from '../api/client';
import { keys, useDatasets } from '../api/queries';
import type { Dataset, DatasetKind } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { canEdit, useCurrentWorkspace } from '../components/WorkspaceLayout';
import { Button, Field, Input, Textarea } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { Dialog, useToast } from '../ui/overlay';
import { count, fmtShortDate, fmtDate, KIND_LABEL, relativeTime } from '../lib/format';

function NewDatasetDialog({ open, onOpenChange, slug, initialKind }: { open: boolean; onOpenChange: (v: boolean) => void; slug: string; initialKind: DatasetKind }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DatasetKind>(initialKind);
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
  const initialKind: DatasetKind = sp.get('kind') === 'direct_tasks' ? 'direct_tasks' : 'agent_runs';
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
            <Button variant="primary" icon={<Plus />} onClick={() => setOpen(true)}>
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
          actions={
            editable && (
              <Button variant="primary" onClick={() => setOpen(true)}>
                Create a dataset
              </Button>
            )
          }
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
                <span title={d.description || d.source_note || undefined} className="split" style={{ gap: 6 }}>
                  <span className="cell-main">{d.name}</span>
                  {/^sample data/i.test(d.description) && <Badge tone="outline">Sample data</Badge>}
                </span>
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
            {
              key: 'issues',
              header: 'Issues',
              numeric: true,
              sortValue: (d) => d.issue_count ?? 0,
              cell: (d) =>
                d.kind !== 'agent_runs' ? (
                  <span className="subtle">—</span>
                ) : d.issue_count ? (
                  <Link
                    to={`/w/${ws.slug}/datasets/${d.id}?issue=any`}
                    onClick={(e) => e.stopPropagation()}
                    title="Runs missing a baseline or a token price, or failed"
                    className="issue-link"
                  >
                    <Badge tone="warning">
                      <TriangleAlert aria-hidden />
                      {count(d.issue_count)}
                    </Badge>
                  </Link>
                ) : (
                  <span className="subtle">None</span>
                ),
            },
            {
              key: 'upload',
              header: 'Last upload',
              sortValue: (d) => d.last_upload?.at ?? '',
              cell: (d) =>
                d.last_upload ? (
                  <span className="muted">
                    {relativeTime(d.last_upload.at)}
                    {d.last_upload.by ? ` · ${d.last_upload.by}` : ''}
                  </span>
                ) : (
                  <span className="subtle">Never</span>
                ),
            },
            {
              key: 'analysis',
              header: 'In analysis',
              sortValue: (d) => (d.in_analysis ? 1 : 0),
              cell: (d) => (d.in_analysis === false ? <span className="subtle">No</span> : <span className="muted">Yes</span>),
            },
            { key: 'owner', header: 'Owner', sortValue: (d) => d.owner?.name ?? '', cell: (d) => d.owner?.name ?? '—' },
          ]}
        />
      )}
      {editable && open && <NewDatasetDialog open={open} onOpenChange={setOpen} slug={ws.slug} initialKind={initialKind} />}
    </div>
  );
}
