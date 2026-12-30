import { Payment } from "../models/payment.models.js";
import { Client } from "../models/client.models.js";
import { Shoot } from "../models/shoot.models.js";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";
import { MarketingTask } from "../models/marketing.models.js";
import { ApiResponse } from "../utils/api-response.js";
import { ApiError } from "../utils/api-error.js";
import { asyncHandler } from "../utils/async-handler.js";
import { sendPushNotification } from "../services/notification.service.js";
import { User } from "../models/user.models.js";
import { resolveShootConflicts } from "./shoot.controllers.js";
import { episodeLabelsBySaleId } from "../utils/episode.js";
import { isVerifiedPayment } from "../utils/payments.js";
import { loadOpenExtras } from "../utils/extras.js";
import { isEditingOnlySale } from "../utils/progress.js";

// --- Editing-only bypass ---
// Leads pitched "Only editing" skip the shoot flow entirely. Once their payment
// is verified/completed we auto-create a placeholder shoot record so the project
// surfaces directly in the manager dashboard's "Assign Editor" queue.
const EDITING_ONLY_SERVICE_REGEX = /only[\s-]*editing/i;

const setsOf = (client) =>
    (client.deliverableSets?.length ? client.deliverableSets : client.deliverable_sets) || [];

/** Position of the stand-alone editing package in the proposal, or -1. */
const editingSetIndex = (client) =>
    setsOf(client).findIndex((s) => EDITING_ONLY_SERVICE_REGEX.test(s?.serviceName || ""));

const isEditingOnlyClient = (client) => {
    if (!client) return false;

    // The proposal decides. Editing sold with a recording sits inside the recording's
    // set, and must wait for that footage instead of going to an editor on payment.
    if (setsOf(client).some((s) => s?.serviceName)) return editingSetIndex(client) >= 0;

    const names = [client.serviceNotes, client.servicePitched, ...(client.services || [])]
        .flatMap((value) => String(value || "").split(","))
        .map((name) => name.trim())
        .filter(Boolean);
    return names.some((name) => EDITING_ONLY_SERVICE_REGEX.test(name));
};

const MARKETING_SERVICE_REGEX = /only[\s-]*marketing/i;

const isMarketingClient = (client) => {
    if (!client) return false;

    if (MARKETING_SERVICE_REGEX.test(client.serviceNotes || "") ||
        MARKETING_SERVICE_REGEX.test(client.servicePitched || "")) return true;

    if (client.services && Array.isArray(client.services)) {
        if (client.services.some(s => MARKETING_SERVICE_REGEX.test(s || ''))) return true;
    }

    const sets = client.deliverableSets?.length ? client.deliverableSets : client.deliverable_sets;
    if (sets && Array.isArray(sets)) {
        if (sets.some(s => MARKETING_SERVICE_REGEX.test(s.serviceName || ''))) return true;
    }

    return false;
};

const ensureEditingOnlyShoot = async (client, isUpsell = false) => {
    if (!isEditingOnlyClient(client) && !(isUpsell && isEditingOnlySale(client))) return;

    const leadId = isUpsell ? client.clientLeadId : client.leadId;
    const name = isUpsell ? client.clientName : client.name;
    const phone = isUpsell ? client.clientPhone : client.phoneNumber;
    const email = isUpsell ? client.clientEmail : client.clientEmail;

    // For upsells, the virtual shoot must be isolated via upsellCrossSellId
    const searchFilter = isUpsell 
        ? { upsellCrossSellId: client._id.toString(), isEditingOnly: true } 
        : { leadId: leadId, isEditingOnly: true };

    const existingShoot = await Shoot.findOne(searchFilter);
    if (existingShoot) return; // A virtual shoot already exists

    // For main clients, avoid creating a virtual shoot if a *real* shoot already exists
    // unless editing was sold as its own package next to it.
    if (!isUpsell && editingSetIndex(client) < 0) {
        const anyExistingShoot = await Shoot.findOne({ leadId });
        if (anyExistingShoot) return; 
    }

    const shootId = isUpsell ? `EDITONLY_UPSELL_${client._id.toString()}` : `EDITONLY_${leadId}`;

    await Shoot.create({
        shootId,
        leadId,
        clientName: name || "",
        contactNum: phone || "",
        clientEmailId: email || "",
        shootDate: "",
        shootStartTime: "",
        shootEndTime: "",
        camera: "",
        teleprompter: "No",
        totalHours: "",
        assignedTo: client.assignedTo || "",
        bts: "No",
        shootMemberName: "",
        shootMemberEmail: "",
        dataLink: "",
        // driveLinkUploaded=true surfaces the record in the manager's
        // "Footage Ready for Review" list without any shoot-team involvement.
        driveLinkUploaded: true,
        isEditingOnly: true,
        deliverableSetIndex: Math.max(0, editingSetIndex(client)),
        setName: "",
        upsellCrossSellId: isUpsell ? client._id.toString() : undefined
    });
};

