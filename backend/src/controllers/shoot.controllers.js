import { needsPricing, paidSoFar } from "../utils/extras.js";
import { Shoot } from "../models/shoot.models.js";
import { Client } from "../models/client.models.js";
import { Payment } from "../models/payment.models.js";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";
import { ApiResponse } from "../utils/api-response.js";
import { ApiError } from "../utils/api-error.js";
import { asyncHandler } from "../utils/async-handler.js";
import { sendPushNotification } from "../services/notification.service.js";
import { User } from "../models/user.models.js";
import { episodeLabelsBySaleId } from "../utils/episode.js";

const parseBoolean = (value, defaultValue = false) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") {
        if (value === 1) return true;
        if (value === 0) return false;
        return defaultValue;
    }
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) return true;
        if (["false", "0", "no", "n", ""].includes(normalized)) return false;
        return defaultValue;
    }
    if (value == null) return defaultValue;
    return defaultValue;
};

// --- "Only space" (studio rental) bookings -----------------------------------
// Space-only bookings have no shoot crew, camera or time window. They skip the
// n8n schedule-shoot webhook entirely (empty time/camera values would crash the
// workflow) and are saved directly to the backend. After the footage drive link
// is uploaded they also bypass the manager's editor-assignment queue and land
// straight in the Completed tab.
const SPACE_ONLY_SERVICE_REGEX = /only[\s-]*space/i;

const isSpaceOnlyServiceName = (name) => SPACE_ONLY_SERVICE_REGEX.test(String(name || "").trim());

// Detects "Only space" shoots. Fast path: the serviceName stored on the shoot.
// Fallback for legacy shoots created before serviceName existed: resolve the
// service from the client's (or upsell entry's) deliverable sets via
// deliverableSetIndex. Final fallback: the empty-time-window signature —
// space-only bookings are the only shoots stored with a date but no start/end
// times (the backend defaults times for every other service).
const isSpaceOnlyShoot = async (shoot, clientHint = null) => {
    if (!shoot) return false;
    const stored = String(shoot.serviceName || "").trim();
    if (stored) return isSpaceOnlyServiceName(stored);
    try {
        let idx = Number(shoot.deliverableSetIndex ?? shoot.deliverable_set_index ?? 0);
        if (!Number.isFinite(idx) || idx < 0) idx = 0;
        if (idx >= 100) idx = idx % 100;
        let sets = [];
        if (shoot.upsellCrossSellId) {
            const upsell = await UpsellCrossSell.findById(shoot.upsellCrossSellId).catch(() => null);
            sets = upsell?.deliverableSets?.length ? upsell.deliverableSets : (upsell?.deliverable_sets || []);
        } else {
            const client = clientHint || await Client.findOne({ leadId: shoot.leadId });
            sets = client?.deliverableSets?.length ? client.deliverableSets : (client?.deliverable_sets || []);
        }
        if (isSpaceOnlyServiceName(sets?.[idx]?.serviceName || sets?.[idx]?.service_name)) return true;
    } catch {
        // fall through to the empty-time-window heuristic below
    }
    // Editing-only placeholder records also have empty times but are flagged
    // isEditingOnly and have no shootDate, so they never match.
    return Boolean(shoot.shootDate) && !shoot.shootStartTime && !shoot.shootEndTime && shoot.isEditingOnly !== true;
};

const getShootById = asyncHandler(async (req, res) => {
  const { shootId } = req.params;
  const shoot = await Shoot.findOne({ shootId });
  if (!shoot) throw new ApiError(404, 'Shoot not found');
  
  const obj = shoot.toObject();
  if (obj.deliverable_set_index !== undefined) {
      obj.deliverableSetIndex = obj.deliverable_set_index;
  }
  
  return res.status(200).json(new ApiResponse(200, { shoot: obj }, 'Shoot fetched'));
});

