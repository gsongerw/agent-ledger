import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Boxes,
  ChevronsUpDown,
  Database,
  FlaskConical,
  History,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings2,
  SlidersHorizontal,
  Sun,
  UserCog,
  Users,
  Check,
} from 'lucide-react';
import { api } from '../api/client';
import { useApprovals, useMe } from '../api/queries';
import type { Me } from '../api/types';
import { initials, ROLE_LABEL } from '../lib/format';
import { Button } from '../ui/controls';
import { Tooltip } from '../ui/overlay';
import { useTheme, type ThemePref } from '../lib/theme';

const LAST_WS_KEY = 'al:last-workspace';

function NavItem({
  to,
  icon,
  label,
  nested,
  end,
  collapsed,
  count,
  countLabel,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  nested?: boolean;
  end?: boolean;
  collapsed?: boolean;
  count?: number;
  countLabel?: string;
}) {
  const link = (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => `nav-link ${nested ? 'nav-link--nested' : ''} ${isActive ? 'active' : ''}`}
      aria-label={count ? `${label}, ${countLabel ?? count}` : collapsed ? label : undefined}
    >
      {icon}
      <span>{label}</span>
      {!!count && (
        <span className="nav-count" aria-hidden>
          {count}
        </span>
      )}
    </NavLink>
  );
  return collapsed ? (
    // The trigger is a wrapper: Radix's Slot cannot merge NavLink's function className.
    <Tooltip content={count ? `${label} (${countLabel ?? count})` : label} side="right">
      <span className="nav-tip">{link}</span>
    </Tooltip>
  ) : (
    link
  );
}

