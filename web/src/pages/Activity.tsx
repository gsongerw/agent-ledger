import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { diffObjects, type Change } from '@agent-ledger/engine';
import { type ApiError } from '../api/client';
import { useAudit, useMe, useMembers, useUsers, useWorkspaces, type AuditFilters } from '../api/queries';
import type { AuditEvent } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { useCurrentWorkspace } from '../components/WorkspaceLayout';
import { Button, Input, Select } from '../ui/controls';
import { Badge, DiffView, EmptyState, ErrorState, NoPermission, Skeleton } from '../ui/display';
import { fmtTime, plural } from '../lib/format';

const ALL = '__all__';
const ENTITY_LABEL: Record<string, string> = {
  dataset: 'Dataset',
  record: 'Record',
  model_version: 'Model version',
  roi_model: 'ROI model',
  scenario: 'Scenario',
  membership: 'Membership',
  workspace: 'Workspace',
  org_defaults: 'Org defaults',
  organization: 'Organization',
  user: 'User',
  org: 'Org-level only',
};
const WS_ENTITIES = ['dataset', 'record', 'model_version', 'scenario', 'membership', 'workspace'];
const ORG_ENTITIES = [...WS_ENTITIES, 'org_defaults', 'user', 'organization'];

const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

/** Arrays of records become a short count so a bulk delete does not flood the diff. */
function compact(v: unknown): unknown {
  if (Array.isArray(v)) return v.length > 0 && typeof v[0] === 'object' ? `${plural(v.length, 'item')}` : v;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, compact(x)]));
  return v;
}

export function eventChanges(e: AuditEvent): Change[] {
  if (!e.diff) return [];
  const before = compact(e.diff.before ?? null);
  const after = compact(e.diff.after ?? null);
  const isObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  return diffObjects(isObj(before) || before === null ? (before ?? {}) : before, isObj(after) || after === null ? (after ?? {}) : after).map((c) =>
    c.path === '' ? { ...c, path: 'value' } : c,
  );
}

function EventItem({ e, showWorkspace }: { e: AuditEvent; showWorkspace: boolean }) {
  const [open, setOpen] = useState(false);
  const changes = useMemo(() => (open ? eventChanges(e) : []), [open, e]);
  const id = `event-${e.id}`;
  return (
    <li className="event" data-open={open} data-testid="audit-event">
      <button className="event__row" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="event__time">{fmtTime(e.at)}</span>
        <ChevronRight className="event__chevron" aria-hidden />
        <span className="event__summary">
          <span className="event__actor">{e.actor?.name ?? 'System'}</span> <span className="event__text">{e.summary}</span>
        </span>
        <span className="event__tags">
          {showWorkspace && e.workspace && <Badge tone="outline">{e.workspace.name}</Badge>}
          <Badge>{ENTITY_LABEL[e.entity_type] ?? e.entity_type}</Badge>
          <span className="caption subtle">{e.action.replace('_', ' ')}</span>
        </span>
      </button>
      {open && (
        <div className="event__detail" id={id}>
          <p className="caption subtle" style={{ marginBottom: 8 }}>
            {new Date(e.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'medium' })} · {e.actor ? `${e.actor.name} <${e.actor.email}>` : 'System'} · {ENTITY_LABEL[e.entity_type] ?? e.entity_type}{' '}
            <span className="mono">{e.entity_id.slice(0, 8)}</span>
          </p>
          {e.diff ? <DiffView changes={changes} /> : <p className="muted">No field changes recorded for this event.</p>}
        </div>
      )}
    </li>
  );
}