const getShoots = asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.leadId)    filter.leadId    = req.query.leadId;
    if (req.query.shootId)   filter.shootId   = req.query.shootId;
    if (req.query.shootDate) filter.shootDate = req.query.shootDate;

    let shoots = await Shoot.find(filter).sort({ createdAt: -1 });

    const user = req.user;
    if (user && (user.role === 'super_admin' || user.role === 'admin' || user.role === 'manager')) {
        // Super admins, admins, and managers see all shoots, no filtering required.
    } else if (user && user.role === 'shoot') {
        const uemail = user.email?.trim().toLowerCase();
        const uname = user.name?.trim().toLowerCase();
        
        shoots = shoots.filter(shoot => {
            const memberEmail = (shoot.shootMemberEmail || '').trim().toLowerCase();
            const memberName = (shoot.shootMemberName || '').trim().toLowerCase();
            const assignedTo = (shoot.assignedTo || '').trim().toLowerCase();
            
            return memberEmail === uemail || memberName === uname || assignedTo === uname || assignedTo === uemail;
        });
    } else if (user && user.role === 'sales') {
        const uname = user.name?.trim().toLowerCase();
        const uemail = user.email?.trim().toLowerCase();
        const uusername = user.username?.trim().toLowerCase();
        
        const allowedLeads = await Client.find({});
        const myLeadIds = new Set(allowedLeads.filter(lead => {
            const assigned = (lead.assignedTo || '').trim().toLowerCase();
            return assigned === uname || assigned === uemail || assigned === uusername;
        }).map(l => l.leadId));
        
        shoots = shoots.filter(shoot => myLeadIds.has(shoot.leadId));
    }

    const episodeLabels = await episodeLabelsBySaleId(shoots.map(s => s.upsellCrossSellId));
    const formatted = shoots.map(s => {
        const obj = s.toObject ? s.toObject() : s;
        obj.episodeLabel = episodeLabels.get(s.upsellCrossSellId) || "";
        obj.id = s._id ? s._id.toString() : obj._id;
        if (obj.clientEmailId && !obj.emailId) {
            obj.emailId = obj.clientEmailId;
        }
        if (obj.deliverable_set_index !== undefined) {
            obj.deliverableSetIndex = obj.deliverable_set_index;
        }
        return obj;
    });
    return res.status(200).json(new ApiResponse(200, { shoots: formatted }, "Shoots retrieved successfully"));
});

