'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { getSidebarGroups, isActivePath, NAV_ITEMS } from '@/lib/navigation';
import type { UserRole } from '@/lib/types';

/** Navigation rows, shared by the sidebar and the mobile menu. */
export function NavList({
  role,
  collapsed = false,
  onNavigate,
}: {
  role: UserRole;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const parent = NAV_ITEMS.find((item) => isActivePath(pathname, item.href))?.parent;

  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-4">
      {getSidebarGroups(role).map(({ group, items }, index) => (
        <div key={group ?? 'top'} className={cn(index > 0 && (collapsed ? 'mt-2 border-t pt-2' : 'mt-5'))}>
          {group && !collapsed && <p className="mb-1 px-2.5 text-xs text-muted-foreground">{group}</p>}
          <ul className="space-y-px">
            {items.map((item) => {
              const active = isActivePath(pathname, item.href) || parent === item.href;
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      'flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-foreground/10 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
                      collapsed && 'justify-center px-0'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