const ensureMarketingTask = async (client, isUpsell = false) => {
    if (!isMarketingClient(client)) return;

    const leadId = isUpsell ? client.clientLeadId : client.leadId;
    const name = isUpsell ? client.clientName : client.name;

    const searchFilter = isUpsell 
        ? { leadId, taskId: { $regex: `MKT_UPSELL_${client._id.toString()}` } }
        : { leadId, taskId: `MKT_${leadId}` };

    const existingTask = await MarketingTask.findOne(searchFilter);
    if (existingTask) return; // A marketing task already exists

    let months = "", posts = "", socialMediaHandles = "", marketingNotes = "";
    
    // Fallback logic for extraction from deliverable sets
    const sets = client.deliverableSets?.length ? client.deliverableSets : client.deliverable_sets;
    if (sets && Array.isArray(sets)) {
        const mktSet = sets.find(s => s.serviceName?.toLowerCase() === 'only marketing');
        if (mktSet) {
            months = mktSet.months || "";
            posts = mktSet.posts || "";
            socialMediaHandles = mktSet.socialMediaHandles || mktSet.social_media_handles || "";
            marketingNotes = mktSet.marketingNotes || mktSet.marketing_notes || "";
        }
    }

    await MarketingTask.create({
        taskId: isUpsell ? `MKT_UPSELL_${client._id.toString()}` : `MKT_${leadId}`,
        leadId,
        clientName: name || "",
        status: "Unassigned",
        months,
        posts,
        socialMediaHandles,
        marketingNotes
    });
};

const getPayments = asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.leadId) filter.leadId = req.query.leadId;
    if (req.query.paymentId) filter.paymentId = req.query.paymentId;
    // Upsell/cross-sell scoping:
    // - ?upsellCrossSellId=<entryId> → payments for one specific upsell entry
    // - ?upsell=1                    → every payment tagged to an upsell entry
    // - ?excludeUpsell=1             → only regular lead-pipeline payments
    const upsellCrossSellId = String(req.query.upsellCrossSellId || req.query.upsell_crosssell_id || "").trim();
    if (upsellCrossSellId) {
        filter.upsellCrossSellId = upsellCrossSellId;
    } else if (req.query.upsell === "1" || req.query.upsell === "true") {
        filter.upsellCrossSellId = { $ne: "" };
    } else if (req.query.excludeUpsell === "1" || req.query.excludeUpsell === "true" || req.query.exclude_upsell === "1" || req.query.exclude_upsell === "true") {
        filter.$or = [
            { upsellCrossSellId: "" },
            { upsellCrossSellId: { $exists: false } }
        ];
    }
    
    const payments = await Payment.find(filter).sort({ createdAt: -1 });
    const episodeLabels = await episodeLabelsBySaleId(payments.map(p => p.upsellCrossSellId));
    const formatted = payments.map(p => {
        const obj = p.toObject();
        obj.id = p._id.toString();
        obj.episodeLabel = episodeLabels.get(p.upsellCrossSellId) || "";
        return obj;
    });
    // Extras asked for and not paid yet, kept apart so nobody mistakes them for a payment.
    const openExtras = req.query.paymentId ? [] : await loadOpenExtras(req.query.leadId ? { leadId: req.query.leadId } : {});
    return res.status(200).json(new ApiResponse(200, { payments: formatted, openExtras }, "Payments retrieved successfully"));
});

