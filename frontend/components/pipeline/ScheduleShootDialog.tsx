'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Camera, CalendarPlus, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { postWebhook } from '@/lib/editing';
import { quotedScope, scopeAdditions } from './shootScope';
import type { Shoot } from '@/lib/sheets/types';
import {
  SCHEDULE_SHOOT_WEBHOOK_URL,
  FALLBACK_SHOOT_MEMBERS,
  TimeOfDaySelect,
  agreedHours,
  cameraCount,
  hoursText,
  serviceLabel,
  calculateEndTime,
  getAssignedSalespersonName,
  isSpaceOnlyService,
  isSpaceOnlyShoot,
} from './stageDialogShared';

/** Minimal lead shape the schedule modal needs. */
export interface ScheduleDialogLead {
  leadId: string;
  name: string;
  phoneNumber: string;
  clientEmail: string;
  assignedTo: string;
  deliverableSets?: any[];
  servicePitched?: string;
  /** When scheduling a shoot for an upsell/cross-sell entry, its _id is passed here
   *  so the dialog filters only shoots tagged to that entry (not the original client's shoots). */
  upsellCrossSellId?: string;
}

/** Pre-fill applied to every shoot form when the dialog opens. */
export interface ScheduleDialogPrefill {
  camera?: string;
  recordTime?: string;
  studioTime?: string;
  shootCount?: number;
  deliverableSetIndex?: number;
}

export interface ScheduleShootDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: ScheduleDialogLead | null;
  prefill?: ScheduleDialogPrefill;
  /** Existing shoots, used for room (set) conflict detection (same check as the Sales dashboard). */
  existingShoots: Shoot[];
  /** Extra fields appended to each shoot webhook payload (e.g. `{ upsell_crosssell_id }`). */
  extraPayload?: Record<string, string>;
  mode?: 'confirmed' | 'tentative';
  /**
   * Reschedule mode: when set, the dialog opens directly on the scheduling form
   * with every field prefilled from this shoot EXCEPT date / start / end time.
   * On submit the old shoot is released (soft-cancelled via the reschedule API)
   * and the unchanged n8n schedule-shoot webhook is fired again with the new
   * date/time so the existing workflow creates the updated shoot + invite.
   * ("Only space" bookings skip n8n and are saved directly to the backend.)
   */
  rescheduleShoot?: Shoot | null;
  /**
   * With `rescheduleShoot`: turn a tentative hold into a confirmed booking. Keeps its
   * date, time and set, and takes duration and options from the proposal.
   */
  confirmHold?: boolean;
  /**
   * With `rescheduleShoot`: edit the booking with every field filled in, date and time
   * included. A new invite goes out only when the slot, set or crew changes.
   */
  editBooking?: boolean;
  /** Called after all shoots were scheduled — e.g. advance pipeline status. */
  onSuccess?: () => void | Promise<void>;
}

const DEFAULT_SCHEDULE_FORM = {
  shootDate: '',
  shootStartTime: '',
  shootEndTime: '',
  totalHours: '',
  camera: '1',
  teleprompter: 'No',
  bts: 'No',
  setName: '',
  shootMemberName: FALLBACK_SHOOT_MEMBERS[0].name,
  shootMemberEmail: FALLBACK_SHOOT_MEMBERS[0].email,
  deliverableSetIndex: 0,
};

