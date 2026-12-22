'use client';

import { useEffect, useState } from 'react';
import { X, Download, Share, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Detect iOS Safari (no beforeinstallprompt support)
function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !(window as any).MSStream;
}

function isInStandaloneMode() {
  if (typeof window === 'undefined') return false;
  return (
    ('standalone' in window.navigator && (window.navigator as any).standalone) ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

export function PWAInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Don't show if already installed or dismissed this session
    if (isInStandaloneMode()) return;
    if (sessionStorage.getItem('pwa-dismissed')) return;

    if (isIOS()) {
      const t = setTimeout(() => setShowIOSGuide(true), 3000);
      return () => clearTimeout(t);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setTimeout(() => setShowBanner(true), 2000);
    };

    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') setShowBanner(false);
    } finally {
      setDeferredPrompt(null);
      setInstalling(false);
    }
  };

  const handleDismiss = (forBanner = true) => {
    sessionStorage.setItem('pwa-dismissed', '1');
    setDismissed(true);
    if (forBanner) setShowBanner(false);
    else setShowIOSGuide(false);
  };

  if (dismissed) return null;

  // ── Android / Desktop install banner ──────────────────────────────────────
  if (showBanner && deferredPrompt) {
    return (
      <div
        role="dialog"
        aria-label="Install Hogwarts CRM app"
        className="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-24 sm:max-w-sm z-[60] animate-slide-in"
      >
        <div className="rounded-lg border bg-popover p-5 shadow-lg">
          <p className="font-semibold">Install the CRM</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Open it from your home screen, without the browser bar.
          </p>
          <div className="mt-4 flex gap-2">
            <Button size="sm" onClick={handleInstall} disabled={installing}>
              {installing ? 'Installing' : 'Install'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => handleDismiss(true)}>
              Not now
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ── iOS Safari "Add to Home Screen" guide ─────────────────────────────────
  if (showIOSGuide) {
    return (
      <div
        role="dialog"
        aria-label="Install Hogwarts CRM on iOS"
        className="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-24 sm:max-w-sm z-[60] animate-slide-in"
      >
        <div
          className="relative overflow-hidden rounded-lg border border-info/30 shadow-black/60"
          style={{ background: 'linear-gradient(135deg, hsl(215 28% 13%) 0%, hsl(215 28% 9%) 100%)' }}
        >
          <div className="h-0.5 w-full" />
          <button
            onClick={() => handleDismiss(false)}
            className="absolute top-3 right-3 rounded-full p-1 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="p-5 pr-10">
            <div className="flex items-center gap-3 mb-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icon-192x192.png"
                alt="Hogwarts CRM icon"
                className="w-12 h-12 rounded-lg border border-info/30 shrink-0"
              />
              <div>
                <p className="font-semibold text-sm text-foreground">Install on iPhone / iPad</p>
                <p className="text-xs text-info font-medium mt-0.5">Add to Home Screen</p>
              </div>
            </div>

            <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
              Safari doesn&apos;t support automatic install. Follow these 2 quick steps:
            </p>

            <ol className="space-y-2.5 text-xs text-foreground/80">
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-info/20 text-info font-semibold text-[11px]">1</span>
                <span>
                  Tap the{' '}
                  <span className="inline-flex items-center gap-0.5 text-info font-medium">
                    <Share className="h-3 w-3" /> Share
                  </span>{' '}
                  button at the bottom of Safari
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-info/20 text-info font-semibold text-[11px]">2</span>
                <span>
                  Scroll down and tap{' '}
                  <span className="inline-flex items-center gap-0.5 text-info font-medium">
                    <Plus className="h-3 w-3" /> Add to Home Screen
                  </span>
                </span>
              </li>
            </ol>

            <div className="mt-4 flex justify-center">
              <div className="text-[11px] text-muted-foreground text-center px-3 py-1.5 rounded-lg bg-muted border border-border/50">
                ↓ Safari toolbar is at the bottom of your screen
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