const createPayment = asyncHandler(async (req, res) => {
    const body = req.body;
    if (!body.leadId || !body.amount) {
        throw new ApiError(400, "Lead ID and amount are required");
    }

    const paymentId = body.paymentId || `PAY_${Date.now()}`;
    const payment = await Payment.create({
        paymentId,
        leadId: body.leadId,
        clientName: body.clientName || "",
        amount: Number(body.amount),
        paymentLinkSent: Boolean(body.paymentLinkSent),
        paymentLinkSentAt: body.paymentLinkSentAt || new Date().toISOString(),
        screenshotUrl: body.screenshotUrl || "",
        utrNumber: body.utrNumber || "Not provided",
        // Default to "Link Sent" — do NOT default to "Payment Verified".
        // Verification only happens when the salesperson explicitly verifies via the dashboard.
        paymentStatus: body.paymentStatus || "Link Sent",
        verifiedBy: body.verifiedBy || "",
        // Only set verifiedAt when an actual verification status is provided
        verifiedAt: body.verifiedBy ? (body.verifiedAt || new Date().toISOString()) : "",
        totalCost: Number(body.totalCost || 0),
        remainingAmount: Number(body.remainingAmount || 0),
        paymentCompleted: Boolean(body.paymentCompleted),
        installmentNumber: body.installmentNumber || "1",
        installmentLabel: body.installmentLabel || "Advance",
        paymentMode: body.paymentMode || "Online",
        amountPaidSoFar: Number(body.amountPaidSoFar || 0),
        // Forwarded by n8n when the payment link was sent from the
        // upsell/cross-sell pipeline (accepts snake_case too).
        upsellCrossSellId: String(body.upsellCrossSellId || body.upsell_crosssell_id || "").trim()
    });

    // Only update client status for cash payments (immediately verified) or
    // a payment that arrives already verified — NOT for online payment link creation.
    // paymentCompleted only says the link is for the full amount, not that it was paid.
    // Online payments remain "Payment Link Sent" until screenshot is uploaded.
    if (isVerifiedPayment(payment)) {
        const status = payment.paymentCompleted ? "Payment Completed" : "Payment Verified";
        if (payment.upsellCrossSellId) {
            // Upsell/cross-sell cash payment: advance the upsell entry, never the lead.
            const upsellEntry = await UpsellCrossSell.findById(payment.upsellCrossSellId);
            if (upsellEntry && ["initiated", "proposal_sent", "payment_sent"].includes(upsellEntry.status)) {
                upsellEntry.status = "payment_done";
                await upsellEntry.save();
                
                await ensureEditingOnlyShoot(upsellEntry, true);
                await ensureMarketingTask(upsellEntry, true);
            }
        } else {
            const client = await Client.findOneAndUpdate(
                { leadId: body.leadId },
                { $set: { status } }
            );
            // Editing-only projects bypass shoot scheduling and go straight to editor assignment
            await ensureEditingOnlyShoot(client);
            // Trigger marketing task creation if applicable
            await ensureMarketingTask(client);
        }
    }

    return res.status(201).json(new ApiResponse(201, { payment }, "Payment created successfully"));
});