export function ScheduleShootDialog({
  open,
  onOpenChange,
  lead,
  prefill,
  existingShoots,
  extraPayload,
  mode = 'confirmed',
  rescheduleShoot = null,
  confirmHold = false,
  editBooking = false,
  onSuccess,
}: ScheduleShootDialogProps) {
  const { users, user } = useAuth();
  const hideContactInfo = user?.role === 'shoot' || user?.role === 'editor';

  const shootMembers = useMemo(() => {
    const list = users.filter((u) => u.role === 'shoot' && u.isActive !== false);
    return list.length > 0 ? list.map(u => ({ name: u.name, email: u.email })) : FALLBACK_SHOOT_MEMBERS;
  }, [users]);

  // In reschedule mode, guarantee the shoot's currently-assigned member appears
  // in the dropdown even if they are no longer in the active shoot-user list.
  const memberOptions = useMemo(() => {
    if (
      rescheduleShoot?.shootMemberName &&
      !shootMembers.some((m) => m.name === rescheduleShoot.shootMemberName)
    ) {
      return [
        ...shootMembers,
        { name: rescheduleShoot.shootMemberName, email: rescheduleShoot.shootMemberEmail || '' },
      ];
    }
    return shootMembers;
  }, [shootMembers, rescheduleShoot]);

  // A slot can be held before any proposal exists. The pitched service stands in for the set.
  const quotedSets: any[] = lead?.deliverableSets || (lead as any)?.deliverable_sets || [];
  const hasQuote = quotedSets.length > 0;
  const pitched = lead?.servicePitched;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the lead object owns both inputs
  const leadDeliverableSets = useMemo(() => (hasQuote ? quotedSets : [{ serviceName: pitched || 'Shoot' }]), [lead]);
  const leadId = lead?.leadId;

  const unscheduledSets = useMemo(() => {
    const deliverableSets = leadDeliverableSets;
    if (!deliverableSets) return [];
    
    // Filter to only shoots belonging to this lead AND this upsell entry (if applicable).
    // Without the upsellCrossSellId filter, upsell shoots would share the same leadId
    // as the original client's shoots and would falsely appear as already scheduled.
    const upsellId = lead?.upsellCrossSellId ?? '';
    const leadShoots = existingShoots.filter(s => {
      if (s.leadId !== leadId || String(s.isEditingOnly) === 'true') return false;
      if (s.bookingStatus === 'cancelled' || s.bookingStatus === 'conflict') return false;
      if (upsellId) {
        // Upsell context: only consider shoots that belong to this upsell entry
        return (s.upsellCrossSellId ?? '') === upsellId;
      }
      // Original-lead context: exclude shoots that belong to any upsell entry
      return !s.upsellCrossSellId;
    });
    const scheduledIndices = new Set(leadShoots.map(s => {
      let idx = Number(s.deliverableSetIndex || 0);
      return idx >= 100 ? idx % 100 : idx;
    }));
    
    return deliverableSets
      .map((set: any, idx: number) => ({ ...set, originalIndex: idx }))
      .filter((set: any) => !scheduledIndices.has(set.originalIndex))
      .filter((set: any) => {
        const sName = (set.serviceName || '').toLowerCase();
        return !/only[\s-]*editing/i.test(sName) && !/only[\s-]*marketing/i.test(sName);
      });
  }, [leadDeliverableSets, leadId, lead?.upsellCrossSellId, existingShoots]);

  const [selectedSetIndex, setSelectedSetIndex] = useState<number | null>(null);
  const [scheduleForm, setScheduleForm] = useState(DEFAULT_SCHEDULE_FORM);
  const [schedulingShoot, setSchedulingShoot] = useState(false);
  const [conflictError, setConflictError] = useState('');
  const [scopeDecision, setScopeDecision] = useState<'' | 'included' | 'charged'>('');
  const [extraPrice, setExtraPrice] = useState('');
  const [bankAccount, setBankAccount] = useState('ICICI Bank');
  const [memberPicked, setMemberPicked] = useState(false);
  const [bookingMode, setBookingMode] = useState<'confirmed' | 'tentative'>(mode);

  // ── "Only space" (studio rental) detection ─────────────────────────────────
  // Resolved from the deliverable set being scheduled (or the shoot being
  // rescheduled). Space-only bookings hide the time/camera/hours fields and are
  // saved directly to the backend — the n8n schedule-shoot webhook is NOT
  // called (empty values would crash the workflow).
  const activeServiceName = useMemo(() => {
    if (rescheduleShoot) {
      const stored = (rescheduleShoot.serviceName || '').trim();
      if (stored) return stored;
      // Legacy shoots without a stored serviceName: resolve via the lead's sets.
      const sets = leadDeliverableSets || [];
      let idx = Number(rescheduleShoot.deliverableSetIndex ?? 0);
      if (!Number.isFinite(idx) || idx < 0) idx = 0;
      if (idx >= 100) idx = idx % 100;
      return (sets[idx] as any)?.serviceName || '';
    }
    if (selectedSetIndex === null) return '';
    return (leadDeliverableSets?.[selectedSetIndex] as any)?.serviceName || '';
  }, [rescheduleShoot, selectedSetIndex, leadDeliverableSets]);

  // In reschedule mode also honour the record itself: a stored space-only
  // serviceName, or the empty-time-window signature (space-only bookings are
  // the only shoots with a date but no start/end times).
  const spaceOnly =
    isSpaceOnlyService(activeServiceName) ||
    (rescheduleShoot ? isSpaceOnlyShoot(rescheduleShoot) : false);

  useEffect(() => {
    if (!open) return;
    setConflictError('');
    setScopeDecision('');
    setExtraPrice('');
    setMemberPicked(false);

    if (rescheduleShoot) {
      // ── Reschedule mode ────────────────────────────────────────────────────
      // Skip the services list and prefill EVERYTHING from the existing shoot
      // except the date, start time and end time (those are chosen fresh).
      // Tentative holds stay tentative (direct backend save, no n8n); confirmed
      // shoots go through the unchanged n8n schedule-shoot webhook again —
      // except "Only space" bookings, which always save directly (no n8n).
      setBookingMode(!confirmHold && rescheduleShoot.bookingStatus === 'tentative' ? 'tentative' : 'confirmed');
      const storedIndex = Number(rescheduleShoot.deliverableSetIndex ?? 0);
      const memberName = rescheduleShoot.shootMemberName || shootMembers[0]?.name || FALLBACK_SHOOT_MEMBERS[0].name;
      const memberEmail = rescheduleShoot.shootMemberEmail || shootMembers[0]?.email || FALLBACK_SHOOT_MEMBERS[0].email;
      setScheduleForm({
        ...DEFAULT_SCHEDULE_FORM,
        shootDate: '',
        shootStartTime: '',
        shootEndTime: '',
        totalHours: rescheduleShoot.totalHours || '',
        camera: rescheduleShoot.camera || '1',
        teleprompter: rescheduleShoot.teleprompter || 'No',
        bts: rescheduleShoot.bts || 'No',
        ...(confirmHold
          ? {
              shootDate: rescheduleShoot.shootDate || '',
              shootStartTime: rescheduleShoot.shootStartTime || '',
              ...mergeQuote(rescheduleShoot, storedIndex),
            }
          : {}),
        ...(editBooking ? bookedSlot(rescheduleShoot) : {}),
        setName: rescheduleShoot.setName || '',
        shootMemberName: memberName,
        shootMemberEmail: memberEmail,
        deliverableSetIndex: storedIndex,
      });
      setSelectedSetIndex(storedIndex >= 100 ? storedIndex % 100 : storedIndex);
      return;
    }

    setBookingMode(mode);
    // One thing to schedule means no list to pick from.
    if (unscheduledSets.length === 1) handleSelectSet(unscheduledSets[0].originalIndex);
    else setSelectedSetIndex(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, rescheduleShoot, confirmHold, editBooking]);

  // ── What an edit changes ───────────────────────────────────────────────────
  const booked = editBooking && rescheduleShoot ? rescheduleShoot : null;
  // These are on the calendar invite, so changing one needs a new booking and invite.
  const slotChanged = booked
    ? scheduleForm.shootDate !== (booked.shootDate || '') ||
      (!spaceOnly &&
        (scheduleForm.shootStartTime !== (booked.shootStartTime || '') ||
          scheduleForm.shootEndTime !== (booked.shootEndTime || ''))) ||
      scheduleForm.setName !== (booked.setName || '') ||
      (Boolean(booked.shootMemberName) && scheduleForm.shootMemberName !== booked.shootMemberName) ||
      (Boolean(booked.shootMemberEmail) && scheduleForm.shootMemberEmail !== booked.shootMemberEmail) ||
      (!booked.shootMemberName && memberPicked)
    : false;
  const cameraChanged = booked ? !spaceOnly && scheduleForm.camera !== (booked.camera || '1') : false;
  const nothingChanged = Boolean(booked) && !slotChanged && !cameraChanged;
  // One add-on bill per shoot: a second charge would overwrite the first.
  const alreadyBilled = Boolean(
    rescheduleShoot && ['yes', 'true'].includes(String(rescheduleShoot.addonHasAddons).toLowerCase())
  );

  // ── Scope compared with the proposal ───────────────────────────────────────
  // A plain reschedule compares with the booking itself: its extras were settled before.
  const scopeBase = useMemo(() => {
    if (spaceOnly || selectedSetIndex === null) return null;
    if (rescheduleShoot && !confirmHold) return quotedScope(rescheduleShoot);
    return hasQuote ? quotedScope(leadDeliverableSets[selectedSetIndex]) : null;
  }, [spaceOnly, selectedSetIndex, rescheduleShoot, confirmHold, hasQuote, leadDeliverableSets]);
  const additions = scopeBase ? scopeAdditions(scopeBase, scheduleForm) : null;
  // A hold is not a promise yet, so the price question waits until it is confirmed.
  const askScope = bookingMode === 'confirmed' && Boolean(additions?.labels.length);

  /** After booking: finds the new shoot, so extras are tracked on that same booking. */
  const findBooking = async (): Promise<Shoot | undefined> => {
    // n8n creates confirmed shoots, which can take a moment to appear.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
      const res = await authFetch(`/api/shoots?leadId=${encodeURIComponent(lead?.leadId ?? '')}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      const known = new Set(existingShoots.map((s) => s.shootId));
      const found = ((data.shoots ?? []) as Shoot[]).find(
        (s) =>
          !known.has(s.shootId) &&
          s.shootDate === scheduleForm.shootDate &&
          (spaceOnly || s.shootStartTime === scheduleForm.shootStartTime) &&
          !['cancelled', 'conflict'].includes(s.bookingStatus ?? '')
      );
      if (found) return found;
    }
    return undefined;
  };

  /** `sameBooking` is set when the shoot was updated in place, so there is nothing to carry over. */
  const saveScope = async (sameBooking?: Shoot) => {
    const old = rescheduleShoot;
    const carry =
      !sameBooking &&
      Boolean(
        old &&
          (alreadyBilled ||
            old.scopeChanges ||
            old.shootNotes ||
            old.testimonials ||
            [old.extraCamera, old.extraTeleprompter, old.extraDurationHours].some((n) => Number(n) > 0))
      );
    if (!askScope && !carry) return;
    const put = async (body: Record<string, unknown>) => {
      const res = await authFetch('/api/shoots', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('The booking was saved, but not the extras');
    };
    try {
      const booking = sameBooking ?? (await findBooking());
      if (!booking) throw new Error('The new booking has not appeared yet');
      if (carry) await put({ shootId: booking.shootId, carryExtrasFrom: rescheduleShoot?.shootId });
      if (!askScope || !additions) return;

      const charged = scopeDecision === 'charged';
      await put({
        shootId: booking.shootId,
        scopeChanges: [old?.scopeChanges, ...additions.labels].filter(Boolean).join(', '),
        scopeDecision: old?.scopeDecision === 'charged' ? 'charged' : scopeDecision,
        ...(charged
          ? {
              addonHasAddons: 'yes',
              extraCamera: String(additions.extraCameras),
              extraTeleprompter: String(additions.extraTeleprompter),
              extraDurationHours: String(additions.extraHours),
              additionalCost: extraPrice,
              addonPaymentStatus: 'price_set',
            }
          : {}),
      });
      if (!charged) return;
      try {
        await postWebhook('/send-addon-payment-link', {
          shoot_id: booking.shootId,
          client_name: lead?.name ?? '',
          client_email: lead?.clientEmail ?? '',
          extra_camera: String(additions.extraCameras),
          extra_teleprompter: String(additions.extraTeleprompter),
          extra_duration_hours: String(additions.extraHours),
          additional_items: additions.labels.join(', '),
          additional_cost: extraPrice,
          bank_account: bankAccount,
        });
        toast.success('Additional proposal sent to the client');
      } catch {
        // Back to "Needs a price", where it can be sent again.
        await put({ shootId: booking.shootId, addonPaymentStatus: 'pending' });
        throw new Error('The additional proposal was not sent. Send it from Sales, Shoot add-ons.');
      }
    } catch (error) {
      toast.error('Shoot booked, but the extras need attention', {
        description: `${error instanceof Error ? error.message : 'Unknown error'}. Extras: ${additions?.labels.join(', ') || 'from the earlier booking'}.`,
        duration: 12000,
      });
    }
  };

  /** Proposal values win over what was guessed when the slot was held. */
  function mergeQuote(held: Shoot, storedIndex: number) {
    const quoted = hasQuote ? quotedScope(leadDeliverableSets[storedIndex % 100]) : null;
    const totalHours = quoted?.totalHours || held.totalHours || '';
    return {
      totalHours,
      shootEndTime: calculateEndTime(held.shootStartTime, totalHours),
      camera: quoted?.camera || held.camera || '1',
      teleprompter: quoted?.teleprompter === 'Yes' ? 'Yes' : held.teleprompter || 'No',
      bts: quoted?.bts === 'Yes' ? 'Yes' : held.bts || 'No',
    };
  }

  /** The date and time as booked. Older records can lack a duration, so it comes from the times. */
  function bookedSlot(shoot: Shoot) {
    const mins = (time: string) => {
      const [h, m] = (time || '').split(':').map(Number);
      return h * 60 + (m || 0);
    };
    const span = (mins(shoot.shootEndTime) - mins(shoot.shootStartTime)) / 60;
    return {
      shootDate: shoot.shootDate || '',
      shootStartTime: shoot.shootStartTime || '',
      shootEndTime: shoot.shootEndTime || '',
      totalHours: agreedHours(shoot) || (span > 0 ? String(span) : ''),
    };
  }

  const handleSelectSet = (index: number) => {
    const ds = leadDeliverableSets[index] ?? null;
    const svcName = (ds?.serviceName || '').trim();
    const isSpaceOnlySet = /only[\s-]*space/i.test(svcName);

    setScheduleForm({
      ...DEFAULT_SCHEDULE_FORM,
      camera: cameraCount(ds?.camera) || cameraCount(prefill?.camera) || '1',
      teleprompter: ds?.teleprompter || 'No',
      bts: ds?.bts || 'No',
      totalHours: agreedHours(ds) || agreedHours(prefill),
      // Auto-fetch shoot time window + studio from proposal (Only space only)
      ...(isSpaceOnlySet ? {
        shootStartTime: ds?.shootStartTime || ds?.shoot_start_time || '',
        shootEndTime: ds?.shootEndTime || ds?.shoot_end_time || '',
        totalHours: ds?.totalHours || ds?.total_hours || '',
        // studioName from proposal maps directly to setName in schedule form
        setName: ds?.studioName || ds?.studio_name || '',
      } : {}),
      deliverableSetIndex: index,
      shootMemberName: shootMembers[0]?.name || FALLBACK_SHOOT_MEMBERS[0].name,
      shootMemberEmail: shootMembers[0]?.email || FALLBACK_SHOOT_MEMBERS[0].email,
    });
    setSelectedSetIndex(index);
    setConflictError('');
  };


  const handleScheduleMemberChange = (name: string) => {
    const member = shootMembers.find((item) => item.name === name) ?? shootMembers[0] ?? FALLBACK_SHOOT_MEMBERS[0];
    setMemberPicked(true);
    setScheduleForm((prev) => ({
      ...prev,
      shootMemberName: member.name,
      shootMemberEmail: member.email,
    }));
  };

  const checkTimeOverlap = (startA: string, endA: string, startB: string, endB: string) => {
    if (!startA || !endA || !startB || !endB) return false;
    const toMins = (time: string) => {
      const [h, m] = time.split(':').map(Number);
      return (h * 60) + (m || 0);
    };
    const startAMins = toMins(startA);
    const endAMins = toMins(endA);
    const startBMins = toMins(startB);
    const endBMins = toMins(endB);
    return startAMins < endBMins && startBMins < endAMins;
  };

  const handleScheduleShoot = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!lead || selectedSetIndex === null) return;
    if (!spaceOnly && !scheduleForm.shootStartTime) {
      toast.error('Choose a start time');
      return;
    }
    if (askScope && !scopeDecision) {
      toast.error('Choose whether the extras are included or charged');
      return;
    }
    if (askScope && scopeDecision === 'charged' && !(Number(extraPrice) > 0)) {
      toast.error('Enter the extra charge');
      return;
    }

    // Same slot, set and crew: update this booking and leave the calendar invite alone.
    if (booked && !slotChanged) {
      setSchedulingShoot(true);
      try {
        const res = await authFetch('/api/shoots', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shootId: booked.shootId, camera: scheduleForm.camera }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'The shoot was not updated');
        }
        toast.success('Shoot updated');
        await saveScope(booked);
        onOpenChange(false);
        await onSuccess?.();
      } catch (error) {
        toast.error('Failed to update shoot', {
          description: error instanceof Error ? error.message : 'Unknown error',
        });
      } finally {
        setSchedulingShoot(false);
      }
      return;
    }

    // Room-based conflict detection: a conflict is shown ONLY when the shoot
    // being booked/rescheduled overlaps in time with an existing shoot in the
    // SAME room (set). Sharing a shoot member across overlapping shoots is
    // allowed, and same-room shoots at non-overlapping times never conflict.
    // Tentative bookings are excluded — no conflict checks run for them.
    // "Only space" bookings carry no time window, so no overlap can be computed.
    if (bookingMode === 'confirmed' && !spaceOnly && scheduleForm.setName && scheduleForm.setName !== 'Outdoor Shoot') {
      const conflict = existingShoots.find((existingShoot) => {
        // The shoot being rescheduled must not conflict with itself, and slots
        // freed by cancelled/conflict shoots should never block a booking.
        if (rescheduleShoot && existingShoot.shootId === rescheduleShoot.shootId) return false;
        if (['cancelled', 'conflict'].includes(existingShoot.bookingStatus ?? '')) return false;
        if (existingShoot.shootDate !== scheduleForm.shootDate) return false;
        const overlap = checkTimeOverlap(scheduleForm.shootStartTime, scheduleForm.shootEndTime, existingShoot.shootStartTime, existingShoot.shootEndTime);
        if (!overlap) return false;
        // Same room: exact set match, or either shoot books the Entire Studio
        // (which occupies every room).
        return scheduleForm.setName === existingShoot.setName || scheduleForm.setName === 'Entire Studio' || existingShoot.setName === 'Entire Studio';
      });

      // Stop the first time. Submitting again with the warning showing goes ahead.
      if (conflict && !conflictError) {
        setConflictError(`${conflict.setName || 'Entire Studio'} is ${conflict.bookingStatus === 'tentative' ? 'held' : 'booked'} for ${conflict.clientName} from ${conflict.shootStartTime} to ${conflict.shootEndTime}. Submit again to book it anyway.`);
        return;
      }
    }
    // Tentative mode: no conflict checks at all — multiple clients may hold the same slot.

    setSchedulingShoot(true);
    if (bookingMode !== 'confirmed') setConflictError('');

    // ── Reschedule bookkeeping ───────────────────────────────────────────────
    const isReschedule = Boolean(rescheduleShoot);
    const originalBookingStatus = rescheduleShoot?.bookingStatus || 'confirmed';
    const originalSetIndex = Number(rescheduleShoot?.deliverableSetIndex ?? 0);
    const originalStatusNote = rescheduleShoot?.bookingStatusNote || '';
    // Upsell linkage: normally provided via extraPayload; in reschedule mode it
    // is recovered from the shoot being rescheduled.
    const effectiveUpsellId =
      extraPayload?.upsell_crosssell_id ||
      (rescheduleShoot?.upsellCrossSellId && rescheduleShoot.upsellCrossSellId.trim() !== ''
        ? rescheduleShoot.upsellCrossSellId
        : undefined);

    const finish = () => {
      if (isReschedule || unscheduledSets.length <= 1) onOpenChange(false);
      else setSelectedSetIndex(null);
    };

    // Best-effort restore of the original shoot if booking the new slot fails.
    const restoreOriginalShoot = async () => {
      if (!rescheduleShoot) return;
      try {
        await authFetch('/api/shoots', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shootId: rescheduleShoot.shootId,
            bookingStatus: originalBookingStatus,
            bookingStatusNote: originalStatusNote,
            deliverableSetIndex: originalSetIndex,
            deliverable_set_index: originalSetIndex,
          }),
        });
      } catch {
        // best-effort — the error toast already tells the user what happened
      }
    };

    try {
      const assignedTo = getAssignedSalespersonName(lead.assignedTo, users);

      if (isReschedule && rescheduleShoot) {
        // Step 1 (reschedule only): release the OLD shoot first so it disappears
        // from Today/Upcoming and both calendars, and so the unchanged n8n
        // workflow's duplicate/conflict checks don't trip on the old booking.
        const releaseRes = await authFetch(`/api/shoots/${rescheduleShoot.shootId}/reschedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            newDate: scheduleForm.shootDate,
            newStartTime: scheduleForm.shootStartTime,
            newEndTime: scheduleForm.shootEndTime,
          }),
        });
        if (!releaseRes.ok) {
          const err = await releaseRes.json().catch(() => ({}));
          throw new Error(err.error || err.message || 'Failed to release the existing shoot slot');
        }
      }

      if (bookingMode === 'tentative' || spaceOnly) {
        // ── Direct-backend path (no n8n webhook) ─────────────────────────────
        // Used by tentative holds AND by "Only space" bookings. Space-only
        // bookings never call the n8n schedule-shoot webhook: they have no
        // start/end time, camera or hours, and sending empty values would
        // crash the workflow's calendar step.
        const payload = {
          leadId: lead.leadId,
          clientName: lead.name,
          contactNum: lead.phoneNumber,
          clientEmailId: lead.clientEmail,
          shootDate: scheduleForm.shootDate,
          shootStartTime: scheduleForm.shootStartTime,
          shootEndTime: scheduleForm.shootEndTime,
          totalHours: scheduleForm.totalHours,
          camera: scheduleForm.camera,
          teleprompter: scheduleForm.teleprompter,
          bts: scheduleForm.bts,
          recordTime: hoursText(scheduleForm.totalHours),
          setName: effectiveUpsellId
            ? `${scheduleForm.setName} ||| UPSELL:${effectiveUpsellId}`
            : scheduleForm.setName,
          studioTime: hoursText(scheduleForm.totalHours),
          assignedTo,
          shootMemberName: scheduleForm.shootMemberName,
          shootMemberEmail: scheduleForm.shootMemberEmail,
          deliverableSetIndex: isReschedule
            ? originalSetIndex
            : effectiveUpsellId
              ? ((existingShoots.length + 1) * 100 + (scheduleForm.deliverableSetIndex || 0))
              : scheduleForm.deliverableSetIndex,
          bookingStatus: bookingMode,
          // Older studio-only bookings have no service saved. Without it they would get crew times.
          serviceName: spaceOnly && !isSpaceOnlyService(activeServiceName) ? 'Only space' : activeServiceName,
          ...(effectiveUpsellId ? { upsell_crosssell_id: effectiveUpsellId } : {}),
          ...(extraPayload ?? {}),
        };

        const res = await authFetch('/api/shoots', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.message || err.error || `Failed to ${bookingMode === 'tentative' ? 'book tentative shoot' : 'schedule shoot'}`);
        }

        toast.success(
          bookingMode === 'tentative'
            ? (isReschedule ? (booked ? 'Hold updated. It is not confirmed yet.' : 'Hold moved. It is not confirmed yet.') : 'Slot held. It is not confirmed yet.')
            : confirmHold ? 'Booking confirmed' : booked ? 'Shoot updated' : (isReschedule ? 'Shoot rescheduled' : 'Shoot scheduled')
        );
        await saveScope();
        finish();
        await onSuccess?.();
        return;
      }
      
      const payload = {
        lead_id: lead.leadId,
        client_name: lead.name,
        contact_num: lead.phoneNumber,
        email_id: lead.clientEmail,
        shoot_date: scheduleForm.shootDate,
        shoot_start_time: scheduleForm.shootStartTime,
        shoot_end_time: scheduleForm.shootEndTime,
        total_hours: scheduleForm.totalHours,
        camera: scheduleForm.camera,
        teleprompter: scheduleForm.teleprompter,
        bts: scheduleForm.bts,
        record_time: hoursText(scheduleForm.totalHours),
        set_name: effectiveUpsellId
          ? `${scheduleForm.setName} ||| UPSELL:${effectiveUpsellId}`
          : scheduleForm.setName,
        studio_time: hoursText(scheduleForm.totalHours),
        assigned_to: assignedTo,
        shoot_member_name: scheduleForm.shootMemberName,
        shoot_member_email: scheduleForm.shootMemberEmail,
        deliverable_set_index: isReschedule
          ? originalSetIndex
          : effectiveUpsellId
            ? ((existingShoots.length + 1) * 100 + (scheduleForm.deliverableSetIndex || 0))
            : scheduleForm.deliverableSetIndex,
        ...(effectiveUpsellId ? { upsell_crosssell_id: effectiveUpsellId } : {}),
        ...(extraPayload ?? {}),
      };

      // The n8n workflow is intentionally left UNCHANGED for reschedules — the
      // same webhook creates the updated shoot and sends the calendar invite.
      const response = await fetch(SCHEDULE_SHOOT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (response.status === 409) {
        const resConflict = await response.json();
        let errorMessage = `A scheduling conflict occurred.`;
        if (resConflict.conflict_type === 'duplicate') {
           errorMessage = `This shoot instance has already been scheduled.`;
        } else {
          errorMessage = `"${resConflict.conflicting_set || payload.set_name}" is already booked for ${resConflict.conflicting_client} from ${resConflict.conflicting_start} to ${resConflict.conflicting_end}. Please choose a different set or time.`;
        }
        await restoreOriginalShoot();
        setConflictError(errorMessage);
        return;
      }

      if (!response.ok) throw new Error(`Failed to ${isReschedule ? 'reschedule' : 'schedule'} shoot`);

      toast.success(confirmHold ? 'Booking confirmed' : booked ? 'Shoot updated' : isReschedule ? 'Shoot rescheduled' : 'Shoot scheduled');
      await saveScope();
      finish();
      await onSuccess?.();
    } catch (error) {
      await restoreOriginalShoot();
      toast.error(
        bookingMode === 'tentative'
          ? (isReschedule ? 'Failed to reschedule tentative hold' : 'Failed to place tentative hold')
          : (isReschedule ? 'Failed to reschedule shoot' : 'Failed to schedule shoot'),
        {
          description: error instanceof Error ? error.message : 'Unknown error',
        }
      );
    } finally {
      setSchedulingShoot(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{confirmHold ? 'Confirm held slot' : editBooking ? 'Edit shoot' : rescheduleShoot ? 'Reschedule Shoot' : mode === 'tentative' ? 'Hold slot' : 'Schedule Shoot'}</DialogTitle>
          <DialogDescription>
            {confirmHold
              ? 'The held date and time, with the options from the proposal.'
              : editBooking
              ? 'Change the booked date, time, set, crew or cameras.'
              : !rescheduleShoot && mode === 'tentative'
              ? 'A tentative hold. The client gets no invite, and others can still hold the same slot.'
              : rescheduleShoot
              ? 'Pick a new date & time for this shoot — everything else is prefilled from the existing booking.'
              : 'Send shoot details to the production team.'}
          </DialogDescription>
        </DialogHeader>
        {lead && (
          <div className="space-y-5">
            <div className="rounded-md border border-border p-3">
              <p className="text-sm font-medium mb-3">Client Details</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Client Name</p>
                  <p className="font-medium">{lead.name || '-'}</p>
                </div>
                {!hideContactInfo && (
                  <>
                    <div>
                      <p className="text-xs text-muted-foreground">Contact Number</p>
                      <p>{lead.phoneNumber || '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Email ID</p>
                      <p className="truncate">{lead.clientEmail || '-'}</p>
                    </div>
                  </>
                )}
              </div>
            </div>

            {selectedSetIndex === null ? (
              <div className="space-y-4">
                <h4 className="font-semibold text-sm border-b pb-2">Unscheduled Services</h4>
                {unscheduledSets.length === 0 ? (
                  <div className="p-4 text-center text-sm text-muted-foreground bg-muted/30 rounded-md">
                    All services for this lead have been scheduled.
                  </div>
                ) : (
                  <div className="grid gap-3">
                    {unscheduledSets.map((set: any) => (
                      <div key={set.originalIndex} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 border rounded-md bg-card gap-4">
                        <div className="space-y-1">
                          <p className="font-medium text-sm text-primary">
                            {serviceLabel(set.serviceName) || 'Service'}
                          </p>
                          <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
                            {agreedHours(set) && <span>{hoursText(agreedHours(set))}</span>}
                            {set.podcastEdit && set.podcastEdit !== '0' && <span>Podcast: {set.podcastEdit}</span>}
                            {set.reelEdit && set.reelEdit !== '0' && <span>Reels: {set.reelEdit}</span>}
                            {set.longFormatVideo && set.longFormatVideo !== '0' && <span>Long Form: {set.longFormatVideo}</span>}
                          </div>
                        </div>
                        <Button size="sm" onClick={() => handleSelectSet(set.originalIndex)}>
                          <CalendarPlus className="mr-1.5 h-4 w-4" />
                          {mode === 'tentative' ? 'Hold slot' : 'Schedule This Shoot'}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
                
                <DialogFooter className="mt-6">
                  <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                    Close
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={handleScheduleShoot} className="space-y-5 animate-in fade-in slide-in-from-bottom-2">
                {!rescheduleShoot && unscheduledSets.length > 1 && (
                  <div className="flex items-center gap-2 mb-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedSetIndex(null)} className="-ml-3 text-muted-foreground">
                      <ArrowLeft className="mr-1 h-4 w-4" />
                      Back to Services
                    </Button>
                  </div>
                )}

                <div className="space-y-4 rounded-md border border-border p-4">
                  <h4 className="font-semibold text-sm border-b pb-2 text-primary">
                    {serviceLabel(leadDeliverableSets[selectedSetIndex]?.serviceName) || 'Shoot'}
                  </h4>
                  {spaceOnly && (
                    <div className="rounded-md border border-info/40 bg-info/10 px-3 py-2 text-xs text-info">
                      Space only, so no crew, camera or time window. Pick the date, studio and member.
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="shootDate">Shoot Date</Label>
                      <Input
                        id="shootDate"
                        type="date"
                        required
                        value={scheduleForm.shootDate}
                        onChange={(e) => setScheduleForm(prev => ({ ...prev, shootDate: e.target.value }))}
                      />
                    </div>
                    {/* "Only space" bookings have no crew/camera/time window —
                        these fields are hidden and are NOT sent to n8n. */}
                    {!spaceOnly && (
                      <>
                        <div className="space-y-2">
                          <Label htmlFor="camera">Camera Count</Label>
                          <Input
                            id="camera"
                            type="number"
                            min="1"
                            required
                            value={scheduleForm.camera}
                            onChange={(e) => setScheduleForm(prev => ({ ...prev, camera: e.target.value }))}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="shootStartTime">Shoot Start Time</Label>
                          <TimeOfDaySelect
                            id="shootStartTime"
                            value={scheduleForm.shootStartTime}
                            onChange={(value) => {
                              setScheduleForm(prev => ({
                                ...prev,
                                shootStartTime: value,
                                shootEndTime: calculateEndTime(value, prev.totalHours),
                              }));
                              setConflictError('');
                            }}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="totalHours">Duration in hours</Label>
                          <Input
                            id="totalHours"
                            type="number"
                            min="0.25"
                            step="0.25"
                            required
                            value={scheduleForm.totalHours}
                            onChange={(event) => {
                              const value = event.target.value;
                              setScheduleForm(prev => ({
                                ...prev,
                                totalHours: value,
                                shootEndTime: calculateEndTime(prev.shootStartTime, value),
                              }));
                              setConflictError('');
                            }}
                            placeholder="1.5"
                          />
                          <p className="text-xs text-muted-foreground">End time is calculated automatically.</p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="shootEndTime">Shoot End Time</Label>
                          <TimeOfDaySelect
                            id="shootEndTime"
                            value={scheduleForm.shootEndTime}
                            onChange={() => undefined}
                            disabled
                          />
                        </div>
                      </>
                    )}

                    {/* Set in the proposal, so nobody changes them while booking. */}
                    <div className="space-y-2">
                      <Label htmlFor="teleprompter">Teleprompter</Label>
                      <Select value={scheduleForm.teleprompter} disabled>
                        <SelectTrigger id="teleprompter"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="No">No</SelectItem>
                          <SelectItem value="Yes">Yes</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="bts">Behind the scenes</Label>
                      <Select value={scheduleForm.bts} disabled>
                        <SelectTrigger id="bts"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="No">No</SelectItem>
                          <SelectItem value="Yes">Yes</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="setName">Set / Location</Label>
                      <Select
                        value={scheduleForm.setName}
                        onValueChange={(value) => {
                          setScheduleForm(prev => ({ ...prev, setName: value }));
                          setConflictError('');
                        }}
                      >
                        <SelectTrigger id="setName"><SelectValue placeholder="Select a set / location" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Black Money">Black Money</SelectItem>
                          <SelectItem value="Dark Realm">Dark Realm</SelectItem>
                          <SelectItem value="Dark Multiverse">Dark Multiverse</SelectItem>
                          <SelectItem value="Green Amazon">Green Amazon</SelectItem>
                          <SelectItem value="Moroccan">Moroccan</SelectItem>
                          <SelectItem value="Cyclorama Chroma Screen">Cyclorama Chroma Screen</SelectItem>
                          <SelectItem value="Entire Studio">Entire Studio</SelectItem>
                          <SelectItem value="Product Shoot">Product Shoot</SelectItem>
                          <SelectItem value="Outdoor Shoot">Outdoor Shoot</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="shootMember">Shoot Member</Label>
                      <Select
                        value={scheduleForm.shootMemberName}
                        onValueChange={handleScheduleMemberChange}
                      >
                        <SelectTrigger id="shootMember"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {memberOptions.map((member) => (
                            <SelectItem key={member.name} value={member.name}>
                              {member.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="shootMemberEmail">Shoot Member Email</Label>
                      <Input
                        id="shootMemberEmail"
                        type="email"
                        required
                        value={scheduleForm.shootMemberEmail}
                        onChange={(e) => setScheduleForm(prev => ({ ...prev, shootMemberEmail: e.target.value }))}
                      />
                    </div>
                  </div>
                </div>

                {askScope && additions && (
                  <fieldset className="space-y-3 rounded-md border border-warning/50 bg-warning/10 p-4">
                    <legend className="sr-only">Changes to the agreed scope</legend>
                    <p className="text-sm font-medium">
                      Not in the {rescheduleShoot && !confirmHold ? 'original booking' : 'proposal'}: {additions.labels.join(', ')}
                    </p>
                    {([
                      ['included', 'Include at current price', 'The client pays nothing extra.'],
                      ['charged', 'Charge extra', 'Sends an additional proposal and tracks the payment on this booking.'],
                    ] as const).filter(([value]) => value === 'included' || !alreadyBilled).map(([value, label, hint]) => (
                      <label key={value} className="flex cursor-pointer items-start gap-2 text-sm">
                        <input
                          type="radio"
                          name="scopeDecision"
                          className="mt-1 accent-primary"
                          checked={scopeDecision === value}
                          onChange={() => setScopeDecision(value)}
                        />
                        <span>
                          <span className="block font-medium">{label}</span>
                          <span className="block text-[13px] text-muted-foreground">{hint}</span>
                        </span>
                      </label>
                    ))}
                    {alreadyBilled && (
                      <p className="text-[13px] text-muted-foreground">
                        To charge for this, add it in Post-shoot details and extras. This shoot already has add-ons there.
                      </p>
                    )}
                    {scopeDecision === 'charged' && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="extraPrice">Extra charge in ₹</Label>
                          <Input id="extraPrice" type="number" min="1" step="0.01" value={extraPrice} onChange={(e) => setExtraPrice(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="extraBank">Bank account</Label>
                          <Select value={bankAccount} onValueChange={setBankAccount}>
                            <SelectTrigger id="extraBank"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ICICI Bank">ICICI Bank</SelectItem>
                              <SelectItem value="Axis Bank">Axis Bank</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                  </fieldset>
                )}

                {conflictError && (
                  <div className="rounded-md border border-danger/50 bg-danger/10 px-3 py-2 text-sm text-danger">
                    {conflictError}
                  </div>
                )}

                {booked && !nothingChanged && bookingMode === 'confirmed' && !spaceOnly && (
                  <p className="text-[13px] text-muted-foreground">
                    {slotChanged
                      ? 'Saving sends a new calendar invite.'
                      : 'The calendar invite stays as it is.'}
                  </p>
                )}

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => (rescheduleShoot || unscheduledSets.length <= 1 ? onOpenChange(false) : setSelectedSetIndex(null))}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={schedulingShoot || nothingChanged || (!spaceOnly && !scheduleForm.totalHours)}>
                    <Camera className="mr-1.5 h-4 w-4" />
                    {schedulingShoot
                      ? 'Saving…'
                      : confirmHold
                        ? 'Confirm booking'
                        : editBooking
                          ? 'Save changes'
                        : rescheduleShoot
                          ? 'Reschedule Shoot'
                          : bookingMode === 'tentative'
                            ? 'Hold slot'
                            : 'Send to Shoot Team'}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
