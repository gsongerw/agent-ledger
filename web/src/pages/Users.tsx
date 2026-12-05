import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { api, type ApiError } from '../api/client';
import { keys, useMe, useUsers } from '../api/queries';
import type { OrgRole, User } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { Button, Field, Input, SearchInput, Select } from '../ui/controls';
import { Badge, DataTable, ErrorState, NoPermission, TableSkeleton } from '../ui/display';
import { Dialog, useToast } from '../ui/overlay';
import { fmtDate, initials, plural } from '../lib/format';

const ORG_ROLES = [
  { value: 'member', label: 'Member' },
  { value: 'admin', label: 'Org admin' },
];

function AddUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<OrgRole>('member');
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post<User>('/users', { name: name.trim(), email: email.trim(), org_role: role }),
    onSuccess: async (u) => {
      await qc.invalidateQueries({ queryKey: keys.users });
      toast.success(`Added ${u.name}`, { description: 'Add them to a workspace from its Members page.' });
      setName('');
      setEmail('');
      setRole('member');
      onOpenChange(false);
    },
  });
  const valid = name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add user"
      description="Users sign in through your identity provider (header mode) or the dev login. New users see no workspace until an admin adds them."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!valid} loading={m.isPending} onClick={() => m.mutate()}>
            Add user
          </Button>
        </>
      }
    >
      {m.error && <ErrorState error={m.error} title="User not added" />}
      <Field label="Name" htmlFor="user-name">
        <Input id="user-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Email" htmlFor="user-email">
        <Input id="user-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
      </Field>
      <Field label="Org role" htmlFor="user-role" hint="Org admins manage defaults and users, and act as admin in every workspace.">
        <Select id="user-role" value={role} onChange={(v) => setRole(v as OrgRole)} options={ORG_ROLES} />
      </Field>
    </Dialog>
  );
}

export function UsersPage() {
  const me = useMe();
  const isAdmin = me.data?.user.org_role === 'admin';
  const q = useUsers(!!isAdmin);
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const setRole = useMutation({
    mutationFn: ({ u, role }: { u: User; role: OrgRole }) => api.patch<User>(`/users/${u.id}`, { org_role: role }),
    onSuccess: async (u) => {
      await Promise.all([qc.invalidateQueries({ queryKey: keys.users }), qc.invalidateQueries({ queryKey: keys.me })]);
      toast.success(`${u.name} is now ${u.org_role === 'admin' ? 'an org admin' : 'a member'}`);
    },
    onError: (e) => toast.error('Role not changed', (e as Error).message),
  });

  if (me.data && !isAdmin) {
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Admin' }]} title="Users" />
        <NoPermission title="Only org admins can manage users">Ask an org admin to add people or change org roles.</NoPermission>
      </div>
    );
  }
  const term = search.trim().toLowerCase();
  const rows = (q.data?.items ?? []).filter((u) => !term || u.name.toLowerCase().includes(term) || u.email.includes(term));
  const admins = (q.data?.items ?? []).filter((u) => u.org_role === 'admin').length;
  const status = (q.error as ApiError | null)?.status;

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Admin' }]}
        title="Users"
        actions={
          <Button variant="primary" size="lg" icon={<UserPlus />} onClick={() => setAdding(true)}>
            Add user
          </Button>
        }
        meta={<span>{q.data ? `${plural(q.data.items.length, 'user')} · ${plural(admins, 'org admin')}` : 'Everyone in Example Corp.'}</span>}
      />
      <div className="toolbar">
        <SearchInput label="Search users" placeholder="Search name or email" value={search} onChange={setSearch} width={260} />
      </div>
      {status === 403 ? (
        <NoPermission title="Only org admins can manage users">Ask an org admin to add people or change org roles.</NoPermission>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !me.data ? (
        <TableSkeleton rows={5} cols={4} />
      ) : (
        <DataTable
          caption="Users"
          rows={rows}
          rowKey={(u) => u.id}
          initialSort={{ key: 'name', dir: 'asc' }}
          columns={[
            {
              key: 'name',
              header: 'Name',
              sticky: true,
              sortValue: (u) => u.name.toLowerCase(),
              cell: (u) => (
                <span className="split" style={{ gap: 10 }}>
                  <span className="user-chip__avatar" aria-hidden>
                    {initials(u.name)}
                  </span>
                  <span>
                    <span className="cell-main">{u.name}</span>
                    {u.id === me.data?.user.id && <span className="subtle"> (you)</span>}
                    <span className="cell-sub" style={{ display: 'block' }}>
                      {u.email}
                    </span>
                  </span>
                </span>
              ),
            },
            {
              key: 'role',
              header: 'Org role',
              sortValue: (u) => u.org_role,
              cell: (u) =>
                u.org_role === 'admin' && admins <= 1 ? (
                  <span className="split" style={{ gap: 6 }}>
                    <Badge tone="accent">Org admin</Badge>
                    <span className="caption subtle">Only admin</span>
                  </span>
                ) : (
                  <Select size="sm" width={140} ariaLabel={`Org role for ${u.name}`} value={u.org_role} disabled={setRole.isPending} onChange={(v) => v !== u.org_role && setRole.mutate({ u, role: v as OrgRole })} options={ORG_ROLES} />
                ),
            },
            { key: 'ws', header: 'Workspaces', numeric: true, sortValue: (u) => u.workspace_count ?? 0, cell: (u) => (u.workspace_count ? u.workspace_count : <span className="subtle">None</span>) },
            { key: 'created', header: 'Added', sortValue: (u) => u.created_at, cell: (u) => <span className="muted">{fmtDate(u.created_at)}</span> },
          ]}
        />
      )}
      <AddUserDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}