const verifyPayment = asyncHandler(async (req, res) => {
    const { paymentId } = req.params;
    const body = req.body;

    // Determine the status to set
    let newPaymentStatus = body.paymentStatus;
    
    // Safety override: if n8n is sending a screenshot upload, force it to 'Screenshot Received' 
    // to prevent accidental auto-verification if the n8n workflow is misconfigured to send 'Payment Verified'
    if (req.user?._id === 'n8n-system') {
        if (body.screenshotUrl) {
            newPaymentStatus = "Screenshot Received";
            body.verifiedBy = ""; // Clear out any accidental verifier name
        }
        
        // Anti-Gmail-Prefetch logic removed by user request. 
        // Be warned: Gmail may auto-click the verification link when it scans emails!
        // if (newPaymentStatus === "Payment Verified") {
        //     const existing = await Payment.findOne({ paymentId });
        //     return res.status(200).json(new ApiResponse(200, { payment: existing }, "Ignored n8n auto-verify to prevent Gmail prefetch bug"));
        // }
    } else if (!newPaymentStatus) {
        if (body.screenshotUrl) {
            newPaymentStatus = "Screenshot Received";
        } else {
            newPaymentStatus = "Payment Verified"; // fallback for legacy behavior
        }
    }

    // A person can only verify a payment that has proof attached. n8n keeps its own flow.
    if (newPaymentStatus === "Payment Verified" && req.user?._id !== "n8n-system") {
        const existing = await Payment.findOne({ paymentId });
        if (!existing) throw new ApiError(404, "Payment record not found");
        if (!existing.screenshotUrl && !body.screenshotUrl && existing.paymentMode !== "Cash") {
            throw new ApiError(400, "Upload the payment screenshot before verifying this payment");
        }
    }

    const updateFields = {
        paymentStatus: newPaymentStatus,
        // Only set verified fields if it's actually being verified, not just receiving a screenshot
        ...(newPaymentStatus === "Payment Verified" && {
            verifiedBy: body.verifiedBy || req.user?.name || "System",
            verifiedAt: body.verifiedAt || new Date().toISOString(),
        })
    };

    // Persist screenshot URL if provided (set by n8n when client uploads)
    if (body.screenshotUrl) {
        updateFields.screenshotUrl = body.screenshotUrl;
    }

    // Persist UTR / transaction reference number if provided
    if (body.utrNumber) {
        updateFields.utrNumber = body.utrNumber;
    }

    // Update running payment totals if the n8n confirm workflow provides them
    if (body.amountPaidSoFar !== undefined) {
        updateFields.amountPaidSoFar = Number(body.amountPaidSoFar);
    }
    if (body.remainingAmount !== undefined) {
        updateFields.remainingAmount = Number(body.remainingAmount);
    }
    if (body.paymentCompleted !== undefined) {
        updateFields.paymentCompleted = Boolean(body.paymentCompleted);
    }

    const payment = await Payment.findOneAndUpdate(
        { paymentId },
        { $set: updateFields },
        { new: true }
    );

    if (!payment) {
        throw new ApiError(404, "Payment record not found");
    }

    // Also update the Client status so the pipeline reflects the current state
    let clientStatus;
    if (newPaymentStatus === "Screenshot Received" || newPaymentStatus === "Screenshot Uploaded") {
        clientStatus = "Payment Under Review";
        const client = await Client.findOne({ leadId: payment.leadId });
        const notifyUserIds = [];
        if (client && client.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${client.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${client.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${client.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Payment needs verification',
            message: `A payment screenshot has been uploaded.`,
            href: '/manager'
        }).catch(console.error);
    } else if (newPaymentStatus === "Payment Verified") {
        clientStatus = payment.paymentCompleted ? "Payment Completed" : "Payment Verified";
    } else if (isVerifiedPayment(payment)) {
        clientStatus = "Payment Completed";
    }

    if (clientStatus) {
        if (payment.upsellCrossSellId) {
            // Upsell/cross-sell payment: advance the parallel pipeline entry —
            // the original Client/Lead record is NEVER touched.
            const upsellEntry = await UpsellCrossSell.findById(payment.upsellCrossSellId);
            if (
                upsellEntry &&
                (clientStatus === "Payment Verified" || clientStatus === "Payment Completed") &&
                ["initiated", "proposal_sent", "payment_sent"].includes(upsellEntry.status)
            ) {
                // Mirrors the lead flow: verification marks the upsell deal paid.
                // Editing-only entries and marketing tasks are auto-created for the manager.
                upsellEntry.status = "payment_done";
                await upsellEntry.save();
                
                await ensureEditingOnlyShoot(upsellEntry, true);
                await ensureMarketingTask(upsellEntry, true);

                // ── Tentative Booking Resolution (upsell) ───────────────────────
                // Confirm the winning tentative shoot for this upsell entry and
                // mark competing tentative slots as conflict. Fire-and-forget.
                if (clientStatus === "Payment Verified" || clientStatus === "Payment Completed") {
                    resolveShootConflicts(payment.leadId, payment.upsellCrossSellId).catch(console.error);
                }
            }
        } else {
            const client = await Client.findOneAndUpdate(
                { leadId: payment.leadId },
                { $set: { status: clientStatus } }
            );
            if (clientStatus === "Payment Verified" || clientStatus === "Payment Completed") {
                // Editing-only projects bypass the shoot flow and go straight to editor assignment
                await ensureEditingOnlyShoot(client);
                // Trigger marketing task creation if applicable
                await ensureMarketingTask(client);

                // ── Tentative Booking Resolution (main lead) ─────────────────
                // Confirm the winning tentative shoot for this lead and mark
                // competing tentative slots for the same room+time as conflict.
                // Fire-and-forget — the payment response is not delayed.
                resolveShootConflicts(payment.leadId, "").catch(console.error);
            }
        }
    }

    return res.status(200).json(new ApiResponse(200, { payment }, "Payment updated successfully"));
});

import path from "path";
import fs from "fs";

const uploadsDir = path.resolve("uploads", "payment-screenshots");
fs.mkdirSync(uploadsDir, { recursive: true });

const uploadPaymentScreenshot = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new ApiError(400, "No file uploaded");
  }
  
  const fileUrl = `/api/v1/payments/screenshots/${req.file.filename}`;
  
  return res.status(200).json(
    new ApiResponse(200, { 
      url: fileUrl, 
      filename: req.file.originalname,
      size: req.file.size
    }, "Screenshot uploaded successfully")
  );
});

const getPaymentScreenshot = asyncHandler(async (req, res) => {
  const filePath = path.resolve(uploadsDir, path.basename(req.params.filename));
  
  if (!fs.existsSync(filePath)) {
    throw new ApiError(404, "Screenshot not found");
  }
  
  res.sendFile(filePath);
});

export { getPayments, createPayment, verifyPayment, uploadPaymentScreenshot, getPaymentScreenshot };
