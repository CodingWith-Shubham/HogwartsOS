'use client';

import { PanelLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Brand } from '@/components/layout/Brand';
import { NavList } from '@/components/layout/NavList';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { user } = useAuth();

  return (
    <aside
      className={cn('hidden shrink-0 flex-col border-r bg-sidebar md:flex', collapsed ? 'w-[60px]' : 'w-[220px]')}
    >
      <div className={cn('flex h-14 items-center', collapsed ? 'justify-center' : 'px-4')}>
        <Brand compact={collapsed} />
      </div>
      {user && <NavList role={user.role} collapsed={collapsed} />}
      <div className={cn('p-2', collapsed && 'flex justify-center')}>
        <Button
          variant="ghost"
          size={collapsed ? 'icon' : 'sm'}
          className={cn('text-muted-foreground', !collapsed && 'w-full justify-start gap-2.5 px-2.5')}
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <PanelLeft className="h-4 w-4" />
          {!collapsed && 'Collapse'}
        </Button>
      </div>
    </aside>
  );
}
