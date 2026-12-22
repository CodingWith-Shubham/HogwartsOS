'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Trash2, ExternalLink, Loader2, MoreHorizontal, Inbox } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { StageTrack } from '@/components/shared/Stages';
import { PaymentHistory, paymentTotals } from '@/components/shared/PaymentHistory';
import { isEditingOnlySale, repeatSaleStage, SALE_TYPES, type SaleType } from '@/lib/stages';
import { authFetch } from '@/lib/auth-fetch';
import { useAuth } from '@/lib/auth-context';
import { toast } from 'sonner';
import { formatINR } from '@/lib/formatter';
import type { Shoot } from '@/lib/sheets/types';
import { SendProposalDialog } from '@/components/pipeline/SendProposalDialog';
import { SendPaymentLinkDialog } from '@/components/pipeline/SendPaymentLinkDialog';
import { ScheduleShootDialog } from '@/components/pipeline/ScheduleShootDialog';
import { UploadScreenshotDialog } from '@/components/sales/UploadScreenshotDialog';
import {
  SERVICE_NOTE_OPTIONS,
  type ProposalFormValues,
} from '@/components/pipeline/stageDialogShared';
import { postWebhook } from '@/lib/editing';

export interface UpsellCrossSellEntry {
  _id: string;
  clientLeadId: string;
  clientName: string;
  contactNumber: string;
  /** Backend field containing the client phone number. */
  clientPhone?: string;
  clientEmail?: string;
  type: 'upsell' | 'crosssell' | 'newsale';
  services: string[];
  editingOnly: boolean;
  cost: number;
  assignedTo: string;
  notes?: string;
  status: string;
  editorAssigned?: string;
  proposalLink?: string;
  paymentLink?: string;
  shootLink?: string;
  /** Mirrors the lead pipeline's proposal acceptance tracking. */
  proposalAccepted?: boolean;
  proposalRevoked?: boolean;
  proposalRevokeReason?: string;
  createdAt?: string;
  updatedAt?: string;
  deliverableSets?: any[];
  deliverable_sets?: any[];
}

/** Payment record linked to an upsell/cross-sell entry (latest first). */
export interface UpsellEntryPayment {
  paymentId?: string;
  screenshotUrl?: string;
  paymentStatus?: string;
  verifiedBy?: string;
  amount?: number;
}

const tone = {
  neutral: 'border-transparent bg-muted text-muted-foreground hover:bg-muted',
  info: 'border-transparent bg-info/10 text-info hover:bg-info/10',
  warning: 'border-transparent bg-warning/10 text-warning hover:bg-warning/10',
  success: 'border-transparent bg-success/10 text-success hover:bg-success/10',
  danger: 'border-transparent bg-danger/10 text-danger hover:bg-danger/10',
};

export const UPSELL_STATUS_META: Record<string, { label: string; className: string }> = {
  initiated: { label: 'Not pitched yet', className: tone.neutral },
  proposal_sent: { label: 'Proposal sent', className: tone.warning },
  payment_sent: { label: 'Payment link sent', className: tone.warning },
  payment_done: { label: 'Paid', className: tone.success },
  shoot_scheduled: { label: 'Shoot scheduled', className: tone.info },
  shoot_done: { label: 'Shoot done', className: tone.info },
  editing: { label: 'Editing', className: tone.info },
  delivered: { label: 'Delivered', className: tone.success },
};

export function UpsellTypeBadge({ type }: { type: SaleType }) {
  return <Badge variant="outline">{SALE_TYPES[type].label}</Badge>;
}

export function UpsellStatusBadge({ status }: { status: string }) {
  const meta = UPSELL_STATUS_META[status] || { label: status, className: tone.neutral };
  return <Badge className={meta.className}>{meta.label}</Badge>;
}

type StageModalKind = 'proposal' | 'payment' | 'schedule' | 'driveLink' | 'upload_ss';

interface PipelineAction {
  label: string;
  nextStatus: string;
  /** Modal-and-webhook action used in the regular lead/shoot workflow. */
  modal?: StageModalKind;
  /** Direct payment verification (same /payments/:id/verify call the sales dashboard makes). */
  verify?: boolean;
  /** Nothing to do here; shown as a note instead of a button. */
  disabledReason?: string;
}

/** Payment statuses the n8n workflow sets when a screenshot still needs a human verify. */
const PENDING_VERIFICATION_STATUSES = [
  'screenshot received',
  'screenshot uploaded',
  'pending verification',
  'screenshot uploaded - pending verification',
  'payment link sent',
];