const createShoot = asyncHandler(async (req, res) => {
    const body = req.body;
    if (!body.leadId || !body.shootDate) {
        throw new ApiError(400, "Lead ID and shoot date are required");
    }

    const shootId = body.shootId || `SHOOT_${Date.now()}`;
    let setName = body.setName || "Default Studio";
    let upsellCrossSellId = String(body.upsellCrossSellId || body.upsell_crosssell_id || "").trim();
    if (setName.includes(" ||| UPSELL:")) {
        const parts = setName.split(" ||| UPSELL:");
        setName = parts[0].trim();
        upsellCrossSellId = parts[1].trim();
    }
    // "Only space" (studio rental) bookings carry no time window, camera count
    // or hour duration — store them empty instead of the usual defaults so the
    // calendars show the "Only space" label and conflict math skips them.
    const serviceName = String(body.serviceName || body.service_name || "").trim();
    const spaceOnly = isSpaceOnlyServiceName(serviceName);
    const shoot = await Shoot.create({
        shootId,
        leadId: body.leadId,
        clientName: body.clientName || "",
        contactNum: body.contactNum || "",
        clientEmailId: body.clientEmailId || body.emailId || body.email_id || "",
        shootDate: body.shootDate,
        shootStartTime: spaceOnly ? "" : (body.shootStartTime || "10:00"),
        shootEndTime: spaceOnly ? "" : (body.shootEndTime || "12:00"),
        camera: spaceOnly ? "" : (body.camera || "1"),
        teleprompter: body.teleprompter || "No",
        totalHours: spaceOnly ? "" : (body.totalHours || "2"),
        assignedTo: body.assignedTo || "",
        bts: body.bts || "No",
        shootMemberName: body.shootMemberName || "",
        shootMemberEmail: body.shootMemberEmail || "",
        dataLink: body.dataLink || "",
        driveLinkUploaded: parseBoolean(body.driveLinkUploaded),
        setName,
        serviceName,
        recordTime: body.recordTime || body.record_time || "",
        studioTime: body.studioTime || body.studio_time || "",
        deliverableSetIndex: body.deliverableSetIndex ?? body.deliverable_set_index ?? 0,
        // Tag the shoot with the upsell entry ID so it is isolated from the original lead's shoots
        upsellCrossSellId,
        // Booking mode: 'confirmed' (default, from n8n schedule-shoot webhook) or
        // 'tentative' (from the new Tentative Booking button in the Sales dashboard).
        // Confirmed shoots trigger an n8n calendar invite immediately.
        // Tentative shoots are held without a calendar invite; the payment verifier
        // resolves conflicts and triggers n8n for the winning shoot only.
        bookingStatus: body.bookingStatus || 'confirmed',
        bookingStatusNote: body.bookingStatusNote || ''
    });

    // A tentative hold can be placed before a proposal is even sent, so it must not
    // move the lead or the repeat sale forward. Only a confirmed shoot does.
    if (shoot.bookingStatus === 'tentative') {
        // Nothing to advance yet.
    } else if (upsellCrossSellId) {
        // Update upsell status instead of main client lead
        const upsell = await UpsellCrossSell.findById(upsellCrossSellId);
        if (upsell && ["initiated", "proposal_sent", "payment_sent", "payment_done"].includes(upsell.status)) {
            upsell.status = "shoot_scheduled";
            await upsell.save();
        }
    } else if (!upsellCrossSellId) {
        // Update main client status to Shoot Scheduled
        await Client.findOneAndUpdate(
            { leadId: body.leadId },
            { $set: { status: "Shoot Scheduled" } }
        );
    }

    // Notifications
    const notifyUserIds = [];
    if (shoot.shootMemberEmail) {
        const shootUser = await User.findOne({ email: new RegExp(`^${shoot.shootMemberEmail}$`, 'i') });
        if (shootUser) notifyUserIds.push(shootUser._id);
    }
    
    // Fetch client to get assigned sales rep
    const clientForShoot = await Client.findOne({ leadId: body.leadId });
    if (clientForShoot && clientForShoot.assignedTo) {
        const salesUser = await User.findOne({
            $or: [
                { name: new RegExp(`^${clientForShoot.assignedTo}$`, 'i') },
                { email: new RegExp(`^${clientForShoot.assignedTo}$`, 'i') },
                { username: new RegExp(`^${clientForShoot.assignedTo}$`, 'i') }
            ]
        });
        if (salesUser) notifyUserIds.push(salesUser._id);
    }

    sendPushNotification({ userIds: notifyUserIds }, {
        title: shoot.bookingStatus === 'tentative' ? 'Slot held' : 'Shoot Scheduled',
        message: shoot.bookingStatus === 'tentative'
            ? `Tentative hold for ${shoot.clientName} on ${shoot.shootDate}. Not confirmed yet.`
            : `Shoot for ${shoot.clientName} scheduled on ${shoot.shootDate}.`,
        href: '/shoot'
    }).catch(console.error);

    return res.status(201).json(new ApiResponse(201, { shoot }, "Shoot scheduled successfully"));
});

