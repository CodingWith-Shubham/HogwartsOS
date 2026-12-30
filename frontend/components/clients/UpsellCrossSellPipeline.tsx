'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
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
import { PaymentHistory, toPaymentProof } from '@/components/shared/PaymentHistory';
import { PaymentProofDialog, type PaymentProof } from '@/components/shared/PaymentProofDialog';
import { isPaymentAwaitingProof, isPaymentToVerify, saleBalance, extrasDueFor } from '@/lib/payments';
import { isAccepted } from '@/lib/repeat-sales';
import { isEditingOnlySale, isMarketingOnlySale, repeatSaleStage, SALE_TYPES, type SaleType } from '@/lib/stages';
import { authFetch } from '@/lib/auth-fetch';
import { useAuth } from '@/lib/auth-context';
import { toast } from 'sonner';
import { formatDate, formatINR } from '@/lib/formatter';
import type { Shoot } from '@/lib/sheets/types';
import { SendProposalDialog } from '@/components/pipeline/SendProposalDialog';
import { SendPaymentLinkDialog } from '@/components/pipeline/SendPaymentLinkDialog';
import { ScheduleShootDialog } from '@/components/pipeline/ScheduleShootDialog';
import { UploadScreenshotDialog } from '@/components/sales/UploadScreenshotDialog';
import {
  SERVICE_NOTE_OPTIONS,
  serviceLabel,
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
  /** Where the work itself is, worked out by the backend. */
  progress?: string;
  cost: number;
  assignedTo: string;
  notes?: string;
  /** The earlier project or episode this sale adds to. */
  linkedType?: '' | 'original' | 'sale' | 'shoot';
  linkedId?: string;
  linkedLabel?: string;
  episodeName?: string;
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

/** The type, then its services once the proposal names them. */
const saleTitle = (entry: Pick<UpsellCrossSellEntry, 'type' | 'services'>) =>
  [SALE_TYPES[entry.type].label, serviceLabel(entry.services.join(', '))].filter(Boolean).join(': ');

/** The episode in words, or '' when none was given. */
export const saleEpisode = (entry: Pick<UpsellCrossSellEntry, 'episodeName' | 'linkedLabel'>) =>
  [entry.episodeName, entry.linkedLabel].filter(Boolean).join(', ');

type StageModalKind = 'proposal' | 'payment' | 'schedule' | 'hold' | 'driveLink' | 'upload_ss';

interface PipelineAction {
  label: string;
  nextStatus: string;
  /** Modal-and-webhook action used in the regular lead/shoot workflow. */
  modal?: StageModalKind;
  /** Opens the client's payment screenshot, which is the only place to verify from. */
  proof?: boolean;
  /** Nothing to do here; shown as a note instead of a button. */
  disabledReason?: string;
}

/**
 * Available next actions for an entry, honoring the editing-only bypass and
 * the sales dashboard's gating:
 * - payment link only after the client accepted the proposal
 * - shoot scheduling only after the payment is verified
 */
const getActions = (entry: UpsellCrossSellEntry, payments: UpsellEntryPayment[], remaining: number, shoots: Shoot[] = []): PipelineAction[] => {
  const actions: PipelineAction[] = [];

  const toVerify = payments.some(isPaymentToVerify);
  const awaitingProof = payments.some(isPaymentAwaitingProof);

  if (toVerify) {
    actions.push({ label: 'View screenshot', nextStatus: entry.status, proof: true });
  } else if (awaitingProof) {
    actions.push({ label: 'Upload screenshot', nextStatus: 'payment_done', modal: 'upload_ss' });
  }

  switch (entry.status) {
    case 'initiated':
      actions.push({ label: 'Send proposal', nextStatus: 'proposal_sent', modal: 'proposal' });
      break;
    case 'proposal_sent':
      break;
    case 'payment_done':
    case 'shoot_scheduled': {
      if (isMarketingOnlySale(entry)) {
        actions.push({
          label: 'Marketing only',
          nextStatus: 'payment_done',
          disabledReason: 'No shoot required for marketing',
        });
      } else if (isEditingOnlySale(entry) && !shoots.some((s) => s.upsellCrossSellId === entry._id)) {
        // Sales paid before this rule existed never reached the manager's editor queue.
        actions.push({ label: 'Move to editing', nextStatus: 'editing' });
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
    if (!toVerify && !awaitingProof) {
      if (remaining > 0) {
        actions.push({ label: 'Send payment link', nextStatus: entry.status === 'proposal_sent' ? 'payment_sent' : entry.status, modal: 'payment' });
      } else {
        actions.push({ label: 'Fully paid', nextStatus: '', disabledReason: 'All payments collected' });
      }
    }
  }

  const needsShoot = !isEditingOnlySale(entry) && !isMarketingOnlySale(entry);
  const holding = shoots.some(
    (s) => s.upsellCrossSellId === entry._id && !['cancelled', 'conflict'].includes(s.bookingStatus ?? '')
  );
  if (needsShoot && !holding && ['initiated', 'proposal_sent', 'payment_sent'].includes(entry.status)) {
    actions.push({ label: 'Hold slot', nextStatus: entry.status, modal: 'hold' });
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
  /** Priced add-ons and extra revisions nobody has paid yet. */
  openExtras?: any[];
  onRefresh?: () => void;
  emptyMessage?: string;
  /** Every sale, including ones hidden by filters, so a linked sale can still open. */
  allEntries?: UpsellCrossSellEntry[];
  openId: string | null;
  onOpenChange: (id: string | null) => void;
}

export function UpsellCrossSellPipeline({
  entries,
  canAdvance = false,
  canDelete = false,
  paymentsByEntryId,
  openExtras = [],
  onRefresh,
  emptyMessage = 'No repeat sales yet.',
  allEntries = entries,
  openId,
  onOpenChange: setOpenId,
}: UpsellCrossSellPipelineProps) {
  const { user } = useAuth();
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const [proof, setProof] = useState<PaymentProof | null>(null);
  const openEntry = allEntries.find((e) => e._id === openId) ?? null;
  const [stageModal, setStageModal] = useState<{ entry: UpsellCrossSellEntry; kind: Exclude<StageModalKind, 'driveLink'>; deliverableSetIndex?: number } | null>(null);
  const [shoots, setShoots] = useState<Shoot[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<UpsellCrossSellEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetchShoots();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only fetch on purpose: fetchShoots reads the current `shoots` state, so depending on it would retrigger this effect after every successful fetch.
  }, []);

  /** Changes details without moving the sale to another stage. */
  const patchEntry = async (id: string, body: Record<string, unknown>) => {
    const res = await authFetch(`/api/upsell-crosssell/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || 'Failed to save the sale');
  };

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
      
      await patchEntry(entry._id, { proposalAccepted: true, proposalRevoked: false });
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
      
      await patchEntry(entry._id, { proposalRevoked: true, proposalAccepted: false });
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

  const paymentsFor = (entry: UpsellCrossSellEntry) => paymentsByEntryId?.[entry._id] ?? [];
  const balanceFor = (entry: UpsellCrossSellEntry) =>
    saleBalance({ payments: paymentsFor(entry), cost: entry.cost, saleId: entry._id });
  const shootsFor = (entry: UpsellCrossSellEntry) =>
    shoots.filter(
      (s) => s.upsellCrossSellId === entry._id && s.shootDate && !['cancelled', 'conflict'].includes(s.bookingStatus ?? '')
    );

  /** Only called from the screenshot viewer. The backend then moves the sale to Paid. */
  const verifyPayment = async (payment: UpsellEntryPayment) => {
    try {
      const res = await authFetch(`/api/payments/${payment.paymentId}/verify`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentStatus: 'Payment Verified',
          verifiedBy: user?.name,
          verifiedAt: new Date().toISOString(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Please try again');
      toast.success('Payment verified');
      onRefresh?.();
      void fetchShoots();
    } catch (err) {
      toast.error('The payment could not be verified', { description: err instanceof Error ? err.message : undefined });
      throw err;
    }
  };

  const handleAction = async (entry: UpsellCrossSellEntry, action: PipelineAction) => {
    if (action.proof) {
      setProof(toPaymentProof(paymentsFor(entry).find(isPaymentToVerify), canAdvance ? verifyPayment : undefined));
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

    if (action.modal === 'hold') {
      setStageModal({ entry, kind: 'hold', deliverableSetIndex: 0 });
      return;
    }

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

  const changeType = async (entry: UpsellCrossSellEntry, type: SaleType) => {
    try {
      await patchEntry(entry._id, { type });
      toast.success(`Moved to ${SALE_TYPES[type].plural}`);
      onRefresh?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The type could not be changed');
    }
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
    if (entry.status === 'payment_sent' && paymentsFor(entry).some(isPaymentToVerify))
      return 'Screenshot received';
    if (entry.status === 'payment_done' && isEditingOnlySale(entry)) return 'No shoot, waiting for an editor';
    if (entry.progress === 'deliver') return 'Filmed, ready to send to the client';
    return entry.editorAssigned ? `Editor: ${entry.editorAssigned}` : '';
  };

  const actionsFor = (entry: UpsellCrossSellEntry) => {
    const { remaining } = balanceFor(entry);
    const available = canAdvance ? getActions(entry, paymentsFor(entry), remaining, shoots) : [];
    const doable = available.filter((a) => !a.disabledReason);
    const waiting = canAdvance && entry.status === 'proposal_sent' && !entry.proposalAccepted;
    return { remaining, primary: waiting ? undefined : doable[0], rest: waiting ? doable : doable.slice(1), waiting };
  };

  const renderActions = (entry: UpsellCrossSellEntry) => {
    const { primary, rest, waiting } = actionsFor(entry);
    const busy = advancingId === entry._id;
    const links = [
      { label: 'Open proposal', href: entry.proposalLink },
      { label: 'Open payment link', href: entry.paymentLink },
      { label: 'Open shoot files', href: entry.shootLink },
    ].filter((l) => l.href);
    const hasMenu = rest.length > 0 || waiting || links.length > 0 || canAdvance || canDelete;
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
              {canAdvance && (
                <>
                  {(rest.length > 0 || waiting || links.length > 0) && <DropdownMenuSeparator />}
                  {(Object.keys(SALE_TYPES) as SaleType[])
                    .filter((t) => t !== entry.type)
                    .map((t) => (
                      <DropdownMenuItem key={t} onSelect={() => void changeType(entry, t)}>
                        Move to {SALE_TYPES[t].plural}
                      </DropdownMenuItem>
                    ))}
                </>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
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
            const extrasDue = extrasDueFor(openExtras, entry._id);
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
                    {saleTitle(entry)}
                    {saleEpisode(entry) && `, for ${saleEpisode(entry)}`}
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
                    {!isAccepted(entry) ? 'Not accepted yet' : remaining + extrasDue > 0 ? `${formatINR(remaining + extrasDue)} due` : entry.cost > 0 ? 'Fully paid' : 'Not priced'}
                    {extrasDue > 0 && <span className="block">{formatINR(extrasDue)} of it for extras</span>}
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
                  {saleTitle(openEntry)}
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
                {openEntry.episodeName && (
                  <>
                    <dt className="text-muted-foreground">Episode</dt>
                    <dd>{openEntry.episodeName}</dd>
                  </>
                )}
                {openEntry.linkedLabel && (
                  <>
                    <dt className="text-muted-foreground">Belongs to</dt>
                    <dd>
                      {openEntry.linkedType === 'sale' && allEntries.some((e) => e._id === openEntry.linkedId) ? (
                        <button
                          type="button"
                          className="text-left underline underline-offset-4"
                          onClick={() => setOpenId(openEntry.linkedId ?? null)}
                        >
                          {openEntry.linkedLabel}
                        </button>
                      ) : (
                        openEntry.linkedLabel
                      )}
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">Client record</dt>
                <dd>
                  <Link
                    href={`/clients?open=${encodeURIComponent(openEntry.clientLeadId)}`}
                    className="underline underline-offset-4"
                  >
                    Everything for {openEntry.clientName}
                  </Link>
                </dd>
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
              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Shoots</h3>
              {shootsFor(openEntry).length === 0 ? (
                <p className="text-muted-foreground">No shoot booked.</p>
              ) : (
                <ul className="divide-y border-y">
                  {shootsFor(openEntry).map((shoot) => (
                    <li key={shoot.shootId} className="flex items-center justify-between gap-3 py-3">
                      <span>
                        <span className="block font-medium">{formatDate(shoot.shootDate)}</span>
                        <span className="block text-[13px] text-muted-foreground">
                          {[shoot.shootStartTime, shoot.shootMemberName || 'no crew assigned'].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      {shoot.bookingStatus === 'tentative' && <Badge variant="outline">Tentative hold</Badge>}
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Payments</h3>
              <PaymentHistory
                payments={paymentsFor(openEntry)}
                balance={balanceFor(openEntry)}
                onVerify={canAdvance ? verifyPayment : undefined}
              />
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
                const { collected, remaining } = balanceFor(stageModal.entry);
                return { totalCollected: collected, remaining };
              })()
            : null
        }
        extraPayload={stageModal ? { upsell_crosssell_id: stageModal.entry._id } : undefined}
        onSuccess={(mode) => {
          if (stageModal?.kind === 'payment') {
            // Recording cash already moves the sale to Paid.
            if (mode === 'Online' && stageModal.entry.status === 'proposal_sent') {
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

      <ScheduleShootDialog
        open={stageModal?.kind === 'hold'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        lead={stageModal?.kind === 'hold' ? stageLeadFor(stageModal.entry) : null}
        existingShoots={shoots}
        extraPayload={stageModal ? { upsell_crosssell_id: stageModal.entry._id } : undefined}
        mode="tentative"
        onSuccess={() => {
          void fetchShoots();
          onRefresh?.();
        }}
      />

      <PaymentProofDialog proof={proof} onClose={() => setProof(null)} />

      <UploadScreenshotDialog
        open={stageModal?.kind === 'upload_ss'}
        onOpenChange={(open) => {
          if (!open) setStageModal(null);
        }}
        payment={stageModal?.kind === 'upload_ss' ? (paymentsFor(stageModal.entry).find(isPaymentAwaitingProof) as any) : null}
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
                ? `${saleTitle(deleteTarget)} for ${deleteTarget.clientName} will be removed. The client and their other projects stay.`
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

