import { Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Boxes,
  ClipboardList,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { cn } from '../lib/utils';
import { BrandMark, LoadingRows, initials, roleLabels } from '../components/forge';

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission?: string;
  end?: boolean;
};

const navGroups: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Overview',
    items: [{ to: '/admin', label: 'Operations', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Product',
    items: [
      { to: '/admin/product-context', label: 'Product 9.0 context', icon: Boxes },
    ],
  },
  {
    label: 'Assessment',
    items: [
      { to: '/admin/rfps', label: 'RFPs', icon: FileSearch, permission: 'rfps:read' },
      { to: '/admin/compliance', label: 'Compliance', icon: ClipboardList, permission: 'compliance:read' },
      { to: '/admin/gap-analysis', label: 'Gap analysis', icon: ShieldAlert, permission: 'compliance:read' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/admin/users', label: 'Users', icon: Users, permission: 'users:read' },
      { to: '/admin/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function AppLayout() {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const groups = navGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => !i.permission || hasPermission(i.permission)),
    }))
    .filter((g) => g.items.length > 0);

  const signOut = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen text-text">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-[17rem] flex-col bg-ink text-white/80 transition-transform duration-300 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0',
          drawerOpen ? 'translate-x-0' : '-translate-x-full'
        )}
        aria-label="Admin navigation"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-80"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 80% 40% at 0% 0%, rgba(31,94,255,0.22), transparent 55%)',
          }}
        />
        <div className="relative flex items-center justify-between border-b border-white/10 px-5 py-5">
          <BrandMark inverse subtitle="Admin console" />
          <button
            type="button"
            className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white lg:hidden"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="relative flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {groups.map((group) => (
            <div key={group.label}>
              <div className="px-3 pb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-white/30">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all',
                        isActive
                          ? 'bg-white/10 text-white shadow-sm before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-signal'
                          : 'text-white/60 hover:bg-white/[0.06] hover:text-white'
                      )
                    }
                  >
                    <item.icon className="h-4 w-4 shrink-0 opacity-80" />
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="relative border-t border-white/10 p-3">
          <NavLink
            to="/app"
            className="mb-2 flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/8 hover:text-white"
          >
            Open client workspace
            <ArrowUpRight className="h-3.5 w-3.5" />
          </NavLink>
          <div className="flex items-center gap-3 rounded-xl px-2 py-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-signal to-signal-ink font-mono text-xs font-semibold text-white shadow-sm">
              {initials(user?.name)}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-sm font-medium text-white">{user?.name}</div>
              <div className="truncate text-[11px] text-white/40">
                {user ? roleLabels[user.role] ?? user.role : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {drawerOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-ink/50 lg:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation"
        />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line/80 bg-panel/80 px-4 backdrop-blur-md lg:hidden">
          <button
            type="button"
            className="rounded-xl p-2 text-mute hover:bg-grey-soft"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <BrandMark subtitle="Admin console" />
        </header>

        <main className="flex-1 overflow-x-hidden">
          <div className="mx-auto max-w-7xl px-4 py-9 lg:px-8">
            <Suspense fallback={<LoadingRows rows={5} />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
