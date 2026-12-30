'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PaymentProofDialog } from '@/components/shared/PaymentProofDialog';
import { formatDate, formatINR } from '@/lib/formatter';
import {
  isPaymentToVerify,
  isVerifiedPayment,
  paymentSaleId,
  readPayment as read,
  type SaleBalance,
} from '@/lib/payments';
import { SALE_TYPES, type SaleType } from '@/lib/stages';

/** Builds the screenshot viewer's input. Verify is offered only while the payment still needs it. */
export const toPaymentProof = (p: any, onVerify?: (payment: any) => Promise<void>) => ({
  clientName: read(p, 'clientName', 'client_name'),
  label: read(p, 'installmentLabel', 'installment_label') || 'Payment',
  amount: Number(p.amount || 0),
  screenshotUrl: read(p, 'screenshotUrl', 'screenshot_url'),
  reference: read(p, 'utrNumber', 'utr_number'),
  onVerify: onVerify && isPaymentToVerify(p) ? () => onVerify(p) : undefined,
});

export function PaymentHistory({
  payments,
  balance,
  saleTypeById,
  onVerify,
}: {
  /** Newest first. */
  payments: any[];
  /** From saleBalance(). Leave out when the totals are shown elsewhere. */
  balance?: SaleBalance;
  saleTypeById?: Map<string, SaleType>;
  /** Lets the viewer verify a payment. It is only reachable from the screenshot. */
  onVerify?: (payment: any) => Promise<void>;
}) {
  const [proof, setProof] = useState<any | null>(null);
  return (
    <div>
      {balance && (
        <dl className="mb-3 flex flex-wrap gap-x-8 gap-y-2">
          <div>
            <dt className="text-xs text-muted-foreground">Collected</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatINR(balance.collected)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Outstanding</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatINR(balance.remaining)}</dd>
          </div>
          {balance.extras > 0 && (
            <div>
              <dt className="text-xs text-muted-foreground">Extras paid</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatINR(balance.extras)}</dd>
            </div>
          )}
        </dl>
      )}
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
            const type = saleTypeById?.get(paymentSaleId(p));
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
                </div>
                {screenshot && (
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => setProof(p)}>
                    View screenshot
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <PaymentProofDialog
        proof={proof && toPaymentProof(proof, onVerify)}
        onClose={() => setProof(null)}
      />
    </div>
  );
}