const VERIFIED_PAYMENT_STATUSES = ['payment verified', 'payment completed', 'verified'];

const normalizePaymentStatus = (status?: string) => (status ?? '').trim().toLowerCase();

const isPaymentPendingVerification = (payment?: UpsellEntryPayment | null) =>
  !!payment && PENDING_VERIFICATION_STATUSES.includes(normalizePaymentStatus(payment.paymentStatus));

const isPaymentVerifiedRecord = (payment?: UpsellEntryPayment | null) =>
  !!payment && VERIFIED_PAYMENT_STATUSES.includes(normalizePaymentStatus(payment.paymentStatus));

const isMarketingOnlyUpsell = (entry: UpsellCrossSellEntry) => {
  const hasMarketing = entry.services.some(s => /only[\s-]*marketing/i.test(s)) ||
    (entry.deliverableSets || entry.deliverable_sets || []).some((d: any) => /only[\s-]*marketing/i.test(d.serviceName || d.service || ''));
    
  const hasShootServices = entry.services.some(s => !/only[\s-]*(editing|marketing)/i.test(s)) ||
    (entry.deliverableSets || entry.deliverable_sets || []).some((d: any) => !/only[\s-]*(editing|marketing)/i.test(d.serviceName || d.service || ''));

  return hasMarketing && !hasShootServices;
};


/**
 * Available next actions for an entry, honoring the editing-only bypass and
 * the sales dashboard's gating:
 * - payment link only after the client accepted the proposal
 * - shoot scheduling only after the payment is verified
 */
const getActions = (entry: UpsellCrossSellEntry, payment?: UpsellEntryPayment | null, remaining: number = 0, shoots: Shoot[] = []): PipelineAction[] => {
  const actions: PipelineAction[] = [];

  const isPaymentPending = isPaymentPendingVerification(payment);
  const isPaymentVerified = isPaymentVerifiedRecord(payment);
  const isAwaitingSS = (!!payment && !isPaymentPending && !isPaymentVerified) || (entry.status === 'payment_sent' && !isPaymentPending && !isPaymentVerified);

  if (isPaymentPending) {
    actions.push({ label: 'Verify payment', nextStatus: entry.status === 'payment_sent' ? 'payment_done' : entry.status, verify: true });
  } else if (isAwaitingSS) {
    actions.push({
      label: 'Upload screenshot',
      nextStatus: 'payment_done',
      modal: 'upload_ss'
    });
  }

  switch (entry.status) {
    case 'initiated':
      actions.push({ label: 'Send proposal', nextStatus: 'proposal_sent', modal: 'proposal' });
      break;
    case 'proposal_sent':
      break;
    case 'payment_done':
    case 'shoot_scheduled': {
      if (isMarketingOnlyUpsell(entry)) {
        actions.push({
          label: 'Marketing only',
          nextStatus: 'payment_done',
          disabledReason: 'No shoot required for marketing',
        });
      } else if (isEditingOnlySale(entry)) {
        actions.push({
          label: 'Editing only',
          nextStatus: 'payment_done',
          disabledReason: 'No shoot required for editing',
        });
      } else {
        // Only count shoots that belong specifically to this upsell entry
        const entryId = entry._id;
        const leadShoots = shoots.filter((s) => s.leadId === entry.clientLeadId && String(s.isEditingOnly) !== 'true' && (s.upsellCrossSellId ?? '') === entryId && s.bookingStatus !== 'cancelled' && s.bookingStatus !== 'conflict');
        const scheduledIndices = new Set(leadShoots.map(s => {
          let idx = Number(s.deliverableSetIndex || 0);
          return idx >= 100 ? idx % 100 : idx;
        }));
        const allSets = entry.deliverableSets || entry.deliverable_sets || [];
        const shootSets = allSets.filter((set: any) => {
          const sName = (set.serviceName || '').toLowerCase();
          return !/only[\s-]*editing/i.test(sName) && !/only[\s-]*marketing/i.test(sName);
        });
        const totalInstances = shootSets.length || 1;
        const scheduledCount = scheduledIndices.size;
        
        if (scheduledCount < totalInstances) {
          actions.push({ label: scheduledCount === 0 ? 'Schedule shoot' : `Schedule next (${scheduledCount}/${totalInstances})`, nextStatus: 'shoot_scheduled', modal: 'schedule' });
        }
      }
      break;
    }
    case 'shoot_done':
      actions.push({ label: 'Move to editing', nextStatus: 'editing' });
      break;
    case 'editing':
      actions.push({ label: 'Mark delivered', nextStatus: 'delivered' });
      break;
  }

  const pastInitial = entry.status !== 'initiated' && !(entry.status === 'proposal_sent' && !entry.proposalAccepted);
  if (pastInitial) {
    const hasPaymentAction = actions.some((a) => a.verify || a.modal === 'payment');
    if (!hasPaymentAction) {
      if (remaining > 0) {
        actions.push({ label: 'Send payment link', nextStatus: entry.status === 'proposal_sent' ? 'payment_sent' : entry.status, modal: 'payment' });
      } else {
        actions.push({ label: 'Fully paid', nextStatus: '', disabledReason: 'All payments collected' });
      }
    }
  }

  return actions;
};

