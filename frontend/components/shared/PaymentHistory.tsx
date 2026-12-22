'use client';

import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatDate, formatINR } from '@/lib/formatter';
import { SALE_TYPES, type SaleType } from '@/lib/stages';

const VERIFIED = ['payment verified', 'verified', 'payment completed', 'screenshot verified', 'payment confirmed'];
const ADDON_LABELS = ['addon payment', 'addon', 'revision addon'];

const read = (p: any, camel: string, snake: string) => String(p?.[camel] ?? p?.[snake] ?? '').trim();

export const isVerifiedPayment = (p: any) => VERIFIED.includes(read(p, 'paymentStatus', 'payment_status').toLowerCase());
export const isAddonPayment = (p: any) =>
  ADDON_LABELS.includes(read(p, 'installmentLabel', 'installment_label').toLowerCase());

/** Collected includes everything verified; remaining ignores add-ons and repeat sales. */
export function paymentTotals(payments: any[], cost: number, { ignoreRepeatSales = false } = {}) {
  let collected = 0;
  let base = 0;
  payments.filter(isVerifiedPayment).forEach((p) => {
    const amount = Number(p.amount || 0);
    collected += amount;
    const linked = ignoreRepeatSales && read(p, 'upsellCrossSellId', 'upsell_crosssell_id');
    if (!isAddonPayment(p) && !linked) base += amount;
  });
  return { collected, remaining: cost > 0 ? Math.max(0, cost - base) : 0 };
}

export function PaymentHistory({
  payments,
  cost,
  saleTypeById,
  ignoreRepeatSales,
  totals,
  renderAction,
}: {
  payments: any[];
  cost: number;
  saleTypeById?: Map<string, SaleType>;
  ignoreRepeatSales?: boolean;
  /** Use the caller's own totals instead of computing them here. */
  totals?: { collected: number; remaining: number };
  renderAction?: (payment: any) => React.ReactNode;
}) {
  const { collected, remaining } = totals ?? paymentTotals(payments, cost, { ignoreRepeatSales });
  return (
    <div>
      <dl className="mb-3 flex gap-8">
        <div>
          <dt className="text-xs text-muted-foreground">Collected</dt>
          <dd className="text-lg font-semibold tabular-nums">{formatINR(collected)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Remaining</dt>
          <dd className="text-lg font-semibold tabular-nums">{formatINR(remaining)}</dd>
        </div>
      </dl>
      {payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments recorded yet.</p>
      ) : (
        <ul className="divide-y border-y">
          {payments.map((p, i) => {
            const date =
              read(p, 'verifiedAt', 'verified_at') || read(p, 'paymentLinkSentAt', 'payment_link_sent_at');
            const status = read(p, 'paymentStatus', 'payment_status') || 'Pending';
            const screenshot = read(p, 'screenshotUrl', 'screenshot_url');
            const utr = read(p, 'utrNumber', 'utr_number');
            const cashBy = read(p, 'cashCollectedBy', 'cash_collected_by');
            const type = saleTypeById?.get(read(p, 'upsellCrossSellId', 'upsell_crosssell_id'));
            return (
              <li key={read(p, 'paymentId', 'payment_id') || i} className="py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-medium">
                    {read(p, 'installmentLabel', 'installment_label') || 'Custom'}
                    {type && <span className="ml-2 font-normal text-muted-foreground">{SALE_TYPES[type].label}</span>}
                  </p>
                  <p className="font-medium tabular-nums">{formatINR(Number(p.amount || 0))}</p>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{date ? formatDate(date) : 'No date'}</span>
                  <span>{read(p, 'paymentMode', 'payment_mode') || 'Online'}</span>
                  <Badge
                    className={
                      isVerifiedPayment(p)
                        ? 'border-transparent bg-success/10 text-success hover:bg-success/10'
                        : 'border-transparent bg-warning/10 text-warning hover:bg-warning/10'
                    }
                  >
                    {status}
                  </Badge>
                  {cashBy && <span>Collected by {cashBy}</span>}
                  {utr && utr !== 'Not provided' && <span>Ref {utr}</span>}
                  {screenshot && (
                    <a
                      href={screenshot}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
                    >
                      Screenshot <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                {renderAction?.(p)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
