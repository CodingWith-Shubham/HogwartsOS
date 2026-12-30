import { Client } from "../models/client.models.js";
import { User } from "../models/user.models.js";
import { sendPushNotification } from "../services/notification.service.js";
import { EditProject, EditingTask } from "../models/editing.models.js";
import { Shoot } from "../models/shoot.models.js";
import { Payment } from "../models/payment.models.js";
import { ApiResponse } from "../utils/api-response.js";
import { ApiError } from "../utils/api-error.js";
import { ClientProfile } from "../models/clientProfile.models.js";
import { MarketingTask } from "../models/marketing.models.js";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";
import { asyncHandler } from "../utils/async-handler.js";
import { isVerifiedPayment } from "../utils/payments.js";
import { phonePattern } from "../services/aisensy.service.js";
import { leadProgress } from "../utils/progress.js";

const getClients = asyncHandler(async (req, res) => {
    const user = req.user;

    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.type) filter.leadType = req.query.type;

    let query = Client.find(filter).sort({ createdAt: -1 });
    if (req.query.limit) query = query.limit(Number(req.query.limit));

    let leads = await query;

    let filteredLeads = leads;

    if (user && (user.role === 'super_admin' || user.role === 'admin' || user.role === 'manager')) {
        // Super admins, admins, and managers see all leads, no filtering required.
        filteredLeads = leads;
    } else if (user && user.role === 'sales') {
        const uname = user.name?.trim().toLowerCase();
        const uemail = user.email?.trim().toLowerCase();
        const uusername = user.username?.trim().toLowerCase();

        filteredLeads = leads.filter(lead => {
            const assigned = (lead.assignedTo || '').trim().toLowerCase();
            return assigned === uname || assigned === uemail || assigned === uusername;
        });
    } else if (user && user.role === 'editor') {
        const userEmail = user.email?.trim().toLowerCase();
        const userName = user.name?.trim().toLowerCase();

        const editorEdits = await EditingTask.find({
            $or: [
                { assignedToEmail: { $regex: new RegExp(`^${userEmail}$`, 'i') } },
                { assignedToName: { $regex: new RegExp(`^${userName}$`, 'i') } }
            ]
        });
        const allowedLeadIds = new Set(editorEdits.map(e => e.leadId));
        filteredLeads = leads.filter(l => l.leadId && allowedLeadIds.has(l.leadId));
    } else if (user && user.role === 'shoot') {
        const userEmail = user.email?.trim().toLowerCase();
        const userName = user.name?.trim().toLowerCase();

        const shoots = await Shoot.find({
            $or: [
                { shootMemberEmail: { $regex: new RegExp(`^${userEmail}$`, 'i') } },
                { shootMemberName: { $regex: new RegExp(`^${userName}$`, 'i') } }
            ]
        });
        const allowedLeadIds = new Set(shoots.map(s => s.leadId));
        filteredLeads = leads.filter(l => l.leadId && allowedLeadIds.has(l.leadId));
    }

    // Attach latest payment status to leads.
    // Payments are already sorted by createdAt DESC so the first payment
    // encountered for each leadId is the most recent one.
    const leadIds = filteredLeads.map(l => l.leadId);
    const payments = await Payment.find({ leadId: { $in: leadIds } }).sort({ createdAt: -1 });
    const paymentMap = new Map();
    // A lead becomes a CLIENT only after its first installment payment is
    // verified by the sales rep. Track which leads have a verified payment.
    const verifiedPaymentLeadIds = new Set();
    payments.forEach(p => {
        // Upsell/cross-sell payments belong to the parallel pipeline — never
        // surface them as the original lead's payment status.
        if (p.upsellCrossSellId) return;
        if (isVerifiedPayment(p)) {
            verifiedPaymentLeadIds.add(p.leadId);
        }
        // Only set if not already set — keeps the most recent payment per lead
        if (!paymentMap.has(p.leadId)) {
            paymentMap.set(p.leadId, p);
        }
    });

    const clientEmails = filteredLeads.map(l => (l.clientEmail || l.email || '').trim().toLowerCase()).filter(Boolean);
    const clientPhones = filteredLeads.map(l => (l.phoneNumber || l.contact || '').trim()).filter(Boolean);
    
    const profiles = await ClientProfile.find({
        $or: [
            { email: { $in: clientEmails } },
            { phone: { $in: clientPhones } }
        ]
    }).select("email phone profileImage").lean();

    const progress = await leadProgress(filteredLeads, payments);

    const result = filteredLeads.map(l => {
        const obj = typeof l.toObject === 'function' ? l.toObject() : { ...l };
        obj.id = l._id.toString();
        obj.payment = paymentMap.get(l.leadId) || null;
        obj.progress = progress.get(l.leadId) || "";
        obj.hasVerifiedPayment = verifiedPaymentLeadIds.has(l.leadId);
        if (obj.deliverable_sets && (!obj.deliverableSets || obj.deliverableSets.length === 0)) {
            obj.deliverableSets = obj.deliverable_sets;
        }

        const lEmail = (l.clientEmail || l.email || '').trim().toLowerCase();
        const lPhone = (l.phoneNumber || l.contact || '').trim();
        const profile = profiles.find(p => 
            (p.email && p.email.toLowerCase() === lEmail) || 
            (p.phone && p.phone === lPhone)
        );
        obj.profileImage = profile ? profile.profileImage : "";

        return obj;
    });

    return res.status(200).json(new ApiResponse(200, { leads: result }, "Clients retrieved successfully"));
});

