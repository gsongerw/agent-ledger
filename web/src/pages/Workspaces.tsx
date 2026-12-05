import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import { keys, useMe, useUsers, useWorkspaces } from '../api/queries';
import type { Workspace } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { Button, Field, Input, SearchInput, Textarea } from '../ui/controls';
import { Combobox } from '../ui/combobox';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { Tooltip } from '../ui/overlay';
import { SetupChip } from '../components/SetupChecklist';
import { Dialog, useToast } from '../ui/overlay';
import { count, money, ratio, relativeTime, ROLE_LABEL } from '../lib/format';

function NewWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [name, setName] = useState('');
  const [bu, setBu] = useState('');
  const [description, setDescription] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const users = useUsers(open);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const m = useMutation({
    mutationFn: () => api.post<Workspace>('/workspaces', { name, business_unit: bu, description, ...(adminEmail.trim() ? { admin_email: adminEmail.trim() } : {}) }),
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
      <Field label="Workspace admin" htmlFor="ws-admin" hint="Optional. This person manages members and approves the team's ROI model. You can add one later.">
        <Combobox
          id="ws-admin"
          freeText
          value={adminEmail}
          onChange={setAdminEmail}
          placeholder="Search people or type an email"
          options={(users.data?.items ?? []).map((u) => ({ value: u.email, label: u.name, meta: u.email, keywords: u.email }))}
        />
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
  const [search, setSearch] = useState('');
  const all = q.data?.items ?? [];
  const term = search.trim().toLowerCase();
  const rows = term ? all.filter((w) => `${w.name} ${w.business_unit} ${w.description}`.toLowerCase().includes(term)) : all;
  const pendingCount = all.filter((w) => w.pending_approval).length;
  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Example Corp' }]}
        title="Workspaces"
        actions={
          isAdmin && (
            <Button variant="primary" icon={<Plus />} onClick={() => setOpen(true)}>
              New workspace
            </Button>
          )
        }
        meta={
          <span>
            {isAdmin ? 'As an org admin you can see and manage every workspace.' : 'Workspaces you are a member of.'}
            {pendingCount > 0 ? ` ${pendingCount} awaiting model approval.` : ''}
          </span>
        }
      />
      {all.length > 6 || term ? (
        <div className="toolbar">
          <SearchInput label="Search workspaces" placeholder="Search name or business unit" value={search} onChange={setSearch} width={260} />
          {term && (
            <span className="muted">
              Showing {rows.length} of {all.length}
            </span>
          )}
        </div>
      ) : null}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : all.length === 0 ? (
        <EmptyState
          title={isAdmin ? 'No workspaces yet' : 'You are not a member of any workspace'}
          actions={
            isAdmin && (
              <Button variant="primary" onClick={() => setOpen(true)}>
                Create workspace
              </Button>
            )
          }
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
                <span title={w.description || undefined}>
                  <span className="cell-main">{w.name}</span>
                  {w.business_unit && <span className="subtle"> · {w.business_unit}</span>}
                </span>
              ),
            },
            {
              key: 'role',
              header: 'Your role',
              sortValue: (w) => ['viewer', 'editor', 'admin'].indexOf(w.role),
              cell: (w) => <span className={`role-chip role-chip--${w.role}`}>{ROLE_LABEL[w.role]}</span>,
            },
            {
              key: 'net',
              header: 'Net 90D',
              numeric: true,
              sortValue: (w) => w.last_90d?.net_usd ?? null,
              cell: (w) =>
                w.last_90d ? (
                  <Tooltip content={`ROI ${ratio(w.last_90d.roi_ratio)} over the last 90 days, approved model`}>
                    <span tabIndex={0} className={w.last_90d.net_usd < 0 ? 'neg' : undefined}>
                      {money(w.last_90d.net_usd)}
                    </span>
                  </Tooltip>
                ) : (
                  <span className="subtle">—</span>
                ),
            },
            {
              key: 'model',
              header: 'ROI model',
              sortValue: (w) => (w.pending_approval ? 0 : w.approved_version ? 1 : 2),
              cell: (w) => (
                <span className="split" style={{ gap: 6 }}>
                  {w.approved_version ? <Badge tone="positive">Approved v{w.approved_version}</Badge> : <Badge tone="outline">No approved model</Badge>}
                  {w.pending_approval ? (
                    <Badge tone="accent" title={w.pending_approval.submitted_to ? `Waiting for ${w.pending_approval.submitted_to}` : undefined}>
                      v{w.pending_approval.version} awaiting approval
                    </Badge>
                  ) : (
                    w.draft_version && <Badge tone="warning">Draft v{w.draft_version}</Badge>
                  )}
                </span>
              ),
            },
            { key: 'setup', header: 'Setup', sortValue: (w) => w.setup?.done ?? 0, cell: (w) => (w.setup ? <SetupChip setup={w.setup} /> : null) },
            { key: 'ds', header: 'Datasets', numeric: true, sortValue: (w) => w.dataset_count, cell: (w) => count(w.dataset_count) },
            { key: 'mem', header: 'Members', numeric: true, sortValue: (w) => w.member_count, cell: (w) => count(w.member_count) },
            {
              key: 'act',
              header: 'Last activity',
              sortValue: (w) => w.last_activity_at ?? '',
              cell: (w) => <span className="muted">{w.last_activity_at ? relativeTime(w.last_activity_at) : 'None yet'}</span>,
            },
          ]}
        />
      )}
      {isAdmin && <NewWorkspaceDialog open={open} onOpenChange={setOpen} />}
    </div>
  );
}