function WorkspaceSwitcher({ me, current, onNavigate }: { me: Me; current: Me['memberships'][number] | undefined; onNavigate?: () => void }) {
  const navigate = useNavigate();
  const active = me.memberships.filter((m) => !m.archived);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="ws-switch" aria-label={`Current workspace: ${current?.name ?? 'none'}. Switch workspace`}>
          <span className="ws-initial" aria-hidden>
            {current ? initials(current.name) : '–'}
          </span>
          <span className="ws-switch__name">{current?.name ?? 'Choose a workspace'}</span>
          <ChevronsUpDown aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="start" sideOffset={4} style={{ minWidth: 220 }}>
          <DropdownMenu.Label className="menu__label">Your workspaces</DropdownMenu.Label>
          {active.length === 0 && (
            <DropdownMenu.Item className="menu__item" disabled>
              You are not a member of any workspace yet
            </DropdownMenu.Item>
          )}
          {active.map((m) => (
            <DropdownMenu.Item
              key={m.workspace_id}
              className="menu__item"
              onSelect={() => {
                navigate(`/w/${m.slug}`);
                onNavigate?.();
              }}
            >
              <span className="ws-initial" aria-hidden>
                {initials(m.name)}
              </span>
              <span style={{ flex: 1 }}>{m.name}</span>
              <span className={`role-chip role-chip--${m.role}`}>{ROLE_LABEL[m.role]}</span>
              {current?.slug === m.slug ? <Check aria-label="Current" /> : <span style={{ width: 16 }} aria-hidden />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="menu__sep" />
          <DropdownMenu.Item
            className="menu__item"
            onSelect={() => {
              navigate('/workspaces');
              onNavigate?.();
            }}
          >
            <Boxes aria-hidden />
            All workspaces
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** "Admin · HR Service Delivery" inside a workspace; otherwise the org-level role and how many workspaces the user belongs to. */
export function roleSummary(me: Me, current: Me['memberships'][number] | undefined): string {
  if (current) return `${ROLE_LABEL[current.role]} · ${current.name}`;
  const n = me.memberships.filter((m) => !m.archived).length;
  const base = me.user.org_role === 'admin' ? 'Org admin' : 'Member';
  return `${base} · ${n} ${n === 1 ? 'workspace' : 'workspaces'}`;
}

function UserMenu({ me, collapsed, current }: { me: Me; collapsed: boolean; current: Me['memberships'][number] | undefined }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { pref, setPref } = useTheme();
  const signOut = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    qc.clear();
    navigate('/login');
  };
  const themes: { value: ThemePref; label: string; icon: ReactNode }[] = [
    { value: 'system', label: 'System theme', icon: <Monitor /> },
    { value: 'light', label: 'Light theme', icon: <Sun /> },
    { value: 'dark', label: 'Dark theme', icon: <Moon /> },
  ];
  return (
    <div className="split" style={{ flexDirection: collapsed ? 'column' : 'row' }}>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button className="user-chip" aria-label={`Account menu for ${me.user.name}`}>
            <span className="user-chip__avatar" aria-hidden>
              {initials(me.user.name)}
            </span>
            <span className="user-chip__text">
              <span className="user-chip__name" style={{ display: 'block' }}>
                {me.user.name}
              </span>
              <span className="user-chip__role">{roleSummary(me, current)}</span>
            </span>
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu" side="top" align="start" sideOffset={6}>
            <DropdownMenu.Label className="menu__label">
              {me.user.email}
              {me.user.org_role === 'admin' && <span style={{ display: 'block' }}>Org admin</span>}
            </DropdownMenu.Label>
            {themes.map((t) => (
              <DropdownMenu.Item key={t.value} className="menu__item" onSelect={() => setPref(t.value)}>
                {t.icon}
                <span style={{ flex: 1 }}>{t.label}</span>
                {pref === t.value && <Check aria-label="Selected" />}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="menu__sep" />
            <DropdownMenu.Item className="menu__item" onSelect={signOut}>
              <LogOut />
              Sign out
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Tooltip content="Sign out">
        <Button variant="ghost" size="sm" iconOnly icon={<LogOut />} aria-label="Sign out" onClick={signOut} />
      </Tooltip>
    </div>
  );
}

function Sidebar({ me, collapsed, onToggle, onNavigate, inDrawer }: { me: Me; collapsed: boolean; onToggle?: () => void; onNavigate?: () => void; inDrawer?: boolean }) {
  const match = useMatch('/w/:slug/*');
  const routeSlug = match?.params.slug;
  const [lastSlug, setLastSlug] = useState(() => localStorage.getItem(LAST_WS_KEY));
  useEffect(() => {
    if (routeSlug) {
      localStorage.setItem(LAST_WS_KEY, routeSlug);
      setLastSlug(routeSlug);
    }
  }, [routeSlug]);
  const slug = routeSlug ?? lastSlug ?? undefined;
  const current = me.memberships.find((m) => m.slug === slug);
  const isAdmin = me.user.org_role === 'admin';
  const c = collapsed && !inDrawer;
  const approvals = useApprovals();
  const pendingHere = current ? (approvals.data?.items ?? []).filter((a) => a.workspace.slug === current.slug) : [];
  const pendingForMe = pendingHere.filter((a) => a.for_me || a.can_approve).length;
  return (
    <aside className="sidebar" aria-label="Primary">
      <div className="sidebar__head">
        <span className="brand-mark" aria-hidden>
          AL
        </span>
        <div className="brand-text">
          <div className="brand-name">Agent Ledger</div>
          <div className="brand-org">Example Corp</div>
        </div>
        {onToggle && (
          <Tooltip content={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="right">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              className="collapse-btn"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              icon={collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              onClick={onToggle}
            />
          </Tooltip>
        )}
      </div>
      <nav className="sidebar__nav" onClick={(e) => (e.target as HTMLElement).closest('a') && onNavigate?.()}>
        <NavItem to="/" end icon={<LayoutDashboard aria-hidden />} label="Overview" collapsed={c} />
        <NavItem to="/workspaces" end icon={<Boxes aria-hidden />} label="Workspaces" collapsed={c} />

        <div className="nav-group" role="group" aria-label="Current workspace">
          <div className="nav-group__label">Workspace</div>
          <WorkspaceSwitcher me={me} current={current} onNavigate={onNavigate} />
          {current && (
            <>
              <NavItem to={`/w/${current.slug}`} end nested icon={<LineChart aria-hidden />} label="Analysis" collapsed={c} />
              <NavItem to={`/w/${current.slug}/datasets`} nested icon={<Database aria-hidden />} label="Datasets" collapsed={c} />
              <NavItem
                to={`/w/${current.slug}/model`}
                nested
                icon={<SlidersHorizontal aria-hidden />}
                label="ROI model"
                collapsed={c}
                count={pendingHere.length}
                countLabel={`${pendingHere.length} awaiting approval${pendingForMe ? ', you can approve' : ''}`}
              />
              <NavItem to={`/w/${current.slug}/members`} nested icon={<Users aria-hidden />} label="Members" collapsed={c} />
              <NavItem to={`/w/${current.slug}/activity`} nested icon={<History aria-hidden />} label="Activity" collapsed={c} />
            </>
          )}
        </div>

        <div className="nav-group" role="group" aria-label="Reference">
          <div className="nav-group__label">Reference</div>
          <NavItem to="/benchmarks" icon={<BookOpen aria-hidden />} label="Benchmarks" collapsed={c} />
        </div>

        {isAdmin && (
          <div className="nav-group" role="group" aria-label="Admin">
            <div className="nav-group__label">Admin</div>
            <NavItem to="/admin/defaults" icon={<Settings2 aria-hidden />} label="Org defaults" collapsed={c} />
            <NavItem to="/admin/users" icon={<UserCog aria-hidden />} label="Users" collapsed={c} />
            <NavItem to="/admin/audit" icon={<ScrollText aria-hidden />} label="Audit log" collapsed={c} />
          </div>
        )}
      </nav>
      <div className="sidebar__foot">
        {me.auth_mode === 'dev' && !me.demo_mode && (
          <Tooltip content="AUTH_MODE=dev: anyone can sign in as any seeded user. Use header mode behind SSO in production." side="right">
            <div className="dev-badge" tabIndex={0}>
              <FlaskConical aria-hidden />
              <span>Development mode</span>
            </div>
          </Tooltip>
        )}
        <UserMenu me={me} collapsed={c} current={current} />
      </div>
    </aside>
  );
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener('change', on);
    return () => mql.removeEventListener('change', on);
  }, [query]);
  return matches;
}

export function AppShell() {
  const { data: me } = useMe();
  const [pref, setPref] = useState(() => localStorage.getItem('al:sidebar') === 'collapsed');
  // Below 1280px the sidebar collapses to icons so wide tables keep their columns; the toggle still works for this visit.
  const narrow = useMediaQuery('(max-width: 1279px)');
  const [narrowExpanded, setNarrowExpanded] = useState(false);
  const collapsed = narrow ? !narrowExpanded : pref;
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawer(false), [location.pathname]);
  if (!me) return null;
  return (
    <div className="shell" data-collapsed={collapsed}>
      <Sidebar
        me={me}
        collapsed={collapsed}
        onToggle={() => {
          if (narrow) {
            setNarrowExpanded((v) => !v);
            return;
          }
          setPref((v) => {
            localStorage.setItem('al:sidebar', v ? 'expanded' : 'collapsed');
            return !v;
          });
        }}
      />
      <div className="shell__main">
        <div className="mobile-bar">
          <DialogPrimitive.Root open={drawer} onOpenChange={setDrawer}>
            <DialogPrimitive.Trigger asChild>
              <Button variant="ghost" size="sm" iconOnly icon={<Menu />} aria-label="Open navigation" />
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="dialog-overlay" />
              <DialogPrimitive.Content className="drawer" aria-label="Navigation">
                <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">Primary navigation</DialogPrimitive.Description>
                <Sidebar me={me} collapsed={false} inDrawer onNavigate={() => setDrawer(false)} />
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
          <span className="brand-mark" aria-hidden>
            AL
          </span>
          <span className="brand-name">Agent Ledger</span>
        </div>
        {me.demo_mode && (
          <div className="demo-banner" role="status">
            <FlaskConical aria-hidden />
            <span>
              <strong>Demo sign-in enabled.</strong> Anyone who can reach this server can sign in as any seeded user. Switch to header auth behind SSO before sharing real data.
            </span>
          </div>
        )}
        <main id="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