const createClient = asyncHandler(async (req, res) => {
    const body = req.body;

    // When skipIfDuplicate is true (bulk upload mode) we skip duplicate
    // records silently instead of rejecting the entire request.
    const skipIfDuplicate = body.skipIfDuplicate === true || body.skipIfDuplicate === 'true';

    const phoneNumber = (body.phoneNumber || body.contact || "").trim();
    const clientEmail = (body.clientEmail || body.email || "").trim().toLowerCase();

    const duplicateQuery = { $or: [] };
    const samePhone = phoneNumber ? phonePattern(phoneNumber) : null;
    if (samePhone) duplicateQuery.$or.push({ phoneNumber: { $regex: samePhone } });
    if (clientEmail) duplicateQuery.$or.push({ clientEmail: { $regex: new RegExp(`^${clientEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });

    if (duplicateQuery.$or.length > 0) {
        const existingClient = await Client.findOne(duplicateQuery);
        if (existingClient) {
            if (skipIfDuplicate) {
                // Silently skip — return the existing lead so the frontend can
                // mark the row as "skipped" rather than "error".
                return res.status(200).json(new ApiResponse(200, { lead: existingClient, skipped: true }, `Skipped: duplicate ${samePhone?.test(existingClient.phoneNumber) ? 'phone' : 'email'} (Lead ID: ${existingClient.leadId}).`));
            }
            const matchType = samePhone?.test(existingClient.phoneNumber) ? 'phone number' : 'email address';
            throw new ApiError(409, `A lead with this ${matchType} already exists (Lead ID: ${existingClient.leadId}).`);
        }
    }

    const count = await Client.countDocuments();
    const leadId = body.leadId || `HL-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;

    // Clients added directly from the Clients tab (or imported from the legacy
    // database) are EXISTING clients — they must not appear in the Sales
    // dashboard as new leads, and their status badge reads "Existing Client".
    const isExistingClient = body.isExistingClient === true || body.isExistingClient === "true";

    const client = await Client.create({
        leadId,
        phoneNumber: body.phoneNumber || body.contact || "",
        date: body.date || new Date().toLocaleDateString('en-GB'),
        adRefCode: body.adRefCode || "manual",
        source: body.source || (isExistingClient ? "Existing Client" : "Manual Entry"),
        assignedTo: body.assignedTo || req.user?.name || "",
        name: body.name || "Unknown Client",
        reachoutDone: body.reachoutDone || "Yes",
        servicePitched: body.servicePitched || body.service || "Podcast",
        cost: Number(body.cost || 0),
        status: body.status || (isExistingClient ? "Existing Client" : "New Lead"),
        clientEmail: body.clientEmail || body.email || "",
        isExistingClient,
        proposalSent: isExistingClient ? true : Boolean(body.proposalSent),
        proposalAccepted: isExistingClient ? true : Boolean(body.proposalAccepted),
        proposalSentAt: body.proposalSentAt || new Date().toISOString()
    });

    return res.status(201).json(new ApiResponse(201, { lead: client }, "Client created successfully"));
});

const updateClient = asyncHandler(async (req, res) => {
    const { leadId } = req.params;
    const updateData = req.body;

    // Do not update the main client lead if this update comes from an upsell workflow
    const upsellCrossSellId = updateData.upsellCrossSellId || updateData.upsell_crosssell_id || "";
    if (upsellCrossSellId.trim() !== "") {
        const existing = await Client.findOne({ leadId });
        if (!existing) throw new ApiError(404, "Client not found");
        return res.status(200).json(new ApiResponse(200, { lead: existing }, "Ignored main lead update since this is an upsell payment"));
    }

    const phoneNumber = updateData.phoneNumber || updateData.contact || "";
    const clientEmail = updateData.clientEmail || updateData.email || "";

    const duplicateQuery = { $or: [] };
    if (phoneNumber) duplicateQuery.$or.push({ phoneNumber });
    if (clientEmail) duplicateQuery.$or.push({ clientEmail });

    if (duplicateQuery.$or.length > 0) {
        const existingClient = await Client.findOne({
            $and: [
                { leadId: { $ne: leadId } },
                duplicateQuery
            ]
        });
        if (existingClient) {
            const matchType = existingClient.phoneNumber === phoneNumber ? 'phone number' : 'email address';
            throw new ApiError(409, `Another lead with this ${matchType} already exists (Lead ID: ${existingClient.leadId}).`);
        }
    }

    const updated = await Client.findOneAndUpdate(
        { leadId },
        { $set: updateData },
        { new: true }
    );

    if (!updated) {
        throw new ApiError(404, "Client not found");
    }

    // Notifications
    if (updateData.status === 'Proposal Revoked') {
        const notifyUserIds = [];
        if (updated.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${updated.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${updated.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${updated.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Proposal Revoked',
            message: `The proposal for ${updated.name} has been revoked.`,
            href: '/sales'
        }).catch(console.error);
    }

    if (updateData.status === 'Proposal Accepted' || updateData.proposalAccepted === true) {
        const notifyUserIds = [];
        if (updated.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${updated.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${updated.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${updated.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Proposal Accepted',
            message: `The proposal for ${updated.name} has been accepted!`,
            href: '/sales'
        }).catch(console.error);
    }

    return res.status(200).json(new ApiResponse(200, { lead: updated }, "Client updated successfully"));
});

const getClientByLeadId = asyncHandler(async (req, res) => {
    const { leadId } = req.params;
    const client = await Client.findOne({ leadId });
    
    if (!client) {
        throw new ApiError(404, 'Client not found');
    }
    
    const obj = client.toObject();
    if (obj.deliverable_sets && (!obj.deliverableSets || obj.deliverableSets.length === 0)) {
        obj.deliverableSets = obj.deliverable_sets;
    }
    
    return res.status(200).json(new ApiResponse(200, { leads: [obj] }, 'Client fetched'));
});

const deleteClient = asyncHandler(async (req, res) => {
    // Only manager (master), admin, and super_admin can delete leads
    if (!req.user || !["manager", "admin", "super_admin"].includes(req.user.role)) {
        throw new ApiError(403, "Only managers, admins, or super admins can delete leads");
    }

    const { leadId } = req.params;

    const deleted = await Client.findOneAndDelete({ leadId });

    if (!deleted) {
        throw new ApiError(404, "Client not found");
    }

    try {
        await Promise.all([
            EditProject.deleteMany({ leadId }),
            EditingTask.deleteMany({ leadId }),
            Shoot.deleteMany({ leadId }),
            Payment.deleteMany({ leadId }),
            MarketingTask.deleteMany({ leadId }),
            UpsellCrossSell.deleteMany({ clientLeadId: leadId })
        ]);
    } catch (error) {
        console.error("Error deleting related records for lead:", leadId, error);
    }

    return res.status(200).json(new ApiResponse(200, { lead: deleted }, "Client deleted successfully"));
});

export { getClients, createClient, updateClient, getClientByLeadId, deleteClient };