const updateShoot = asyncHandler(async (req, res) => {
    const { shootId } = req.params;
    const updates = { ...req.body };

    // A rescheduled shoot is a new record. Extras agreed or paid on the old one move
    // with it, without logging the payment a second time.
    if (updates.carryExtrasFrom) {
        const [previous, current] = await Promise.all([
            Shoot.findOne({ shootId: updates.carryExtrasFrom }),
            Shoot.findOne({ shootId })
        ]);
        if (!previous || !current || previous.leadId !== current.leadId) {
            throw new ApiError(404, "Shoot not found");
        }
        const fields = [
            "extraCamera", "extraTeleprompter", "extraDurationHours", "additionalCost", "addonHasAddons",
            "addonPaymentStatus", "addonPricedAt", "addonScreenshot", "addonUtr", "addonVerifiedBy", "addonVerifiedAt",
            "scopeChanges", "scopeDecision", "shootNotes", "testimonials"
        ];
        fields.forEach((field) => { current[field] = previous[field]; });
        await current.save();
        previous.addonHasAddons = "no";
        await previous.save();
        return res.status(200).json(new ApiResponse(200, { shoot: current }, "Extras moved to the new booking"));
    }

    if (Object.prototype.hasOwnProperty.call(updates, "driveLinkUploaded")) {
        updates.driveLinkUploaded = parseBoolean(updates.driveLinkUploaded);
    }

    // Map verified_by from n8n to addonVerifiedBy to ensure the Shoot schema correctly catches it
    if (updates.verified_by && !updates.addonVerifiedBy) {
        updates.addonVerifiedBy = updates.verified_by;
        updates.addonVerifiedAt = updates.verified_at || new Date().toISOString();
        updates.addonPaymentStatus = "Verified";
    }

    if (updates.addonPaymentStatus === "price_set") updates.addonPricedAt = new Date().toISOString();

    // Intercept Addon verification
    let existingShoot = null;
    const isVerifyingAddon = updates.addonVerifiedBy || (updates.addonPaymentStatus && updates.addonPaymentStatus.toLowerCase() === "verified");
    if (isVerifyingAddon) {
        existingShoot = await Shoot.findOne({ shootId });
    }

    const before = await Shoot.findOne({ shootId }).lean();
    const updated = await Shoot.findOneAndUpdate(
        { shootId },
        { $set: updates },
        { new: true }
    );

    if (!updated) {
        throw new ApiError(404, "Shoot not found");
    }

    // Notifications
    if (updates.driveLinkUploaded === true && (!existingShoot || existingShoot.driveLinkUploaded !== true)) {
        // Shoot footage uploaded, pending assigning the editor
        const notifyUserIds = [];
        const clientForFootage = await Client.findOne({ leadId: updated.leadId });
        if (clientForFootage && clientForFootage.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForFootage.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForFootage.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForFootage.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }

        // "Only space" bookings have no editing — the footage goes straight to
        // the manager's Completed tab, so don't ask anyone to assign an editor.
        const spaceOnly = await isSpaceOnlyShoot(updated, clientForFootage);
        sendPushNotification({ userIds: notifyUserIds, roles: ['manager', 'admin', 'super_admin'] }, {
            title: 'Shoot footage uploaded',
            message: spaceOnly
                ? `Footage for ${updated.clientName} (Only space) has been uploaded. No editing required — moved to Completed.`
                : `Footage for ${updated.clientName} has been uploaded. Please assign an editor.`,
            href: '/manager'
        }).catch(console.error);

        // Upsell/cross-sell pipeline rollup: the drive link completes the shoot
        // stage of the linked upsell/cross-sell entry. Multi-set entries advance
        // only once every shoot-based deliverable set has footage, keeping the
        // "Schedule Next (n/m)" action available until then. Entries whose
        // shoot-based sets are ALL "Only space" have no editing phase — they
        // skip Assign Editor and land straight in the Delivered (Completed)
        // section, mirroring the main pipeline's space-only bypass.
        if (updated.upsellCrossSellId) {
            try {
                const upsell = await UpsellCrossSell.findById(updated.upsellCrossSellId);
                if (upsell && !upsell.editingOnly && ["payment_done", "shoot_scheduled"].includes(upsell.status)) {
                    const allSets = upsell.deliverableSets?.length ? upsell.deliverableSets : (upsell.deliverable_sets || []);
                    const setName = (set) => String(set?.serviceName || set?.service || set?.service_name || "");
                    // deliverableSetIndex points into the FULL sets array, so keep
                    // original indices while filtering down to shoot-based sets
                    // (skip only-editing / only-marketing sets).
                    const shootSetIndices = allSets
                        .map((set, i) => ({ set, i }))
                        .filter(({ set }) => setName(set) && !/only[\s-]*(editing|marketing)/i.test(setName(set)))
                        .map(({ i }) => i);

                    const entryShoots = await Shoot.find({
                        upsellCrossSellId: String(upsell._id),
                        bookingStatus: { $nin: ["cancelled", "conflict"] }
                    });
                    const linkedSetIndices = new Set(
                        entryShoots
                            .filter((s) => s.driveLinkUploaded === true || s.driveLinkUploaded === "true")
                            .map((s) => {
                                let i = Number(s.deliverableSetIndex ?? s.deliverable_set_index ?? 0);
                                if (!Number.isFinite(i) || i < 0) i = 0;
                                if (i >= 100) i = i % 100;
                                return i;
                            })
                    );

                    // Legacy entries without deliverable sets behave as a single
                    // implicit set — satisfied by this (or any) linked shoot.
                    const allFootageIn = shootSetIndices.length === 0
                        ? linkedSetIndices.size > 0
                        : shootSetIndices.every((i) => linkedSetIndices.has(i));

                    if (allFootageIn) {
                        // Only skip the editor when EVERY shoot-based set is
                        // space-only; mixed entries still need editing for the
                        // non-space footage.
                        const allSpaceOnly = shootSetIndices.length > 0
                            ? shootSetIndices.every((i) => isSpaceOnlyServiceName(setName(allSets[i])))
                            : spaceOnly;
                        upsell.status = allSpaceOnly ? "delivered" : "shoot_done";
                        await upsell.save();
                    }
                }
            } catch (upsellErr) {
                // The drive-link update itself already succeeded — never fail it
                // because of the pipeline rollup.
                console.error("Failed to advance upsell/cross-sell entry on drive link upload:", upsellErr);
            }
        }
    }

    if (needsPricing(before, updated)) {
        sendPushNotification({ roles: ['manager', 'admin', 'super_admin'] }, {
            title: 'Extra equipment needs a price',
            message: `Extras were used on the shoot for ${updated.clientName}. Set a price to bill the client.`,
            href: '/manager?tab=extra_equipment'
        }).catch(console.error);
    }

    if (updates.addonScreenshot && (!existingShoot || existingShoot.addonScreenshot !== updates.addonScreenshot)) {
        // Addon payment unverified (screenshot uploaded)
        const notifyUserIds = [];
        const clientForAddon = await Client.findOne({ leadId: updated.leadId });
        if (clientForAddon && clientForAddon.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['manager', 'admin', 'super_admin'] }, {
            title: 'Extra equipment payment to verify',
            message: `${updated.clientName} sent a payment screenshot.`,
            href: '/manager?tab=extra_equipment'
        }).catch(console.error);
    }

    // Automatically log Addon payment as a MongoDB Payment document
    const wasAlreadyVerified = existingShoot && (existingShoot.addonVerifiedBy || (existingShoot.addonPaymentStatus && existingShoot.addonPaymentStatus.toLowerCase() === "verified"));
    if (isVerifyingAddon && existingShoot && !wasAlreadyVerified) {
        const paymentAmount = Number(updated.additionalCost || 0);
        
        const previousAmount = await paidSoFar(updated.leadId, updated.upsellCrossSellId);

        // Verified without a price means no money changed hands, so there is nothing to record.
        if (paymentAmount > 0) await Payment.create({
            paymentId: `PAY_${Date.now()}_ADDON`,
            leadId: updated.leadId,
            clientName: updated.clientName,
            amount: paymentAmount,
            paymentLinkSent: false,
            paymentStatus: "Payment Verified",
            verifiedBy: updates.addonVerifiedBy,
            verifiedAt: updates.addonVerifiedAt || new Date().toISOString(),
            totalCost: paymentAmount, // As requested in plan, logging it standalone
            remainingAmount: 0,
            paymentCompleted: true,
            installmentNumber: "Addon",
            installmentLabel: "Addon Payment",
            paymentMode: "Online",
            screenshotUrl: updated.addonScreenshot || "",
            utrNumber: updated.addonUtr || "Not provided",
            amountPaidSoFar: previousAmount + paymentAmount,
            // Tag the addon payment with the upsell entry ID so it doesn't
            // pollute the original client's payment history / remaining balance.
            upsellCrossSellId: updated.upsellCrossSellId || ""
        });
    }

    return res.status(200).json(new ApiResponse(200, { shoot: updated }, "Shoot updated successfully"));
});

