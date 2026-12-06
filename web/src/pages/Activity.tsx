import { useState } from 'react';
import { Database, FileUp, Pencil, SlidersHorizontal } from 'lucide-react';
import { useActivity, useWorkspaces } from '../api/queries';
import type { ActivityEvent } from '../api/types';
import { PageHeader } from '../components/PageHeader';
import { Select } from '../ui/controls';
import { Badge, Banner, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { fmtDate, fmtTime, initials } from '../lib/format';

const ALL = '__all__';
const KIND: Record<ActivityEvent['kind'], { label: string; icon: typeof Database }> = {
  dataset: { label: 'Datasets', icon: Database },
  upload: { label: 'Uploads', icon: FileUp },
  assumptions: { label: 'ROI assumptions', icon: SlidersHorizontal },
  records: { label: 'Record edits', icon: Pencil },
};

export function ActivityPage() {
  const q = useActivity();
  const workspaces = useWorkspaces();
  const [workspace, setWorkspace] = useState(ALL);
  const [kind, setKind] = useState(ALL);
  const items = (q.data?.items ?? []).filter((e) => (workspace === ALL || e.workspace === workspace) && (kind === ALL || e.kind === kind));
  const days = new Map<string, ActivityEvent[]>();
  for (const e of items) {
    const d = e.at.slice(0, 10);
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  const sessionCount = (q.data?.items ?? []).filter((e) => !e.sample).length;
  return (
    <div className="page">
      <PageHeader title="Activity" titleAddon={<Badge tone="outline">Sample activity</Badge>} meta={<span>What changed across the workspaces, newest first.</span>} />
      <Banner tone="info" title="This is a demo log">
        The older entries are pre-written sample events. Changes you make in this session (imports, record edits, saved ROI assumptions) are added at the top and kept in memory
        only{sessionCount ? `: ${sessionCount} so far` : ''}.
      </Banner>
      <div className="toolbar" role="group" aria-label="Filter activity">
        <Select
          ariaLabel="Workspace"
          value={workspace}
          onChange={setWorkspace}
          width={220}
          options={[{ value: ALL, label: 'All workspaces' }, ...(workspaces.data?.items ?? []).map((w) => ({ value: w.name, label: w.name }))]}
        />
        <Select
          ariaLabel="Kind of change"
          value={kind}
          onChange={setKind}
          width={200}
          options={[{ value: ALL, label: 'All changes' }, ...Object.entries(KIND).map(([value, k]) => ({ value, label: k.label }))]}
        />
      </div>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <TableSkeleton rows={8} cols={3} />
      ) : items.length === 0 ? (
        <EmptyState title="No activity matches these filters">Try another workspace or kind of change.</EmptyState>
      ) : (
        <div className="feed" data-testid="activity-feed">
          {[...days].map(([d, list]) => (
            <section key={d} className="feed__day" aria-label={fmtDate(d)}>
              <h2 className="feed__date">{fmtDate(d)}</h2>
              <ul className="feed__list">
                {list.map((e) => {
                  const Icon = KIND[e.kind].icon;
                  return (
                    <li key={e.id} className="feed__item" data-sample={e.sample}>
                      <span className="feed__avatar" aria-hidden>
                        {initials(e.actor)}
                      </span>
                      <div className="feed__body">
                        <div className="feed__summary">
                          <span className="cell-main">{e.actor}</span> <span>{lowerFirst(e.summary)}</span>
                        </div>
                        <div className="feed__meta">
                          <Icon aria-hidden />
                          <span>{KIND[e.kind].label}</span>
                          {e.workspace && <span>· {e.workspace}</span>}
                          <span>· {fmtTime(e.at)}</span>
                          {!e.sample && <Badge tone="accent">This session</Badge>}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Uploaded 3 records" -> "uploaded 3 records", so it reads after the actor's name. */
function lowerFirst(s: string) {
  return /^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s;
}
