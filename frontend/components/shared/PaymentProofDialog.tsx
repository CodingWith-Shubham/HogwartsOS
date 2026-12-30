'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatINR } from '@/lib/formatter';

export interface PaymentProof {
  clientName: string;
  /** What the money is for, such as "Advance" or "Extra revision". */
  label: string;
  amount: number;
  screenshotUrl: string;
  reference?: string;
  /** Runs only from inside this viewer. Leave out to show the proof without verifying. */
  onVerify?: () => Promise<void>;
}

const driveFileId = (url: string) =>
  /drive\.google\.com/.test(url) ? url.match(/\/d\/([\w-]+)|[?&]id=([\w-]+)/)?.slice(1).find(Boolean) : undefined;

/** Shows the client's proof of payment. A payment can only be verified from here. */
export function PaymentProofDialog({ proof, onClose }: { proof: PaymentProof | null; onClose: () => void }) {
  // Verify stays off until the proof has been displayed or opened.
  const [seen, setSeen] = useState(false);
  const [broken, setBroken] = useState(false);
  const [verifying, setVerifying] = useState(false);

  // Callers rebuild the proof object on every refresh, so watch what it points at instead.
  const proofKey = proof ? `${proof.screenshotUrl} ${proof.label} ${proof.amount}` : '';
  useEffect(() => {
    setSeen(false);
    setBroken(false);
    setVerifying(false);
  }, [proofKey]);

  const url = proof?.screenshotUrl.trim() ?? '';
  const driveId = driveFileId(url);
  const isPdf = /\.pdf($|\?)/i.test(url);

  const verify = async () => {
    if (!proof?.onVerify) return;
    setVerifying(true);
    try {
      await proof.onVerify();
      onClose();
    } catch {
      // The caller has already told the user what went wrong; keep the proof open.
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Dialog open={Boolean(proof)} onOpenChange={(open) => !open && !verifying && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Payment screenshot</DialogTitle>
          <DialogDescription>
            {proof && [proof.clientName, proof.label].filter(Boolean).join(', ')}
          </DialogDescription>
        </DialogHeader>
        {proof && (
          <>
            <dl className="grid grid-cols-[7rem_1fr] gap-y-1">
              <dt className="text-muted-foreground">Amount due</dt>
              <dd className="font-medium tabular-nums">{formatINR(proof.amount)}</dd>
              <dt className="text-muted-foreground">Reference</dt>
              <dd className="break-all tabular-nums">
                {proof.reference && proof.reference !== 'Not provided' ? proof.reference : 'Not given'}
              </dd>
            </dl>

            {!url ? (
              <p className="rounded-md bg-warning/10 px-3 py-2 text-warning">
                No screenshot is saved for this payment. Upload one before verifying it.
              </p>
            ) : (
              <>
                {driveId || isPdf ? (
                  <iframe
                    title="Payment proof"
                    src={driveId ? `https://drive.google.com/file/d/${driveId}/preview` : url}
                    className="h-[55vh] w-full rounded-md border"
                    onLoad={() => setSeen(true)}
                  />
                ) : broken ? (
                  <p className="rounded-md bg-muted px-3 py-2">
                    The screenshot can&apos;t be shown here. Open it in a new tab to check it.
                  </p>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- proof can come from any host
                  <img
                    src={url}
                    alt={`Payment screenshot from ${proof.clientName}`}
                    className="max-h-[55vh] w-full rounded-md border bg-muted object-contain"
                    onLoad={() => setSeen(true)}
                    onError={() => setBroken(true)}
                  />
                )}
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSeen(true)}
                  className="inline-flex w-fit items-center gap-1 text-[13px] font-medium underline underline-offset-4"
                >
                  Open in a new tab <ExternalLink className="h-3 w-3" />
                </a>
              </>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={verifying}>
                Close
              </Button>
              {proof.onVerify && (
                <Button onClick={() => void verify()} disabled={!url || !seen || verifying}>
                  {verifying && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Verify payment
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
