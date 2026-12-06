import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, TriangleAlert } from 'lucide-react';
import { useDatasets, useWorkspaces } from '../api/queries';
import { PageHeader } from '../components/PageHeader';
import { Button, Select } from '../ui/controls';
import { Badge, DataTable, EmptyState, ErrorState, TableSkeleton } from '../ui/display';
import { count, fmtShortDate, KIND_LABEL, relativeTime } from '../lib/format';

const ALL = '__all__';

export function DatasetsPage() {
  const [sp, setSp] = useSearchParams();
  const workspace = sp.get('workspace') ?? undefined;
  const q = useDatasets(workspace);
  const workspaces = useWorkspaces();
  const navigate = useNavigate();
  const rows = q.data?.items ?? [];
  const wsName = workspaces.data?.items.find((w) => w.slug === workspace)?.name;
  const addHref = `/datasets/new${workspace ? `?workspace=${workspace}` : ''}`;
  return (
    <div className="page">
      <PageHeader
        title="Datasets"
        actions={
          <Button variant="primary" icon={<Plus />} onClick={() => navigate(addHref)} data-testid="add-dataset">
            Add dataset
          </Button>
        }
        meta={<span>Agent runs and direct tasks for every workspace. Each one feeds its workspace’s analysis.</span>}
      />
      <div className="toolbar" role="group" aria-label="Filter datasets">
        <Select
          ariaLabel="Workspace"
          value={workspace ?? ALL}
          width={240}
          onChange={(v) => setSp(v === ALL ? {} : { workspace: v }, { replace: true })}
          options={[{ value: ALL, label: 'All workspaces' }, ...(workspaces.data?.items ?? []).map((w) => ({ value: w.slug, label: w.name }))]}
        />
        <span className="muted">
          {q.data ? `${count(rows.length)} ${rows.length === 1 ? 'dataset' : 'datasets'} · ${count(rows.reduce((n, d) => n + d.record_count, 0))} records` : ''}
        </span>
      </div>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={wsName ? `No datasets in ${wsName} yet` : 'No datasets yet'}
          actions={
            <Button variant="primary" icon={<Plus />} onClick={() => navigate(addHref)}>
              Add dataset
            </Button>
          }
        >
          Add an agent runs dataset from your agent logs to measure ROI. Add a direct tasks dataset, with the same task categories, to compare agents with people doing the work
          directly.
        </EmptyState>
      ) : (
        <DataTable
          caption="Datasets"
          rows={rows}
          rowKey={(d) => d.id}
          onRowClick={(d) => navigate(`/datasets/${d.id}`)}
          rowLabel={(d) => `Open dataset ${d.name}`}
          initialSort={{ key: 'ws', dir: 'asc' }}
          columns={[
            {
              key: 'name',
              header: 'Name',
              sticky: true,
              sortValue: (d) => d.name.toLowerCase(),
              cell: (d) => (
                <span title={d.description || d.source_note || undefined} className="split" style={{ gap: 6 }}>
                  <span className="cell-main">{d.name}</span>
                  {/^sample data/i.test(d.description) && <Badge tone="outline">Sample</Badge>}
                </span>
              ),
            },
            { key: 'ws', header: 'Workspace', sortValue: (d) => `${d.workspace.name} ${d.kind}`, cell: (d) => d.workspace.name },
            { key: 'kind', header: 'Kind', sortValue: (d) => d.kind, cell: (d) => <Badge tone={d.kind === 'agent_runs' ? 'accent' : 'neutral'}>{KIND_LABEL[d.kind]}</Badge> },
            { key: 'records', header: 'Records', numeric: true, sortValue: (d) => d.record_count, cell: (d) => count(d.record_count) },
            {
              key: 'range',
              header: 'Date range',
              sortValue: (d) => d.first_at,
              cell: (d) => (d.first_at ? `${fmtShortDate(d.first_at)} – ${fmtShortDate(d.last_at)}` : <span className="subtle">No records</span>),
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
                  <Link to={`/datasets/${d.id}?issue=any`} onClick={(e) => e.stopPropagation()} title="Runs missing a baseline or a token price, or failed" className="issue-link">
                    <Badge tone="warning">
                      <TriangleAlert aria-hidden />
                      {count(d.issue_count)}
                    </Badge>
                  </Link>
                ) : (
                  <span className="subtle" title="No issues">—</span>
                ),
            },
            { key: 'updated', header: 'Updated', sortValue: (d) => d.updated_at, cell: (d) => <span className="muted">{relativeTime(d.updated_at)}</span> },
          ]}
        />
      )}
    </div>
  );
}
