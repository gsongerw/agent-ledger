import { createContext, useContext } from 'react';
import { Link, Outlet, useParams } from 'react-router-dom';
import { useWorkspace } from '../api/queries';
import type { Workspace } from '../api/types';
import { type ApiError } from '../api/client';
import { EmptyState, ErrorState, NoPermission, Skeleton } from '../ui/display';
import { PageHeader } from './PageHeader';

const WorkspaceContext = createContext<Workspace | null>(null);

export function useCurrentWorkspace(): Workspace {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error('useCurrentWorkspace must be used inside a workspace route');
  return ws;
}

export const canEdit = (ws: Workspace) => (ws.role === 'editor' || ws.role === 'admin') && !ws.archived_at;
export const canAdmin = (ws: Workspace) => ws.role === 'admin' && !ws.archived_at;

export function WorkspaceLayout() {
  const { slug = '' } = useParams();
  const q = useWorkspace(slug);
  if (q.isLoading) {
    return (
      <div className="page">
        <header className="page-header">
          <Skeleton width={140} height={12} />
          <div style={{ marginTop: 8 }}>
            <Skeleton width={260} height={24} />
          </div>
        </header>
      </div>
    );
  }
  if (q.error) {
    const status = (q.error as ApiError).status;
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Workspaces', to: '/workspaces' }]} title={status === 404 ? 'Workspace not found' : 'No access'} />
        {status === 403 ? (
          <NoPermission title="You are not a member of this workspace">
            Ask a workspace admin to add you, or pick another workspace from <Link to="/workspaces">the workspace list</Link>.
          </NoPermission>
        ) : status === 404 ? (
          <EmptyState title="This workspace does not exist">
            It may have been renamed. Go back to <Link to="/workspaces">all workspaces</Link>.
          </EmptyState>
        ) : (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        )}
      </div>
    );
  }
  return (
    <WorkspaceContext.Provider value={q.data!}>
      <Outlet />
    </WorkspaceContext.Provider>
  );
}
