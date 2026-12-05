import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2, UserPlus } from 'lucide-react';
import { api } from '../api/client';
import { keys, useMe, useMembers } from '../api/queries';
import type { Member, WorkspaceRole } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { canAdmin, useCurrentWorkspace } from '../components/WorkspaceLayout';
import { Button, Field, Input, Select } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { ConfirmDialog, useToast } from '../ui/overlay';
import { fmtDate, initials, plural, ROLE_LABEL } from '../lib/format';

const ROLE_OPTIONS = (['viewer', 'editor', 'admin'] as const).map((r) => ({ value: r, label: ROLE_LABEL[r] }));

const PERMISSIONS: { role: WorkspaceRole; summary: string; can: string[] }[] = [
  { role: 'viewer', summary: 'Reads everything in the workspace.', can: ['Analysis, datasets and records', 'ROI model versions and scenarios', 'Export CSV'] },
  { role: 'editor', summary: 'Everything a viewer can, plus changes data.', can: ['Create datasets, upload and edit records', 'Edit draft ROI models and scenarios', 'Cannot approve models or manage members'] },
  { role: 'admin', summary: 'Everything an editor can, plus governance.', can: ['Approve model drafts authored by someone else', 'Add, remove and change members', 'View the workspace activity log'] },
];

function AddMemberForm({ slug, wsName }: { slug: string; wsName: string }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('editor');
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post<Member>(`/workspaces/${slug}/members`, { email: email.trim(), role }),
    onSuccess: async (mem) => {
      await Promise.all([qc.invalidateQueries({ queryKey: keys.members(slug) }), qc.invalidateQueries({ queryKey: keys.workspace(slug) })]);
      toast.success(`Added ${mem.name} to ${wsName} as ${ROLE_LABEL[mem.role]?.toLowerCase()}`);
      setEmail('');
    },
  });
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <form
      className="inline-form"
      aria-label="Add member"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) m.mutate();
      }}
    >
      <Field label="Email" htmlFor="member-email" error={m.error?.message} hint="People without an account are created and can sign in through your SSO.">
        <Input id="member-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" style={{ width: 300 }} />
      </Field>
      <Field label="Role" htmlFor="member-role">
        <Select id="member-role" value={role} onChange={(v) => setRole(v as WorkspaceRole)} options={ROLE_OPTIONS} width={140} />
      </Field>
      <div className="field">
        <span className="field__label" aria-hidden>
          &nbsp;
        </span>
        <Button type="submit" variant="primary" icon={<UserPlus />} disabled={!valid} loading={m.isPending}>
          Add member
        </Button>
        <span className="field__hint">&nbsp;</span>
      </div>
    </form>
  );
}

