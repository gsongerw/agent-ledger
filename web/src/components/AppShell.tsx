import type { ReactNode } from 'react';
import { NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { BookOpen, Check, Database, History, LayoutDashboard, Monitor, Moon, Plus, SlidersHorizontal, Sun } from 'lucide-react';
import { useMe, useWorkspaces } from '../api/queries';
import { initials } from '../lib/format';
import { Button } from '../ui/controls';
import { useTheme, type ThemePref } from '../lib/theme';

function NavItem({ to, icon, label, nested, end }: { to: string; icon?: ReactNode; label: string; nested?: boolean; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `nav-link ${nested ? 'nav-link--nested' : ''} ${isActive ? 'active' : ''}`}>
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}

function UserChip() {
  const { data: me } = useMe();
  const { pref, setPref } = useTheme();
  const themes: { value: ThemePref; label: string; icon: ReactNode }[] = [
    { value: 'system', label: 'System theme', icon: <Monitor /> },
    { value: 'light', label: 'Light theme', icon: <Sun /> },
    { value: 'dark', label: 'Dark theme', icon: <Moon /> },
  ];
  if (!me) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="user-chip" aria-label={`Signed in as ${me.user.name}. Display settings`}>
          <span className="user-chip__avatar" aria-hidden>
            {initials(me.user.name)}
          </span>
          <span className="user-chip__text">
            <span className="user-chip__name" style={{ display: 'block' }}>
              {me.user.name}
            </span>
            <span className="user-chip__role">{me.user.role} · signed in automatically</span>
          </span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="top" align="start" sideOffset={6}>
          <DropdownMenu.Label className="menu__label">{me.user.email}</DropdownMenu.Label>
          {themes.map((t) => (
            <DropdownMenu.Item key={t.value} className="menu__item" onSelect={() => setPref(t.value)}>
              {t.icon}
              <span style={{ flex: 1 }}>{t.label}</span>
              {pref === t.value && <Check aria-label="Selected" />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Sidebar() {
  const navigate = useNavigate();
  const workspaces = useWorkspaces();
  const match = useMatch('/w/:slug/*');
  const current = match?.params.slug;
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
      </div>
      <div className="sidebar__cta">
        <Button variant="primary" icon={<Plus />} onClick={() => navigate('/datasets/new')} data-testid="add-dataset-nav" style={{ width: '100%', justifyContent: 'center' }}>
          Add dataset
        </Button>
      </div>
      <nav className="sidebar__nav">
        <NavItem to="/" end icon={<LayoutDashboard aria-hidden />} label="Overview" />
        <div className="nav-group" role="group" aria-label="Workspaces">
          <div className="nav-group__label">Workspaces</div>
          {(workspaces.data?.items ?? []).map((w) => (
            <div key={w.id}>
              <NavLink to={`/w/${w.slug}`} end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                <span className="ws-initial" aria-hidden>
                  {initials(w.name)}
                </span>
                <span>{w.name}</span>
              </NavLink>
              {current === w.slug && <NavItem to={`/w/${w.slug}/assumptions`} nested icon={<SlidersHorizontal aria-hidden />} label="ROI assumptions" />}
            </div>
          ))}
        </div>
        <div className="nav-group" role="group" aria-label="Data">
          <div className="nav-group__label">Data</div>
          <NavItem to="/datasets" icon={<Database aria-hidden />} label="Datasets" />
          <NavItem to="/benchmarks" icon={<BookOpen aria-hidden />} label="Benchmarks" />
          <NavItem to="/activity" icon={<History aria-hidden />} label="Activity" />
        </div>
      </nav>
      <div className="sidebar__foot">
        <UserChip />
      </div>
    </aside>
  );
}

export function AppShell() {
  return (
    <div className="shell">
      <Sidebar />
      <div className="shell__main">
        <main id="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