// ── Reschedule support ─────────────────────────────────────────────────────
// Releases the existing shoot so it can be rescheduled: marks it cancelled with
// a "Rescheduled" note and frees its deliverableSetIndex. The frontend calls
// this FIRST, then fires the same n8n schedule-shoot webhook (unchanged) with
// the new date/time so n8n creates the updated shoot + sends the calendar
// invite exactly like a normal schedule. If the webhook call fails, the
// frontend restores this shoot via the regular PUT /shoots/:shootId update.
const rescheduleShoot = asyncHandler(async (req, res) => {
    const { shootId } = req.params;

    const shoot = await Shoot.findOne({ shootId });
    if (!shoot) throw new ApiError(404, "Shoot not found");

    if (shoot.bookingStatus === 'conflict') {
        throw new ApiError(400, "This shoot is already marked as conflicted — it cannot be rescheduled.");
    }
    if (shoot.bookingStatus === 'cancelled') {
        throw new ApiError(400, "This shoot has already been cancelled.");
    }

    const { newDate, newStartTime, newEndTime } = req.body || {};
    const rescheduledBy = req.user?.name || req.user?.email || 'Staff';
    const target = newDate
        ? ` → ${newDate}${newStartTime ? ` ${newStartTime}` : ''}${newEndTime ? `-${newEndTime}` : ''}`
        : '';

    await Shoot.findOneAndUpdate(
        { shootId },
        {
            $set: {
                bookingStatus: 'cancelled',
                bookingStatusNote: `Rescheduled by ${rescheduledBy}${target}`,
                deliverableSetIndex: -1,
                deliverable_set_index: -1
            }
        }
    );

    return res.status(200).json(new ApiResponse(200, {}, "Shoot released for rescheduling"));
});