export function MembersPage() {
  const ws = useCurrentWorkspace();
  const q = useMembers(ws.slug);
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const admin = canAdmin(ws);
  const [removing, setRemoving] = useState<Member | null>(null);
  const rows = q.data?.items ?? [];
  const adminCount = rows.filter((r) => r.role === 'admin').length;

  const invalidate = () => Promise.all([qc.invalidateQueries({ queryKey: keys.members(ws.slug) }), qc.invalidateQueries({ queryKey: keys.workspace(ws.slug) }), qc.invalidateQueries({ queryKey: keys.me })]);
  const setRole = useMutation({
    mutationFn: ({ m, role }: { m: Member; role: WorkspaceRole }) => api.patch<Member>(`/workspaces/${ws.slug}/members/${m.user_id}`, { role }),
    onSuccess: async (mem) => {
      await invalidate();
      toast.success(`${mem.name} is now ${ROLE_LABEL[mem.role]?.toLowerCase()}`);
    },
    onError: (e) => toast.error('Role not changed', (e as Error).message),
  });
  const remove = useMutation({
    mutationFn: (m: Member) => api.delete(`/workspaces/${ws.slug}/members/${m.user_id}`),
    onSuccess: async (_r, m) => {
      setRemoving(null);
      await invalidate();
      toast.success(`Removed ${m.name} from ${ws.name}`);
    },
  });

  return (
    <div className="page">
      <PageHeader
        crumbs={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: ws.name, to: `/w/${ws.slug}` },
        ]}
        title="Members"
        meta={<span>{q.data ? `${plural(rows.length, 'member')} · ${plural(adminCount, 'admin')}` : 'People who can see this workspace, and what they can do.'}</span>}
      />

      {admin ? (
        <section className="section">
          <div className="section__titles">
            <h2>Add a member</h2>
          </div>
          <AddMemberForm slug={ws.slug} wsName={ws.name} />
        </section>
      ) : (
        <p className="muted">Only workspace admins can add, remove or change members. Your role here is {ROLE_LABEL[ws.role]?.toLowerCase()}.</p>
      )}

      <section className="section">
        <div className="section__titles">
          <h2>People</h2>
          <p className="section__desc">Org admins can open every workspace as an admin even when they are not listed here.</p>
        </div>
        {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : rows.length === 0 ? (
          <EmptyState title="No members yet">{admin ? 'Add people by email above.' : 'A workspace admin can add people.'}</EmptyState>
        ) : (
          <DataTable
            caption="Workspace members"
            rows={rows}
            rowKey={(r) => r.user_id}
            initialSort={{ key: 'name', dir: 'asc' }}
            columns={[
              {
                key: 'name',
                header: 'Name',
                sticky: true,
                sortValue: (r) => r.name.toLowerCase(),
                cell: (r) => (
                  <span className="split" style={{ gap: 10 }}>
                    <span className="user-chip__avatar" aria-hidden>
                      {initials(r.name)}
                    </span>
                    <span>
                      <span className="cell-main">{r.name}</span>
                      {r.user_id === me.data?.user.id && <span className="subtle"> (you)</span>}
                      <span className="cell-sub" style={{ display: 'block' }}>
                        {r.email}
                      </span>
                    </span>
                  </span>
                ),
              },
              {
                key: 'role',
                header: 'Role',
                sortValue: (r) => ['viewer', 'editor', 'admin'].indexOf(r.role),
                cell: (r) => {
                  const lastAdmin = r.role === 'admin' && adminCount <= 1;
                  return admin && !lastAdmin ? (
                    <Select
                      size="sm"
                      width={130}
                      ariaLabel={`Role for ${r.name}`}
                      value={r.role}
                      disabled={setRole.isPending}
                      onChange={(v) => v !== r.role && setRole.mutate({ m: r, role: v as WorkspaceRole })}
                      options={ROLE_OPTIONS}
                    />
                  ) : (
                    <span className="split" style={{ gap: 6 }}>
                      <Badge tone={r.role === 'admin' ? 'accent' : 'neutral'}>{ROLE_LABEL[r.role]}</Badge>
                      {admin && lastAdmin && <span className="caption subtle">Last admin</span>}
                    </span>
                  );
                },
              },
              { key: 'org', header: 'Org role', sortValue: (r) => r.org_role, cell: (r) => (r.org_role === 'admin' ? <Badge tone="outline">Org admin</Badge> : <span className="muted">Member</span>) },
              { key: 'added', header: 'Added', sortValue: (r) => r.added_at ?? '', cell: (r) => <span className="muted">{fmtDate(r.added_at)}</span> },
              ...(admin
                ? [
                    {
                      key: 'actions',
                      header: <span className="sr-only">Actions</span>,
                      width: 56,
                      cell: (r: Member) =>
                        r.role === 'admin' && adminCount <= 1 ? null : (
                          <Button variant="danger-ghost" size="sm" iconOnly icon={<Trash2 />} aria-label={`Remove ${r.name}`} onClick={() => setRemoving(r)} />
                        ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </section>

      <section className="section">
        <div className="section__titles">
          <h2>What each role can do</h2>
          <p className="section__desc">Permissions are enforced by the server, not only hidden in the interface.</p>
        </div>
        <div className="perm-grid">
          {PERMISSIONS.map((p) => (
            <div key={p.role} className="panel">
              <div className="panel__body">
                <Badge tone={p.role === 'admin' ? 'accent' : 'neutral'}>{ROLE_LABEL[p.role]}</Badge>
                <p style={{ marginTop: 8 }}>{p.summary}</p>
                <ul>
                  {p.can.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.name ?? ''} from ${ws.name}?`}
        description={`${removing?.name ?? ''} will lose access to this workspace's analysis, datasets and ROI model. Their past activity stays in the log.`}
        confirmLabel="Remove member"
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      >
        {remove.error && <ErrorState error={remove.error} title="Not removed" />}
      </ConfirmDialog>
    </div>
  );
}
