'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Next.js Runtime Error Boundary Caught:', error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] w-full items-center justify-center p-6">
      <div className="w-full max-w-md">
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">This page could not load</h1>
        <p className="mt-1 text-muted-foreground">Try again. If it keeps happening, share the message below with your admin.</p>
        <p className="mt-5 max-h-40 overflow-auto break-words rounded-md bg-muted p-3 text-sm">
          {error.message || 'Unknown error'}
          {error.digest && <span className="block text-muted-foreground">Reference {error.digest}</span>}
        </p>
        <div className="mt-6 flex gap-2">
          <Button onClick={() => reset()}>Try again</Button>
          <Button variant="outline" asChild>
            <Link href="/dashboard">Go to Today</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
