import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import { api, type ApiError } from '../api/client';
import type { DevUser } from '../api/types';
import { useMe } from '../api/queries';
import { Button } from '../ui/controls';
import { Badge, Banner, ErrorState, Skeleton } from '../ui/display';
import { initials, ROLE_LABEL } from '../lib/format';

export function LoginPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mode = useQuery({ queryKey: ['auth-mode'], queryFn: () => api.get<{ auth_mode: 'dev' | 'header' }>('/auth/session'), staleTime: Infinity });
  const devUsers = useQuery({
    queryKey: ['dev-users'],
    queryFn: () => api.get<{ items: DevUser[] }>('/auth/dev-users'),
    retry: false,
    enabled: mode.data?.auth_mode === 'dev',
  });
  const next = sp.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  if (me.data) return <Navigate to={safeNext} replace />;

  const headerMode = mode.data?.auth_mode === 'header' || (devUsers.error as ApiError | null)?.status === 404;

  const signIn = async (u: DevUser) => {
    setPending(u.id);
    setError(null);
    try {
      await api.post('/auth/dev-login', { userId: u.id });
      await qc.resetQueries();
      navigate(safeNext, { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="login">
      <div className="login__box">
        <div className="login__brand">
          <span className="brand-mark" aria-hidden>
            AL
          </span>
          <div>
            <h1 style={{ fontSize: 16, lineHeight: '24px' }}>Agent Ledger</h1>
            <div className="caption muted">Example Corp</div>
          </div>
        </div>
        {headerMode ? (
          <Banner tone="info" title="Sign in through your company SSO">
            This deployment uses single sign-on. Open Agent Ledger through your SSO portal; if you just signed in, ask an admin to add you to a workspace.
          </Banner>
        ) : (
          <>
            <Banner tone="warning" title="Development mode">
              Anyone can sign in as any seeded user. Run with <code>AUTH_MODE=header</code> behind an SSO proxy in production.
            </Banner>
            <div className="login__card">
              <div className="login__card-head">
                <h2>Sign in as</h2>
                <p className="muted caption" style={{ marginTop: 2 }}>
                  Pick a persona to explore the app with their permissions.
                </p>
              </div>
              {(mode.isLoading || devUsers.isLoading) &&
                Array.from({ length: 5 }).map((_, i) => (
                  <div className="persona" key={i}>
                    <span className="user-chip__avatar" />
                    <div className="persona__text">
                      <Skeleton width={140} />
                      <div style={{ marginTop: 6 }}>
                        <Skeleton width={220} height={10} />
                      </div>
                    </div>
                  </div>
                ))}
              {devUsers.error && !headerMode && (
                <div style={{ padding: 16 }}>
                  <ErrorState error={devUsers.error} onRetry={() => devUsers.refetch()} title="Could not load users" />
                </div>
              )}
              {devUsers.data?.items.map((u) => (
                <div className="persona" key={u.id}>
                  <span className="user-chip__avatar" aria-hidden>
                    {initials(u.name)}
                  </span>
                  <div className="persona__text">
                    <div className="split" style={{ gap: 6 }}>
                      <span className="cell-main">{u.name}</span>
                      {u.org_role === 'admin' && <Badge tone="accent">Org admin</Badge>}
                    </div>
                    <div className="persona__roles">
                      {u.org_role === 'admin'
                        ? 'Admin in every workspace'
                        : u.memberships.length
                          ? u.memberships.map((m) => `${ROLE_LABEL[m.role]} · ${m.workspace}`).join(', ')
                          : 'No workspace access'}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" loading={pending === u.id} onClick={() => signIn(u)} aria-label={`Sign in as ${u.name}`}>
                    Sign in
                  </Button>
                </div>
              ))}
            </div>
            {error && <Banner tone="error">{error}</Banner>}
            <p className="caption subtle split" style={{ gap: 6 }}>
              <FlaskConical size={13} aria-hidden /> Seeded datasets are sample data generated for demonstration.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
