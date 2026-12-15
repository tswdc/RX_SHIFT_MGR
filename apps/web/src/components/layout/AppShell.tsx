import { Info, LogOut, Sparkles, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Suspense, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Spinner } from '@/components/ui/misc';
import { useAuth } from '@/lib/auth';
import { useMe, useSwaps } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { MailConnectionBanner } from './MailConnectionBanner';
import { NAV_ITEMS } from './nav';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem('sidebar-collapsed') === '1';
  } catch {
    return false;
  }
}

/** Badge count of swap requests waiting for my answer. */
function usePendingForMe(userId: string | undefined): number {
  const { data } = useSwaps();
  return data?.filter((s) => s.status === 'PENDING' && s.target.userId === userId).length ?? 0;
}

/**
 * Mobile (< md): top bar + fixed bottom tab bar.
 * Desktop (≥ md): collapsible left sidebar.
 */
export function AppShell() {
  const { data: me } = useMe();
  const { signOut, accountName } = useAuth();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const pending = usePendingForMe(me?.id);
  const items = NAV_ITEMS.filter(
    (item) =>
      (!item.adminOnly || me?.role === 'ADMIN') && (!item.shiftsOnly || me?.worksShifts !== false),
  );

  const toggle = () => {
    setCollapsed((value) => {
      try {
        localStorage.setItem('sidebar-collapsed', value ? '0' : '1');
      } catch {
        // storage unavailable (private mode): keep in memory only
      }
      return !value;
    });
  };

  const badge = (to: string) =>
    to === '/swaps' && pending > 0 ? (
      <span className="grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">
        {pending}
      </span>
    ) : null;

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-card transition-[width] md:flex',
          collapsed ? 'w-[4.5rem]' : 'w-60',
        )}
      >
        <div className="flex items-center gap-2 p-3">
          <img src="/icons/icon.svg" alt="" className="size-9 shrink-0" />
          {!collapsed && <span className="font-semibold">RX Shift Manager</span>}
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-2" aria-label="เมนูหลัก">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'flex min-h-tap items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-accent',
                  isActive && 'bg-primary/10 text-primary',
                  collapsed && 'justify-center px-0',
                )
              }
            >
              <item.icon className="size-5 shrink-0" />
              {!collapsed && <span className="flex-1">{item.label}</span>}
              {!collapsed && badge(item.to)}
            </NavLink>
          ))}
        </nav>
        <div className="border-t p-2">
          {!collapsed && (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              <div className="truncate font-medium text-foreground">
                {me?.fullName ?? accountName}
              </div>
              <div>
                {me?.role !== 'ADMIN'
                  ? 'เภสัชกร'
                  : me.worksShifts
                    ? 'ผู้ดูแลระบบ · เภสัชกร'
                    : 'ผู้ดูแลระบบ'}
              </div>
            </div>
          )}
          <NavLink
            to="/changelog"
            title={collapsed ? 'มีอะไรใหม่' : undefined}
            className={({ isActive }) =>
              cn(
                'flex min-h-tap items-center gap-3 rounded-lg px-3 text-sm hover:bg-accent',
                isActive && 'bg-primary/10 text-primary',
                collapsed && 'justify-center px-0',
              )
            }
          >
            <Sparkles className="size-5" />
            {!collapsed && 'มีอะไรใหม่'}
          </NavLink>
          <NavLink
            to="/about"
            title={collapsed ? 'เกี่ยวกับ' : undefined}
            className={({ isActive }) =>
              cn(
                'flex min-h-tap items-center gap-3 rounded-lg px-3 text-sm hover:bg-accent',
                isActive && 'bg-primary/10 text-primary',
                collapsed && 'justify-center px-0',
              )
            }
          >
            <Info className="size-5" />
            {!collapsed && 'เกี่ยวกับ'}
          </NavLink>
          <button
            type="button"
            onClick={() => void signOut()}
            className={cn(
              'flex min-h-tap w-full items-center gap-3 rounded-lg px-3 text-sm hover:bg-accent',
              collapsed && 'justify-center px-0',
            )}
          >
            <LogOut className="size-5" />
            {!collapsed && 'ออกจากระบบ'}
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? 'ขยายแถบด้านข้าง' : 'ย่อแถบด้านข้าง'}
            className={cn(
              'flex min-h-tap w-full items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent',
              collapsed && 'justify-center px-0',
            )}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-5" />
            ) : (
              <PanelLeftClose className="size-5" />
            )}
            {!collapsed && 'ย่อ'}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
          <div className="flex min-h-14 items-center gap-2">
            <img src="/icons/icon.svg" alt="" className="size-8" />
            <span className="font-semibold">RX Shifts</span>
          </div>
          <div className="flex items-center">
            <NavLink
              to="/changelog"
              className="grid size-tap place-items-center rounded-lg hover:bg-accent"
              aria-label="มีอะไรใหม่"
            >
              <Sparkles className="size-5" />
            </NavLink>
            <NavLink
              to="/about"
              className="grid size-tap place-items-center rounded-lg hover:bg-accent"
              aria-label="เกี่ยวกับ"
            >
              <Info className="size-5" />
            </NavLink>
            <button
              type="button"
              onClick={() => void signOut()}
              className="grid size-tap place-items-center rounded-lg hover:bg-accent"
              aria-label="ออกจากระบบ"
            >
              <LogOut className="size-5" />
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 pt-4 pb-[calc(5rem+env(safe-area-inset-bottom))] md:px-8 md:py-6">
          <MailConnectionBanner />
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="เมนูหลัก"
          className="fixed inset-x-0 bottom-0 z-40 grid border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
          style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        >
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  'relative flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground',
                  isActive && 'text-primary',
                )
              }
            >
              <item.icon className="size-6" />
              {item.label}
              <span className="absolute top-1.5 left-1/2 ml-2">{badge(item.to)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
