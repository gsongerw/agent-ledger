import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useMe } from '../api/queries';
import { type ApiError } from '../api/client';
import { ErrorState, Skeleton } from '../ui/display';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { data, error, isLoading, refetch } = useMe();
  const location = useLocation();
  if (isLoading) {
    return (
      <div className="center-state" aria-busy="true" aria-label="Loading">
        <Skeleton width={180} height={14} />
      </div>
    );
  }
  if (data === null || (error && (error as ApiError).status === 401)) {
    const next = location.pathname + location.search;
    return <Navigate to={`/login${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`} replace />;
  }
  if (error) {
    return (
      <div className="center-state">
        <div style={{ width: 'min(520px, 100%)' }}>
          <ErrorState error={error} onRetry={() => refetch()} title="Could not reach Agent Ledger" />
        </div>
      </div>
    );
  }
  return data ? <>{children}</> : null;
}
