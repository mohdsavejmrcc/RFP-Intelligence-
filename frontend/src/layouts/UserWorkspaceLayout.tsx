import { Suspense, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { BrandMark, LoadingRows, initials, roleLabels } from '../components/forge';

const navItems = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/upload', label: 'Upload', icon: Upload, permission: 'rfps:create' },
  { to: '/app/assessments', label: 'Assessments', icon: FileBarChart2, permission: 'rfps:read' },
];

const accountItems = [
  { to: '/app/profile', label: 'Profile', icon: UserRound },
  { to: '/app/settings', label: 'Settings', icon: Settings },
];

const workflow = [
  { key: 'upload', label: 'Upload RFP', match: (p: string) => p.startsWith('/app/upload') },
  { key: 'assess', label: 'Automated assessment', match: (p: string) => p.startsWith('/app/assessments') },
  { key: 'report', label: 'Intelligence report', match: (p: string) => p.startsWith('/app/reports') },
];

export type WorkspaceOutletContext = {
  displayName: string;
};

export function UserWorkspaceLayout() {
  const { user, logout, hasPermission, hasRole } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const visibleNav = useMemo(
    () => navItems.filter((item) => !item.permission || hasPermission(item.permission)),
    [hasPermission]
  );

  const displayName = user?.name || 'User';
  const activeStep = workflow.findIndex((s) => s.match(pathname));

  const signOut = async () => {
    await logout();
    navigate('/login');
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-all',
      isActive
        ? 'bg-ink text-white shadow-sm'
        : 'text-mute hover:bg-panel hover:text-text'
    );

  return (
    <div className="min-h-screen text-text">
      <header className="sticky top-0 z-30 border-b border-line/80 bg-panel/80 backdrop-blur-md">
        <div className="mx-auto flex h-[4.25rem] max-w-6xl items-center gap-6 px-4 lg:px-6">
          <Link to="/app" className="shrink-0 transition hover:opacity-90">
            <BrandMark />
          </Link>

          <nav
            className="hidden items-center gap-1 rounded-2xl border border-line/70 bg-paper/60 p-1 md:flex"
            aria-label="Workspace"
          >
            {visibleNav.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={linkClass}>
                <item.icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {hasRole('admin', 'super_admin') ? (
              <Link
                to="/admin"
                className="hidden items-center gap-1.5 rounded-xl border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-text shadow-sm transition-colors hover:border-signal/30 hover:bg-signal-soft/50 sm:inline-flex"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-signal" />
                Admin console
              </Link>
            ) : null}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-xl border border-transparent p-1 pr-2.5 transition-colors hover:border-line hover:bg-panel"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-signal-soft to-signal/15 font-mono text-xs font-semibold text-signal-ink ring-1 ring-signal/15">
                  {initials(displayName)}
                </span>
                <span className="hidden text-left leading-tight sm:block">
                  <span className="block max-w-[140px] truncate text-sm font-medium">
                    {displayName}
                  </span>
                  <span className="block text-[11px] text-mute">
                    {user ? roleLabels[user.role] ?? user.role : ''}
                  </span>
                </span>
                <Menu className="h-4 w-4 text-mute md:hidden" />
              </button>

              {menuOpen ? (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl border border-line bg-panel/95 p-1.5 shadow-lift backdrop-blur-md"
                  >
                    <div className="md:hidden">
                      {visibleNav.map((item) => (
                        <MenuLink key={item.to} {...item} onSelect={() => setMenuOpen(false)} />
                      ))}
                      <div className="my-1 h-px bg-line-soft" />
                    </div>
                    {accountItems.map((item) => (
                      <MenuLink key={item.to} {...item} onSelect={() => setMenuOpen(false)} />
                    ))}
                    {hasRole('admin', 'super_admin') ? (
                      <MenuLink
                        to="/admin"
                        label="Admin console"
                        icon={ShieldCheck}
                        onSelect={() => setMenuOpen(false)}
                      />
                    ) : null}
                    <div className="my-1 h-px bg-line-soft" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void signOut()}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-bad transition-colors hover:bg-bad-soft"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign out
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="border-t border-line-soft/80 bg-paper/50">
          <ol className="mx-auto flex max-w-6xl items-center gap-2 overflow-x-auto px-4 py-2.5 lg:px-6">
            {workflow.map((step, i) => {
              const state =
                activeStep === -1
                  ? 'idle'
                  : i < activeStep
                    ? 'done'
                    : i === activeStep
                      ? 'active'
                      : 'idle';
              return (
                <li key={step.key} className="flex shrink-0 items-center gap-2">
                  <span
                    className={cn(
                      'grid h-6 w-6 place-items-center rounded-full font-mono text-[10px] font-semibold transition',
                      state === 'active' && 'bg-signal text-white shadow-sm shadow-signal/30',
                      state === 'done' && 'bg-ink text-white',
                      state === 'idle' && 'border border-line bg-panel text-mute'
                    )}
                  >
                    {i + 1}
                  </span>
                  <span
                    className={cn(
                      'text-xs font-medium',
                      state === 'active' ? 'text-text' : 'text-mute'
                    )}
                  >
                    {step.label}
                  </span>
                  {i < workflow.length - 1 ? (
                    <span className="mx-1.5 h-px w-10 bg-line" aria-hidden />
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-9 lg:px-6">
        <Suspense fallback={<LoadingRows rows={5} />}>
          <Outlet context={{ displayName } satisfies WorkspaceOutletContext} />
        </Suspense>
      </main>
    </div>
  );
}

function MenuLink({
  to,
  label,
  icon: Icon,
  end,
  onSelect,
}: {
  to: string;
  label: string;
  icon: typeof X;
  end?: boolean;
  onSelect: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      role="menuitem"
      onClick={onSelect}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
          isActive ? 'bg-signal-soft text-signal-ink' : 'text-text hover:bg-grey-soft'
        )
      }
    >
      <Icon className="h-4 w-4" />
      {label}
    </NavLink>
  );
}
