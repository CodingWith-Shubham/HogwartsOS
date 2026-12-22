'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthShell } from '@/components/layout/AuthShell';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      toast.error('Please enter your email address');
      return;
    }
    setIsSubmitting(true);
    setSuccessMessage('');

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setSuccessMessage(data.message || 'Password reset link has been sent to your email.');
        toast.success('Reset Link Sent', {
          description: 'Check your inbox for password reset instructions.',
        });
      } else {
        toast.error('Request Failed', {
          description: data.error || 'Failed to send reset link',
        });
      }
    } catch (err) {
      toast.error('Request Failed', {
        description: 'Failed to connect to authentication server',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={successMessage ? 'Check your email' : 'Reset your password'}
      description={successMessage || 'Enter your studio email and we will send you a reset link.'}
    >
      {!successMessage && (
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
          <Button type="submit" className="h-11 w-full" disabled={isSubmitting}>
            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isSubmitting ? 'Sending link' : 'Send reset link'}
          </Button>
        </form>
      )}
      <Link href="/login" className="mt-6 inline-block text-muted-foreground underline underline-offset-4 hover:text-foreground">
        Back to sign in
      </Link>
    </AuthShell>
  );
}
