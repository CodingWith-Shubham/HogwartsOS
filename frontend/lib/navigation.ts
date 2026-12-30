import {
  LayoutDashboard,
  Inbox,
  Users,
  Repeat,
  Camera,
  Scissors,
  Clapperboard,
  Megaphone,
  MessageCircle,
  Wallet,
  BarChart3,
  Settings,
  Clock,
} from 'lucide-react';
import type { UserRole } from '@/lib/types';

export type NavGroup = 'Sell' | 'Produce' | 'Business' | 'Team';

export interface NavItem {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
  group?: NavGroup;
  /** Shown as a tab on the parent page instead of its own sidebar row. */
  parent?: string;
  /** Label when shown as a tab. */
  tabLabel?: string;
}

const SELL: UserRole[] = ['manager', 'admin', 'super_admin', 'sales'];

export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, roles: ['manager', 'super_admin'] },

  { label: 'Leads', href: '/sales', icon: Inbox, group: 'Sell', roles: SELL },
  { label: 'Clients', href: '/clients', icon: Users, group: 'Sell', roles: SELL },
  { label: 'Repeat sales', href: '/repeat-sales', icon: Repeat, group: 'Sell', roles: SELL },
  { label: 'WhatsApp', href: '/whatsapp', icon: MessageCircle, group: 'Sell', roles: SELL },

  { label: 'Production', href: '/manager', icon: Clapperboard, group: 'Produce', roles: ['manager', 'admin', 'super_admin'] },
  { label: 'Shoots', href: '/shoot', icon: Camera, group: 'Produce', roles: ['manager', 'super_admin', 'shoot'] },
  { label: 'Editing', href: '/editor', icon: Scissors, group: 'Produce', roles: ['manager', 'super_admin', 'editor'] },
  { label: 'Marketing', href: '/marketing', icon: Megaphone, group: 'Produce', roles: ['super_admin', 'admin', 'manager', 'editor', 'sales', 'marketing'] },

  { label: 'Finance', href: '/finance', icon: Wallet, group: 'Business', roles: ['manager', 'super_admin'] },
  { label: 'Analytics', href: '/analytics', icon: BarChart3, group: 'Business', roles: ['manager', 'super_admin'] },

  { label: 'Attendance', href: '/attendance', icon: Clock, group: 'Team', roles: ['manager', 'admin', 'super_admin', 'sales', 'shoot', 'editor', 'marketing'] },
  { label: 'Settings', href: '/settings', icon: Settings, group: 'Team', roles: ['manager', 'admin', 'super_admin', 'sales', 'shoot', 'editor', 'marketing'] },
];

/** Old addresses that saved links and bookmarks may still use. */
export const MOVED_PAGES: Record<string, string> = {
  '/shoot-dashboard': '/shoot',
  '/editor-dashboard': '/editor',
};

/** Every page a role may open. */
export function getNavForRole(role: UserRole): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export const isActivePath = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + '/');

/** Sidebar rows for a role, in order, split by group. */
export function getSidebarGroups(role: UserRole): { group?: NavGroup; items: NavItem[] }[] {
  const groups: { group?: NavGroup; items: NavItem[] }[] = [];
  getNavForRole(role)
    .filter((item) => !item.parent)
    .forEach((item) => {
      const last = groups[groups.length - 1];
      if (last && last.group === item.group) last.items.push(item);
      else groups.push({ group: item.group, items: [item] });
    });
  return groups;
}

/** Sibling pages shown as tabs above the current page, if there is more than one. */
export function getPageTabs(role: UserRole, pathname: string): NavItem[] {
  const allowed = getNavForRole(role);
  const current = allowed.find((item) => isActivePath(pathname, item.href));
  if (!current) return [];
  const root = current.parent ?? current.href;
  const tabs = allowed.filter((item) => item.href === root || item.parent === root);
  return tabs.length > 1 ? tabs : [];
}