const deleteShoot = asyncHandler(async (req, res) => {
    const { shootId } = req.params;

    const shoot = await Shoot.findOne({ shootId });
    if (!shoot) throw new ApiError(404, "Shoot not found");

    // Only tentative or confirmed shoots may be cancelled; already-resolved or
    // already-cancelled shoots are read-only from this endpoint.
    if (shoot.bookingStatus === 'conflict') {
        throw new ApiError(400, "This shoot is already marked as conflicted — no cancellation needed.");
    }
    if (shoot.bookingStatus === 'cancelled') {
        throw new ApiError(400, "This shoot has already been cancelled.");
    }

    const cancelledBy = req.user?.name || req.user?.email || 'Staff';
    await Shoot.findOneAndUpdate(
        { shootId },
        {
            $set: {
                bookingStatus: 'cancelled',
                bookingStatusNote: `Manually cancelled by ${cancelledBy}`,
                deliverableSetIndex: -1
            }
        }
    );

    return res.status(200).json(new ApiResponse(200, {}, "Shoot cancelled successfully"));
});

/**
 * resolveShootConflicts
 * Called after a payment is verified for a lead. Finds the lead's tentative
 * shoot (if any), marks it 'confirmed', then marks all other tentative shoots
 * that share the same date + room + overlapping time window as 'conflict'.
 *
 * This is NOT an HTTP handler — it is called internally by payment.controllers.
 * It does NOT throw; errors are logged and swallowed so the payment flow is
 * never blocked.
 *
 * @param {string} leadId
 * @param {string} [upsellCrossSellId] - Set when the payment belongs to an upsell entry.
 */
