'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Root Layout Critical Error:', error);
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground antialiased">
        <div className="w-full max-w-md">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">The CRM could not load</h1>
          <p className="mt-1 text-muted-foreground">Reload it. If it keeps happening, share the message below with your admin.</p>
          <p className="mt-5 overflow-auto break-words rounded-md bg-muted p-3 text-sm">
            {error.message || 'Unknown error'}
          </p>
          <button
            onClick={() => reset()}
            className="mt-6 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
