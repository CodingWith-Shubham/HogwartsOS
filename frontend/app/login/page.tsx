'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthShell } from '@/components/layout/AuthShell';
import { Loader2 } from 'lucide-react';
import { SESSION_KEY } from '@/lib/auth';

export default function LoginPage() {
  const { login, isLoading } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await login(email, password);
    if (ok) {
      if (typeof window !== 'undefined') {
        const session = window.localStorage.getItem(SESSION_KEY);
        if (session) {
          try {
            const u = JSON.parse(session);
            router.replace(u.redirectTo || '/dashboard');
            return;
          } catch (e) {
            console.error('Failed to parse logged in user redirect:', e);
          }
        }
      }
      router.replace('/dashboard');
    }
  };

  return (
    <AuthShell title="Sign in" description="Use your studio email and password.">
      <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11"
              autoComplete="email"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11"
              autoComplete="current-password"
              required
            />
          </div>
          <Button type="submit" className="h-11 w-full" disabled={isLoading}>
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isLoading ? 'Signing in' : 'Sign in'}
          </Button>
      </form>
      <Link
        href="/forgot-password"
        className="mt-6 inline-block text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        Forgot your password?
      </Link>
    </AuthShell>
  );
}
