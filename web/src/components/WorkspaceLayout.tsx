import { createContext, useContext } from 'react';
import { Link, Outlet, useParams } from 'react-router-dom';
import { useWorkspace } from '../api/queries';
import type { Workspace } from '../api/types';
import { type ApiError } from '../api/client';
import { EmptyState, ErrorState, Skeleton } from '../ui/display';
import { PageHeader } from './PageHeader';

const WorkspaceContext = createContext<Workspace | null>(null);

export function useCurrentWorkspace(): Workspace {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error('useCurrentWorkspace must be used inside a workspace route');
  return ws;
}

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
  if (q.error || !q.data) {
    const notFound = (q.error as ApiError | null)?.status === 404;
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Overview', to: '/' }]} title={notFound ? 'Workspace not found' : 'Workspace'} />
        {notFound ? (
          <EmptyState title="This workspace does not exist">
            Pick one of the workspaces in the sidebar, or go back to <Link to="/">the overview</Link>.
          </EmptyState>
        ) : (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        )}
      </div>
    );
  }
  return (
    <WorkspaceContext.Provider value={q.data}>
      <Outlet />
    </WorkspaceContext.Provider>
  );
}