interface UpsellCrossSellPipelineProps {
  entries: UpsellCrossSellEntry[];
  /** Sales reps may advance statuses */
  canAdvance?: boolean;
  /** Managers may delete entries */
  canDelete?: boolean;
  /** Payments linked to entries via upsell_crosssell_id, grouped by entry id (latest first). */
  paymentsByEntryId?: Record<string, UpsellEntryPayment[]>;
  onRefresh?: () => void;
  emptyMessage?: string;
}

export function UpsellCrossSellPipeline({
  entries,
  canAdvance = false,
  canDelete = false,
  paymentsByEntryId,
  onRefresh,
  emptyMessage = 'No repeat sales yet.',
}: UpsellCrossSellPipelineProps) {
  const { user } = useAuth();
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const openEntry = entries.find((e) => e._id === openId) ?? null;
  const [stageModal, setStageModal] = useState<{ entry: UpsellCrossSellEntry; kind: Exclude<StageModalKind, 'driveLink'>; deliverableSetIndex?: number } | null>(null);
  const [shoots, setShoots] = useState<Shoot[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<UpsellCrossSellEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetchShoots();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only fetch on purpose: fetchShoots reads the current `shoots` state, so depending on it would retrigger this effect after every successful fetch.
  }, []);

  const patchStatus = async (id: string, body: Record<string, unknown>) => {
    const res = await authFetch(`/api/upsell-crosssell/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || 'Failed to update status');
  };

  const handleAcceptProposal = async (entry: UpsellCrossSellEntry) => {
    try {
      const url = `https://n8n.hogwartsstudios.com/webhook/proposal-accept?lead_id=${entry.clientLeadId}&client_email=${entry.clientEmail || ''}&upsell_crosssell_id=${entry._id}`;
      
      await fetch(url, { mode: 'no-cors' });
      toast.success('Proposal marked as accepted');
      
      await patchStatus(entry._id, { proposalAccepted: true });
      onRefresh?.();
    } catch (error) {
      toast.error('Failed to accept proposal', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  };

  const handleRejectProposal = async (entry: UpsellCrossSellEntry) => {
    try {
      await postWebhook('/proposal-revoke', {
        lead_id: entry.clientLeadId,
        client_email: entry.clientEmail || '',
        client_name: entry.clientName,
        feedback: 'Rejected by Sales Rep on behalf of client',
        upsell_crosssell_id: entry._id,
      });
      toast.success('Proposal marked as declined');
      
      await patchStatus(entry._id, { proposalRevoked: true, proposalAccepted: false, status: 'initiated' });
      onRefresh?.();
    } catch (error) {
      toast.error('Failed to revoke proposal', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  };

  const advanceEntry = async (
    entry: UpsellCrossSellEntry,
    nextStatus: string,
    updates: Record<string, unknown> = {}
  ) => {
    setAdvancingId(entry._id);
    try {
      await patchStatus(entry._id, { status: nextStatus, ...updates });
      toast.success(`Moved to ${UPSELL_STATUS_META[nextStatus]?.label || nextStatus}`);
      onRefresh?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setAdvancingId(null);
    }
  };

  const fetchShoots = async (): Promise<Shoot[]> => {
    try {
      const response = await authFetch('/api/shoots', { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Failed to load shoots');
      const nextShoots = (payload.shoots ?? []) as Shoot[];
      setShoots(nextShoots);
      return nextShoots;
    } catch {
      return shoots;
    }
  };

  const findShootForEntry = (entry: UpsellCrossSellEntry, availableShoots: Shoot[]) => {
    // Only consider shoots belonging to this specific upsell entry
    const matchingShoots = availableShoots
      .filter((shoot) => shoot.leadId === entry.clientLeadId && (shoot.upsellCrossSellId ?? '') === entry._id)
      .sort((a, b) => String(b.createdAt || b.shootDate).localeCompare(String(a.createdAt || a.shootDate)));
    return (
      matchingShoots.find((shoot) => String(shoot.driveLinkUploaded).trim().toLowerCase() !== 'true') ??
      matchingShoots[0]
    );
  };

  /** Latest payment record linked to an entry (n8n tags it with upsell_crosssell_id). */
  const latestPaymentFor = (entry: UpsellCrossSellEntry): UpsellEntryPayment | null =>
    (paymentsByEntryId?.[entry._id] ?? [])[0] ?? null;

  /**
   * Same verification call the sales dashboard makes — the backend advances
   * this entry to payment_done once the payment verifies.
   */
  const handleVerifyPayment = async (entry: UpsellCrossSellEntry) => {
    if (!user) return;
    const payment = latestPaymentFor(entry);
    const paymentId = String(payment?.paymentId ?? '').trim();
    if (!paymentId) {
      toast.error('No payment record is linked to this entry yet');
      return;
    }

    setVerifyingId(entry._id);
    try {
      const res = await authFetch(`/api/payments/${paymentId}/verify`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentStatus: 'Payment Verified',
          verifiedBy: user.name,
          verifiedAt: new Date().toISOString(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Failed to verify payment');
      toast.success('Payment verified');
      onRefresh?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to verify payment');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleAction = async (entry: UpsellCrossSellEntry, action: PipelineAction) => {
    if (action.verify) {
      await handleVerifyPayment(entry);
      return;
    }
    if (action.disabledReason) return;
    if (!action.modal) {
      await advanceEntry(entry, action.nextStatus);
      return;
    }
    if (action.modal === 'proposal' || action.modal === 'payment' || action.modal === 'upload_ss') {
      setStageModal({ entry, kind: action.modal });
      return;
    }

    setAdvancingId(entry._id);
    const latestShoots = await fetchShoots();
    setAdvancingId(null);

    if (action.modal === 'schedule') {
      // Filter shoots to only those belonging to this upsell entry
      const entryId = entry._id;
      const leadShoots = latestShoots.filter((s) => s.leadId === entry.clientLeadId && String(s.isEditingOnly) !== 'true' && (s.upsellCrossSellId ?? '') === entryId && s.bookingStatus !== 'cancelled' && s.bookingStatus !== 'conflict');
      const scheduledIndices = new Set(leadShoots.map(s => {
        let idx = Number(s.deliverableSetIndex || 0);
        return idx >= 100 ? idx % 100 : idx;
      }));
      const totalInstances = (entry.deliverableSets || entry.deliverable_sets || []).length || 1;
      let nextIndex = 0;
      while (nextIndex < totalInstances && scheduledIndices.has(nextIndex)) {
        nextIndex++;
      }
      setStageModal({ entry, kind: 'schedule', deliverableSetIndex: nextIndex });
      return;
    }
  };

  const stageLeadFor = (entry: UpsellCrossSellEntry) => ({
    leadId: entry.clientLeadId,
    name: entry.clientName,
    phoneNumber: entry.clientPhone ?? entry.contactNumber ?? '',
    clientEmail: entry.clientEmail ?? '',
    servicePitched: entry.services.join(', '),
    cost: entry.cost ? String(entry.cost) : '',
    assignedTo: entry.assignedTo,
    deliverableSets: entry.deliverableSets || entry.deliverable_sets || [],
    // Pass the upsell entry ID so ScheduleShootDialog can scope shoot checks
    // to only shoots belonging to this upsell entry (not the original client's shoots)
    upsellCrossSellId: entry._id,
  });

  const proposalDefaultsFor = (entry: UpsellCrossSellEntry): Partial<ProposalFormValues> => {
    const validServiceNotes = new Set<string>(SERVICE_NOTE_OPTIONS);
    return {
      serviceNotes: entry.services.filter((service) => validServiceNotes.has(service)),
      salesNotes: entry.notes ?? '',
    };
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await authFetch(`/api/upsell-crosssell/${deleteTarget._id}`, { method: 'DELETE' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Failed to delete entry');
      toast.success(`Deleted ${deleteTarget.clientName}'s entry`);
      setDeleteTarget(null);
      onRefresh?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete entry');
    } finally {
      setDeleting(false);
    }
  };


  // Finished sales sink to the bottom.
  const ordered = [...entries].sort((a, b) => Number(a.status === 'delivered') - Number(b.status === 'delivered'));

  /** What happened last, in words, when the status alone doesn't say it. */
  const noteFor = (entry: UpsellCrossSellEntry) => {
    if (entry.proposalRevoked) return `Declined: ${entry.proposalRevokeReason || 'no reason given'}`;
    if (entry.status === 'proposal_sent') return entry.proposalAccepted ? 'Client accepted' : 'Waiting for the client';
    if (entry.status === 'payment_sent' && isPaymentPendingVerification(latestPaymentFor(entry)) && latestPaymentFor(entry)?.screenshotUrl)
      return 'Screenshot received';
    if (entry.status === 'payment_done' && isEditingOnlySale(entry)) return 'No shoot, waiting for an editor';
    return entry.editorAssigned ? `Editor: ${entry.editorAssigned}` : '';
  };

  const actionsFor = (entry: UpsellCrossSellEntry) => {
    const { remaining } = paymentTotals(paymentsByEntryId?.[entry._id] ?? [], entry.cost);
    const available = canAdvance ? getActions(entry, latestPaymentFor(entry), remaining, shoots) : [];
    const doable = available.filter((a) => !a.disabledReason);
    const waiting = canAdvance && entry.status === 'proposal_sent' && !entry.proposalAccepted;
    return { remaining, primary: doable[0], rest: doable.slice(1), waiting };
  };

  const renderActions = (entry: UpsellCrossSellEntry) => {
    const { primary, rest, waiting } = actionsFor(entry);
    const busy = advancingId === entry._id || verifyingId === entry._id;
    const screenshot = String(latestPaymentFor(entry)?.screenshotUrl ?? '').trim();
    const links = [
      { label: 'Open proposal', href: entry.proposalLink },
      { label: 'Open payment link', href: entry.paymentLink },
      { label: 'Open shoot files', href: entry.shootLink },
      { label: 'View payment screenshot', href: screenshot },
    ].filter((l) => l.href);
    const hasMenu = rest.length > 0 || waiting || links.length > 0 || canDelete;
    return (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {primary ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleAction(entry, primary)}>
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {primary.label}
          </Button>
        ) : waiting ? (
          <Button size="sm" variant="outline" onClick={() => void handleAcceptProposal(entry)}>
            Mark accepted
          </Button>
        ) : null}
        {hasMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`More for ${entry.clientName}`}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {rest.map((action) => (
                <DropdownMenuItem key={action.label} disabled={busy} onSelect={() => void handleAction(entry, action)}>
                  {action.label}
                </DropdownMenuItem>
              ))}
              {waiting && (
                <>
                  <DropdownMenuItem onSelect={() => setStageModal({ entry, kind: 'proposal' })}>Resend proposal</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleRejectProposal(entry)}>Mark declined</DropdownMenuItem>
                </>
              )}
              {links.map((link) => (
                <DropdownMenuItem key={link.label} asChild>
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                    <ExternalLink className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
                  </a>
                </DropdownMenuItem>
              ))}
              {canDelete && (
                <>
                  {(rest.length > 0 || waiting || links.length > 0) && <DropdownMenuSeparator />}
                  <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => setDeleteTarget(entry)}>
                    Delete sale
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    );
  };

  return (
    <>
      {entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border bg-card px-4 py-12 text-center text-muted-foreground">
          <Inbox className="h-5 w-5" />
          <p>{emptyMessage}</p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {ordered.map((entry) => {
            const { remaining } = actionsFor(entry);
            const note = noteFor(entry);
            return (
              <li
                key={entry._id}
                onClick={() => setOpenId(entry._id)}
                className="grid cursor-pointer items-center gap-x-6 gap-y-3 px-4 py-3 transition-colors hover:bg-accent/60 md:grid-cols-[minmax(0,2fr)_7rem_minmax(0,1.3fr)_7rem_minmax(11rem,auto)]"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setOpenId(entry._id)}
                    className="block max-w-full truncate rounded-sm text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {entry.clientName}
                  </button>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {SALE_TYPES[entry.type].label}: {entry.services.join(', ')}
                  </p>
                </div>
                <StageTrack stage={repeatSaleStage(entry)} />
                <div className="min-w-0">
                  <UpsellStatusBadge status={entry.status} />
                  {note && <p className="mt-1 truncate text-[13px] text-muted-foreground">{note}</p>}
                </div>
                <div className="md:text-right">
                  <p className="font-medium tabular-nums">{formatINR(entry.cost)}</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {remaining > 0 ? `${formatINR(remaining)} due` : 'Fully paid'}
                  </p>
                </div>
                {renderActions(entry)}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={!!openEntry} onOpenChange={(open) => !open && setOpenId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {openEntry && (
            <>
              <SheetHeader>
                <SheetTitle>{openEntry.clientName}</SheetTitle>
                <SheetDescription>
                  {SALE_TYPES[openEntry.type].label}: {openEntry.services.join(', ')}
                </SheetDescription>
              </SheetHeader>
              <StageTrack stage={repeatSaleStage(openEntry)} labels className="mt-6" />
              <div className="mt-6 flex items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3">
                <div className="min-w-0">
                  <UpsellStatusBadge status={openEntry.status} />
                  {noteFor(openEntry) && <p className="mt-1 text-[13px] text-muted-foreground">{noteFor(openEntry)}</p>}
                </div>
                {renderActions(openEntry)}
              </div>
              <dl className="mt-6 grid grid-cols-[7rem_1fr] gap-y-2">
                <dt className="text-muted-foreground">Price</dt>
                <dd className="tabular-nums">{formatINR(openEntry.cost)}</dd>
                <dt className="text-muted-foreground">Sales rep</dt>
                <dd>{openEntry.assignedTo || 'Not set'}</dd>
                <dt className="text-muted-foreground">Phone</dt>
                <dd>{openEntry.clientPhone || openEntry.contactNumber || 'Not set'}</dd>
                <dt className="text-muted-foreground">Email</dt>
                <dd className="break-all">{openEntry.clientEmail || 'Not set'}</dd>
                {openEntry.notes && (
                  <>
                    <dt className="text-muted-foreground">Notes</dt>
                    <dd className="whitespace-pre-wrap">{openEntry.notes}</dd>
                  </>
                )}
              </dl>
              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Payments</h3>
              <PaymentHistory payments={paymentsByEntryId?.[openEntry._id] ?? []} cost={openEntry.cost} />
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Reuse the same stage modals and n8n webhook flows as the regular pipelines. */}
      <SendProposalDialog
        open={stageModal?.kind === 'proposal'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        lead={stageModal?.kind === 'proposal' ? stageLeadFor(stageModal.entry) : null}
        defaults={stageModal?.kind === 'proposal' ? proposalDefaultsFor(stageModal.entry) : {}}
        extraPayload={stageModal ? { upsell_crosssell_id: stageModal.entry._id } : undefined}
        onSuccess={() => {
          if (stageModal?.kind === 'proposal') {
            return advanceEntry(stageModal.entry, 'proposal_sent');
          }
        }}
      />

      <SendPaymentLinkDialog
        open={stageModal?.kind === 'payment'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        lead={stageModal?.kind === 'payment' ? stageLeadFor(stageModal.entry) : null}
        summary={
          stageModal?.kind === 'payment'
            ? (() => {
                const { collected, remaining } = paymentTotals(paymentsByEntryId?.[stageModal.entry._id] ?? [], stageModal.entry.cost);
                return { totalCollected: collected, remaining };
              })()
            : null
        }
        extraPayload={stageModal ? { upsell_crosssell_id: stageModal.entry._id } : undefined}
        onSuccess={() => {
          if (stageModal?.kind === 'payment') {
            if (stageModal.entry.status === 'proposal_sent') {
              return advanceEntry(stageModal.entry, 'payment_sent');
            } else if (onRefresh) {
              onRefresh();
            }
          }
        }}
      />

      <ScheduleShootDialog
        open={stageModal?.kind === 'schedule'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        lead={stageModal?.kind === 'schedule' ? stageLeadFor(stageModal.entry) : null}
        prefill={{ shootCount: 1, deliverableSetIndex: stageModal?.deliverableSetIndex, camera: '1' }}
        existingShoots={shoots}
        extraPayload={stageModal ? { upsell_crosssell_id: stageModal.entry._id } : undefined}
        onSuccess={() => {
          if (stageModal?.kind === 'schedule') {
            void fetchShoots();
            return advanceEntry(stageModal.entry, 'shoot_scheduled');
          }
        }}
      />

      <UploadScreenshotDialog 
        open={stageModal?.kind === 'upload_ss'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        payment={stageModal?.kind === 'upload_ss' ? latestPaymentFor(stageModal.entry) as any : null}
        onSuccess={() => {
          if (onRefresh) {
            onRefresh();
          }
        }}
      />

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this sale?</DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? `The ${SALE_TYPES[deleteTarget.type].label.toLowerCase()} for ${deleteTarget.clientName} will be removed. The client and their other projects stay.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

