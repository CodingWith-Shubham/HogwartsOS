import { AlertCircle, CheckCircle2, ExternalLink } from 'lucide-react';
import type { Lead } from '@/lib/sheets/types';
import {
  getPaymentStatus,
  getScreenshotUrl,
  isPaymentVerified,
  isPendingPaymentVerification,
  PAYMENT_STATUS,
} from '@/lib/sheets/payment-utils';
import { cn } from '@/lib/utils';

interface PaymentStatusIndicatorProps {
  lead: Lead;
  className?: string;
}

export function PaymentStatusIndicator({ lead, className }: PaymentStatusIndicatorProps) {
  const status = getPaymentStatus(lead);
  if (!status) return null;

  const screenshotUrl = getScreenshotUrl(lead);

  if (isPaymentVerified(lead)) {
    return (
      <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
        <span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
          <CheckCircle2 className="h-3 w-3" />
          Payment Verified
        </span>
        {screenshotUrl && (
          <a
            href={screenshotUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success hover:bg-success/20 transition-colors"
          >
            View SS
            <ExternalLink className="h-3 w-3 opacity-70" />
          </a>
        )}
      </span>
    );
  }

  if (isPendingPaymentVerification(lead)) {
    if (screenshotUrl) {
      return (
        <a
          href={screenshotUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning hover:bg-warning/25 transition-colors',
            className
          )}
        >
          <AlertCircle className="h-3 w-3" />
          Screenshot uploaded - View
          <ExternalLink className="h-3 w-3 opacity-70" />
        </a>
      );
    }

    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning',
          className
        )}
      >
        <AlertCircle className="h-3 w-3" />
        Screenshot uploaded — pending verification
      </span>
    );
  }

  if (
    status === PAYMENT_STATUS.LINK_SENT ||
    status === PAYMENT_STATUS.LINK_SENT_LEGACY
  ) {
    return (
      <p className={cn('text-[11px] font-medium text-info', className)}>
        Link Sent
      </p>
    );
  }

  return null;
}
