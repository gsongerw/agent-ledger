import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import { keys, useMe, useWorkspaces } from '../api/queries';
import type { Workspace } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { Button, Field, Input, Textarea } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { Dialog, useToast } from '../ui/overlay';
import { count, fmtDate, ROLE_LABEL } from '../lib/format';

function NewWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [name, setName] = useState('');
  const [bu, setBu] = useState('');
  const [description, setDescription] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const m = useMutation({
    mutationFn: () => api.post<Workspace>('/workspaces', { name, business_unit: bu, description }),
    onSuccess: async (ws) => {
      await Promise.all([qc.invalidateQueries({ queryKey: keys.workspaces }), qc.invalidateQueries({ queryKey: keys.me })]);
      toast.success(`Created ${ws.name}`);
      onOpenChange(false);
      navigate(`/w/${ws.slug}`);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New workspace"
      description="A workspace holds one team's datasets, ROI model and members."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} disabled={name.trim().length < 2} onClick={() => m.mutate()}>
            Create workspace
          </Button>
        </>
      }
    >
      <Field label="Name" htmlFor="ws-name" error={m.error?.message}>
        <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Legal Operations" autoFocus />
      </Field>
      <Field label="Business unit" htmlFor="ws-bu" hint="Used to group workspaces in the roll-up.">
        <Input id="ws-bu" value={bu} onChange={(e) => setBu(e.target.value)} placeholder="e.g. Legal" />
      </Field>
      <Field label="Description" htmlFor="ws-desc">
        <Textarea id="ws-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What work do this team's agents do?" />
      </Field>
    </Dialog>
  );
}

export function WorkspacesPage() {
  const q = useWorkspaces();
  const me = useMe();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const isAdmin = me.data?.user.org_role === 'admin';
  const open = sp.get('new') === '1';
  const setOpen = (v: boolean) => setSp(v ? { new: '1' } : {}, { replace: true });
  const rows = q.data?.items ?? [];
  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Example Corp' }]}
        title="Workspaces"
        actions={
          isAdmin && (
            <Button variant="primary" size="lg" icon={<Plus />} onClick={() => setOpen(true)}>
              New workspace
            </Button>
          )
        }
        meta={<span>{isAdmin ? 'As an org admin you can see and manage every workspace.' : 'Workspaces you are a member of.'}</span>}
      />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={isAdmin ? 'No workspaces yet' : 'You are not a member of any workspace'}
          actions={isAdmin && <Button variant="primary" onClick={() => setOpen(true)}>Create workspace</Button>}
        >
          {isAdmin ? 'Create a workspace, then: create a dataset → map your agent logs → approve an ROI model.' : 'Ask a workspace admin to add you by email.'}
        </EmptyState>
      ) : (
        <DataTable
          caption="Workspaces"
          rows={rows}
          rowKey={(w) => w.id}
          onRowClick={(w) => navigate(`/w/${w.slug}`)}
          rowLabel={(w) => `Open ${w.name}`}
          initialSort={{ key: 'name', dir: 'asc' }}
          columns={[
            {
              key: 'name',
              header: 'Workspace',
              sticky: true,
              sortValue: (w) => w.name.toLowerCase(),
              cell: (w) => (
                <div style={{ maxWidth: 420 }}>
                  <div className="cell-main">{w.name}</div>
                  <div className="cell-sub truncate">{w.description || 'No description'}</div>
                </div>
              ),
            },
            { key: 'bu', header: 'Business unit', sortValue: (w) => w.business_unit, cell: (w) => w.business_unit || '—' },
            { key: 'role', header: 'Your role', cell: (w) => <Badge>{ROLE_LABEL[w.role]}</Badge> },
            { key: 'ds', header: 'Datasets', numeric: true, sortValue: (w) => w.dataset_count, cell: (w) => count(w.dataset_count) },
            { key: 'mem', header: 'Members', numeric: true, sortValue: (w) => w.member_count, cell: (w) => count(w.member_count) },
            {
              key: 'model',
              header: 'ROI model',
              cell: (w) =>
                w.approved_version ? (
                  <span className="split" style={{ gap: 6 }}>
                    <Badge tone="positive">Approved v{w.approved_version}</Badge>
                    {w.draft_version && <Badge tone="warning">Draft v{w.draft_version}</Badge>}
                  </span>
                ) : w.draft_version ? (
                  <Badge tone="warning">Draft v{w.draft_version} only</Badge>
                ) : (
                  <span className="subtle">Not started</span>
                ),
            },
            { key: 'created', header: 'Created', sortValue: (w) => w.created_at, cell: (w) => <span className="muted">{fmtDate(w.created_at)}</span> },
          ]}
        />
      )}
      {isAdmin && <NewWorkspaceDialog open={open} onOpenChange={setOpen} />}
    </div>
  );
}