function Timeline({ filters, showWorkspace, actors, entities, onFilters, emptyHint }: {
  filters: AuditFilters;
  showWorkspace: boolean;
  actors: { value: string; label: string }[];
  entities: string[];
  onFilters: (f: AuditFilters) => void;
  emptyHint: string;
}) {
  const q = useAudit(filters);
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const groups = useMemo(() => {
    const out: { day: string; items: AuditEvent[] }[] = [];
    for (const e of items) {
      const day = dayFmt.format(new Date(e.at));
      const last = out[out.length - 1];
      if (last?.day === day) last.items.push(e);
      else out.push({ day, items: [e] });
    }
    return out;
  }, [items]);
  const filtered = !!(filters.actor || filters.entityType || filters.from || filters.to);
  const status = (q.error as ApiError | null)?.status;

  if (status === 403) {
    return (
      <NoPermission title="Only admins can view activity">
        The activity log shows who changed what, including model approvals and member changes. Ask a workspace admin if you need an event looked up.
      </NoPermission>
    );
  }

  return (
    <div className="stack-md">
      <div className="toolbar" role="group" aria-label="Activity filters">
        <Select ariaLabel="Actor" value={filters.actor ?? ALL} onChange={(v) => onFilters({ ...filters, actor: v === ALL ? undefined : v })} options={[{ value: ALL, label: 'Everyone' }, ...actors]} width={180} />
        <Select
          ariaLabel="Entity type"
          value={filters.entityType ?? ALL}
          onChange={(v) => onFilters({ ...filters, entityType: v === ALL ? undefined : v })}
          options={[{ value: ALL, label: 'All changes' }, ...entities.map((t) => ({ value: t, label: ENTITY_LABEL[t] ?? t }))]}
          width={170}
        />
        <span className="split" style={{ gap: 6 }}>
          <Input type="date" aria-label="From date" value={filters.from ?? ''} max={filters.to} onChange={(e) => onFilters({ ...filters, from: e.target.value || undefined })} style={{ width: 150 }} />
          <span className="subtle">to</span>
          <Input type="date" aria-label="To date" value={filters.to ?? ''} min={filters.from} onChange={(e) => onFilters({ ...filters, to: e.target.value || undefined })} style={{ width: 150 }} />
        </span>
        {filtered && (
          <Button variant="ghost" onClick={() => onFilters({ workspaceId: filters.workspaceId })}>
            Clear filters
          </Button>
        )}
      </div>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <div className="stack-sm" aria-busy="true" aria-label="Loading activity">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} height={32} />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState title={filtered ? 'No events match these filters' : 'No activity yet'}>{filtered ? 'Try a wider date range or clear the filters.' : emptyHint}</EmptyState>
      ) : (
        <>
          <ol className="timeline" aria-label="Activity">
            {groups.map((g) => (
              <li key={g.day}>
                <h2 className="timeline__day">{g.day}</h2>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {g.items.map((e) => (
                    <EventItem key={e.id} e={e} showWorkspace={showWorkspace} />
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          <div className="split" style={{ justifyContent: 'center' }}>
            {q.hasNextPage ? (
              <Button loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                Load older events
              </Button>
            ) : (
              <span className="caption subtle">Start of the log · {plural(items.length, 'event')}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ActivityPage() {
  const ws = useCurrentWorkspace();
  const [filters, setFilters] = useState<AuditFilters>({ workspaceId: ws.id });
  const members = useMembers(ws.slug);
  const actors = (members.data?.items ?? []).map((m) => ({ value: m.user_id, label: m.name }));
  return (
    <div className="page">
      <PageHeader
        crumbs={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: ws.name, to: `/w/${ws.slug}` },
        ]}
        title="Activity"
        meta={<span>Every change in {ws.name}, newest first. Select an event to see what changed.</span>}
      />
      <Timeline
        filters={{ ...filters, workspaceId: ws.id }}
        onFilters={setFilters}
        showWorkspace={false}
        actors={actors}
        entities={WS_ENTITIES}
        emptyHint="Changes to datasets, records, the ROI model and members will appear here."
      />
    </div>
  );
}

export function AuditLogPage() {
  const me = useMe();
  const isOrgAdmin = me.data?.user.org_role === 'admin';
  const users = useUsers(isOrgAdmin);
  const workspaces = useWorkspaces();
  const [filters, setFilters] = useState<AuditFilters>({});
  const actors = (users.data?.items ?? []).map((u) => ({ value: u.id, label: u.name }));
  const wsOptions = (workspaces.data?.items ?? []).filter((w) => isOrgAdmin || w.role === 'admin');
  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Admin' }]}
        title="Audit log"
        meta={<span>{isOrgAdmin ? 'Every change across Example Corp, including org defaults and users.' : 'Changes in the workspaces you administer.'} Events cannot be edited or deleted.</span>}
      />
      <div className="toolbar">
        <Select
          ariaLabel="Workspace"
          value={filters.workspaceId ?? ALL}
          onChange={(v) => setFilters({ ...filters, workspaceId: v === ALL ? undefined : v })}
          options={[{ value: ALL, label: 'All workspaces' }, ...wsOptions.map((w) => ({ value: w.id, label: w.name }))]}
          width={220}
        />
        {!isOrgAdmin && me.data && (
          <span className="muted">
            Org-level events are visible to org admins. <Link to="/">Back to overview</Link>
          </span>
        )}
      </div>
      <Timeline
        filters={filters}
        onFilters={setFilters}
        showWorkspace
        actors={actors}
        entities={isOrgAdmin ? [...ORG_ENTITIES, 'org'] : WS_ENTITIES}
        emptyHint="Changes across the organization will appear here."
      />
    </div>
  );
}
