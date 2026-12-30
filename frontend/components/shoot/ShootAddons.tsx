'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { PaymentProofDialog, type PaymentProof } from '@/components/shared/PaymentProofDialog';
import { SetAddonPriceDialog } from '@/components/sales/SetAddonPriceDialog';
import { UploadScreenshotDialog } from '@/components/sales/UploadScreenshotDialog';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { formatDate, formatINR } from '@/lib/formatter';
import { addonStatus, billableAddons } from '@/lib/shoot-addons';
import type { Lead, Shoot } from '@/lib/sheets/types';

const STATUS = {
  pending: { label: 'Needs a price', variant: 'outline' },
  price_set: { label: 'Price sent', variant: 'secondary' },
  screenshot_received: { label: 'Screenshot received', variant: 'default' },
  verified: { label: 'Verified', variant: 'default' },
} as const;

/** Extras used on a shoot, from setting the price to verifying the money. Shown in Leads and Production. */
export function ShootAddons({
  shoots,
  leads,
  onRefresh,
}: {
  shoots: Shoot[];
  leads: Lead[];
  onRefresh: () => Promise<unknown>;
}) {
  const { user } = useAuth();
  const [pricing, setPricing] = useState<Shoot | null>(null);
  const [uploading, setUploading] = useState<Shoot | null>(null);
  const [proof, setProof] = useState<PaymentProof | null>(null);
  const rows = useMemo(() => billableAddons(shoots), [shoots]);
  const canVerify = ['manager', 'sales', 'admin', 'super_admin'].includes((user?.role ?? '').toLowerCase());

  const save = async (shoot: Shoot, body: Record<string, unknown>) => {
    const res = await authFetch('/api/shoots', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shootId: shoot.shootId, ...body }),
    });
    if (!res.ok) throw new Error('Please try again');
  };

  const verify = async (shoot: Shoot) => {
    try {
      await save(shoot, {
        addonPaymentStatus: 'verified',
        verified_by: user?.name,
        verified_at: new Date().toISOString(),
      });
      toast.success('Payment verified');
      await onRefresh();
    } catch (error) {
      toast.error('The payment could not be verified', {
        description: error instanceof Error ? error.message : undefined,
      });
      throw error;
    }
  };

  const columns: Column<Shoot>[] = [
    {
      key: 'client',
      header: 'Client',
      sortable: true,
      sortValue: (shoot) => shoot.clientName,
      mobilePrimary: true,
      cell: (shoot) => (
        <div>
          <p className="font-medium">{shoot.clientName}</p>
          <p className="text-[13px] text-muted-foreground">
            {[formatDate(shoot.shootDate), shoot.episodeLabel].filter(Boolean).join(', ')}
          </p>
        </div>
      ),
    },
    {
      key: 'details',
      header: 'Extras used',
      cell: (shoot) => {
        const used = [
          ['Extra cameras', shoot.extraCamera],
          ['Extra teleprompter', shoot.extraTeleprompter],
          ['Extra hours', shoot.extraDurationHours],
        ].filter(([, count]) => Number(count) > 0);
        return (
          <div className="space-y-0.5 text-[13px]">
            {used.map(([label, count]) => <p key={label}>{label}: {count}</p>)}
            {shoot.scopeChanges?.includes('Behind the scenes') && <p>Behind the scenes</p>}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Payment',
      mobileHighlight: true,
      cell: (shoot) => {
        const { label, variant } = STATUS[addonStatus(shoot)];
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={variant}>{label}</Badge>
            {Number(shoot.additionalCost) > 0 && (
              <span className="text-[13px] font-medium tabular-nums">{formatINR(Number(shoot.additionalCost))}</span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      mobileFooter: true,
      cell: (shoot) => {
        const status = addonStatus(shoot);
        return (
          <div className="flex flex-wrap gap-2">
            {status === 'pending' && (
              <Button size="sm" onClick={() => setPricing(shoot)}>Set price</Button>
            )}
            {status === 'price_set' && (
              <>
                <Button size="sm" variant="outline" onClick={() => setUploading(shoot)}>Upload screenshot</Button>
                <Button size="sm" variant="outline" onClick={() => setPricing(shoot)}>Change price</Button>
              </>
            )}
            {shoot.addonScreenshot && (
              <Button
                size="sm"
                variant={status === 'screenshot_received' ? 'default' : 'outline'}
                onClick={() =>
                  setProof({
                    clientName: shoot.clientName,
                    label: 'Extras on the shoot',
                    amount: Number(shoot.additionalCost || 0),
                    screenshotUrl: shoot.addonScreenshot ?? '',
                    reference: shoot.addonUtr,
                    onVerify: canVerify && status === 'screenshot_received' ? () => verify(shoot) : undefined,
                  })
                }
              >
                {status === 'screenshot_received' && canVerify ? 'Check and verify' : 'View screenshot'}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <DataTable data={rows} columns={columns} emptyMessage="No extras to bill." />
      <SetAddonPriceDialog
        open={Boolean(pricing)}
        onOpenChange={(open) => !open && setPricing(null)}
        shoot={pricing}
        clientEmail={pricing?.emailId || leads.find((lead) => lead.leadId === pricing?.leadId)?.clientEmail || ''}
        onSuccess={() => void onRefresh()}
      />
      <UploadScreenshotDialog
        open={Boolean(uploading)}
        onOpenChange={(open) => !open && setUploading(null)}
        payment={null}
        extra={
          uploading && {
            clientName: uploading.clientName,
            label: 'Extras on the shoot',
            save: (screenshotUrl, utr) =>
              save(uploading, {
                addonScreenshot: screenshotUrl,
                addonUtr: utr,
                addonPaymentStatus: 'screenshot_received',
              }),
          }
        }
        onSuccess={() => void onRefresh()}
      />
      <PaymentProofDialog proof={proof} onClose={() => setProof(null)} />
    </>
  );
}
