'use client';

import { useState, useEffect, useMemo } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AuthGuard } from '@/components/AuthGuard';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { getNavForRole, getPageTabs, isActivePath, MOVED_PAGES } from '@/lib/navigation';
import { Brand } from '@/components/layout/Brand';
import { NavList } from '@/components/layout/NavList';
import { useAuth } from '@/lib/auth-context';
import ChatBot from '@/components/shared/ChatBot';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const navItems = useMemo(() => (user ? getNavForRole(user.role) : []), [user]);

  const pageTabs = user ? getPageTabs(user.role, pathname) : [];

  useEffect(() => {
    if (isLoading || !user) return;
    const allowed = navItems.some(
      (item) => pathname === item.href || pathname.startsWith(item.href + '/')
    );
    if (!allowed && pathname !== '/') {
      router.replace(MOVED_PAGES[pathname] ?? user.redirectTo);
    }
  }, [user, isLoading, pathname, navItems, router]);

  const isAllowed = !user || navItems.some(
    (item) => pathname === item.href || pathname.startsWith(item.href + '/')
  );

  if (!isAllowed && pathname !== '/') {
    return null;
  }

  return (
    <AuthGuard>
      <div className="flex h-screen overflow-hidden bg-background">
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="flex w-[260px] flex-col gap-0 bg-sidebar p-0">
            <SheetHeader className="flex h-14 justify-center space-y-0 px-4">
              <SheetTitle>
                <Brand />
              </SheetTitle>
            </SheetHeader>
            {user && <NavList role={user.role} onNavigate={() => setMobileOpen(false)} />}
          </SheetContent>
        </Sheet>

        <div className="flex flex-1 flex-col min-w-0">
          <Header onMenuClick={() => setMobileOpen(true)} />
          <main className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1400px] px-4 pb-24 pt-5 md:px-8 md:pt-7">
              {pageTabs.length > 0 && (
                <nav aria-label="Section" className="mb-6 flex h-10 gap-6 border-b">
                  {pageTabs.map((tab) => {
                    const active = isActivePath(pathname, tab.href);
                    return (
                      <Link
                        key={tab.href}
                        href={tab.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          '-mb-px flex items-center border-b-2 text-sm font-medium transition-colors',
                          active
                            ? 'border-foreground text-foreground'
                            : 'border-transparent text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {tab.tabLabel ?? tab.label}
                      </Link>
                    );
                  })}
                </nav>
              )}
              {children}
            </div>
          </main>
        </div>
        <ChatBot />
      </div>
    </AuthGuard>
  );
}