const resolveShootConflicts = async (leadId, upsellCrossSellId = "") => {
    try {
        // Find the winner: the active shoot belonging to this lead/upsell.
        // Editing-only placeholders are not bookings, so they can never win a slot.
        const winnerFilter = { leadId, isEditingOnly: { $ne: true }, bookingStatus: { $in: ['tentative', 'confirmed'] } };
        if (upsellCrossSellId) {
            winnerFilter.upsellCrossSellId = upsellCrossSellId;
        } else {
            // Exclude upsell shoots from the main-lead winner search
            winnerFilter.$or = [
                { upsellCrossSellId: "" },
                { upsellCrossSellId: { $exists: false } }
            ];
        }

        const winner = await Shoot.findOne(winnerFilter);
        if (!winner) return; // No active shoot for this lead — nothing to resolve.

        // Confirm the winner.
        if (winner.bookingStatus !== 'confirmed') {
            winner.bookingStatus = 'confirmed';
            winner.bookingStatusNote = 'Confirmed — payment received first';
            // The hold may predate the proposal, so bring over the options agreed since.
            const sale = upsellCrossSellId
                ? await UpsellCrossSell.findById(upsellCrossSellId)
                : await Client.findOne({ leadId });
            const sets = (sale?.deliverableSets?.length ? sale.deliverableSets : sale?.deliverable_sets) || [];
            const agreed = sets[Math.max(0, winner.deliverableSetIndex || 0) % 100];
            if (agreed?.teleprompter === "Yes") winner.teleprompter = "Yes";
            if (agreed?.bts === "Yes") winner.bts = "Yes";
            const cameras = Number.parseInt(agreed?.camera, 10);
            if (cameras > Number(winner.camera || 0)) winner.camera = String(cameras);
            await winner.save();
        }

        // If the winner has no date/set/time info we cannot run conflict detection.
        if (!winner.shootDate || !winner.setName || !winner.shootStartTime || !winner.shootEndTime) return;

        // Helper: check whether two time windows overlap.
        const toMins = (t) => {
            const [h, m] = (t || '').split(':').map(Number);
            return (h * 60) + (m || 0);
        };
        const overlaps = (s1, e1, s2, e2) => toMins(s1) < toMins(e2) && toMins(s2) < toMins(e1);

        // Find all other active shoots on the same date that could conflict.
        const candidates = await Shoot.find({
            shootDate: winner.shootDate,
            bookingStatus: { $in: ['tentative', 'confirmed'] },
            _id: { $ne: winner._id }
        });

        // Filter out candidates that have ALREADY PAID
        const unpaidCandidates = [];
        for (const c of candidates) {
            let hasPaid = false;
            if (c.upsellCrossSellId) {
                const upsell = await UpsellCrossSell.findById(c.upsellCrossSellId);
                if (upsell && ['payment_done', 'shoot_scheduled', 'shoot_done'].includes(upsell.status)) {
                    hasPaid = true;
                }
            } else {
                const client = await Client.findOne({ leadId: c.leadId });
                if (client && ['Payment Verified', 'Assign Editor'].includes(client.status)) {
                    hasPaid = true;
                }
            }
            if (!hasPaid) {
                unpaidCandidates.push(c);
            }
        }

        const conflicted = unpaidCandidates.filter((c) => {
            // Room/set matching — 'Entire Studio' conflicts with everything.
            const setConflicts =
                c.setName === winner.setName ||
                c.setName === 'Entire Studio' ||
                winner.setName === 'Entire Studio';
            if (!setConflicts) return false;
            return overlaps(
                winner.shootStartTime, winner.shootEndTime,
                c.shootStartTime, c.shootEndTime
            );
        });

        if (conflicted.length > 0) {
            const conflictedIds = conflicted.map((c) => c._id);
            await Shoot.updateMany(
                { _id: { $in: conflictedIds } },
                {
                    $set: {
                        bookingStatus: 'conflict',
                        bookingStatusNote: `Slot taken — ${winner.clientName || 'another client'} confirmed payment first`,
                        deliverableSetIndex: -1
                    }
                }
            );
        }
    } catch (err) {
        // Non-fatal: log and continue. The payment flow must not be blocked.
        console.error('[resolveShootConflicts] Error:', err);
    }
};

export { getShoots, getShootById, createShoot, updateShoot, deleteShoot, rescheduleShoot, resolveShootConflicts };
