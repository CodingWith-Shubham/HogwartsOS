'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Search, LogOut, Settings, Menu } from 'lucide-react';
import { isClientRecord } from '@/lib/clients';
import type { Lead } from '@/lib/sheets/types';
import { getNavForRole } from '@/lib/navigation';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { ThemeToggle } from '@/components/shared/ThemeToggle';

interface HeaderProps {
  onMenuClick: () => void;
}

export function Header({ onMenuClick }: HeaderProps) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<Lead[]>([]);
  const navItems = user ? getNavForRole(user.role) : [];
  const canSearchPeople = navItems.some((item) => item.href === '/clients');

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Only roles that can open client records get them in search.
  useEffect(() => {
    if (!open || !canSearchPeople) return;
    let active = true;
    fetch('/api/clients', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { leads: [] }))
      .then((data) => active && setPeople(data.leads ?? []))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, canSearchPeople]);

  return (
    <>
      <header className="flex h-14 items-center gap-3 border-b bg-background px-4 md:px-8">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onMenuClick} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </Button>

        <button
          onClick={() => setOpen(true)}
          className="hidden h-9 w-72 items-center gap-2 rounded-md border border-input px-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex"
        >
          <Search className="h-4 w-4" />
          <span>Find a client or page</span>
          <kbd className="ml-auto font-sans text-xs">Ctrl K</kbd>
        </button>

        <div className="flex-1" />

        <ThemeToggle />
        <NotificationBell />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label="Account" className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-secondary transition-colors">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary border border-border text-xs font-medium">
                {user?.initials}
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col">
                <span className="text-sm font-medium">{user?.name}</span>
                <span className="text-xs text-muted-foreground">@{user?.username}</span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => router.push('/settings')}>
              <Settings className="mr-2 h-4 w-4" />
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => { logout(); router.push('/login'); }} className="text-destructive">
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Find a client or page" />
        <CommandList>
          <CommandEmpty>Nothing matches that.</CommandEmpty>
          <CommandGroup heading="Pages">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.href}
                  onSelect={() => { router.push(item.href); setOpen(false); }}
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {item.label}
                </CommandItem>
              );
            })}
          </CommandGroup>
          {people.length > 0 && (
            <CommandGroup heading="Clients and leads">
              {people.map((p) => (
                <CommandItem
                  key={p.leadId}
                  value={`${p.name} ${p.whatsapp ?? ''} ${p.phoneNumber ?? ''} ${p.leadId}`}
                  onSelect={() => {
                    router.push(`${isClientRecord(p) ? '/clients' : '/sales'}?open=${encodeURIComponent(p.leadId)}`);
                    setOpen(false);
                  }}
                >
                  <span className="flex-1 truncate">{p.name}</span>
                  <span className="text-xs text-muted-foreground">{p.status}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </CommandDialog>
    </>
  );
}
