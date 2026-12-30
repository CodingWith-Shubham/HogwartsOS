import mongoose from "mongoose";
import { Client } from "../models/client.models.js";
import { WhatsappConversation, WhatsappMessage } from "../models/whatsapp.models.js";
import { canSendReminders, getMedia, isConnected, isSignatureValid, listTemplates, normalizePhone, parseWebhook, usesCampaigns } from "../services/aisensy.service.js";
import { applyStatus, canSendText, getConversation, getSettings, receiveMessage, sendMessage } from "../services/whatsapp.service.js";
import { composeEdited, dueReminders, sendReminder, WORDING } from "../services/whatsappReminders.service.js";
import { ApiError } from "../utils/api-error.js";
import { ApiResponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";

const same = (a, b) => Boolean(a) && String(a).trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** Sales see their own clients and numbers nobody owns yet. Managers see everything. */
const canSee = (user, client) =>
    user.role !== "sales" || !client?.assignedTo || [user.name, user.email, user.username].some((v) => same(v, client.assignedTo));

const findConversation = async (req) => {
    const conversation = mongoose.isValidObjectId(req.params.id) ? await WhatsappConversation.findById(req.params.id) : null;
    if (!conversation) throw new ApiError(404, "Conversation not found");
    const client = conversation.leadId ? await Client.findOne({ leadId: conversation.leadId }).select("leadId name assignedTo status").lean() : null;
    if (!canSee(req.user, client)) throw new ApiError(403, "This client belongs to a colleague");
    return { conversation, client };
};

const present = (conversation, client) => ({
    ...(conversation.toObject ? conversation.toObject() : conversation),
    name: client?.name || conversation.name,
    clientStatus: client?.status || "",
    assignedTo: client?.assignedTo || "",
    canSendText: canSendText(conversation)
});

export const webhook = asyncHandler(async (req, res) => {
    const secret = process.env.AISENSY_WEBHOOK_SECRET;
    if (!secret) throw new ApiError(503, "WhatsApp webhook is not set up");
    if (!isSignatureValid(req.rawBody, req.get("x-aisensy-signature"), secret)) throw new ApiError(401, "Invalid signature");
    // Stored before answering, so AiSensy tries again if saving fails.
    const { messages, statuses } = parseWebhook(req.body);
    for (const message of messages) await receiveMessage(message);
    for (const status of statuses) await applyStatus(status);
    return res.status(200).json({ success: true });
});

export const listConversations = asyncHandler(async (req, res) => {
    const conversations = await WhatsappConversation.find({}).sort({ lastMessageAt: -1 }).limit(500).lean();
    const clients = await Client.find({ leadId: { $in: conversations.map((c) => c.leadId).filter(Boolean) } }).select("leadId name assignedTo status").lean();
    const clientOf = new Map(clients.map((c) => [c.leadId, c]));
    return res.status(200).json(new ApiResponse(200, {
        connected: isConnected(),
        campaigns: usesCampaigns(),
        conversations: conversations.filter((c) => canSee(req.user, clientOf.get(c.leadId))).map((c) => present(c, clientOf.get(c.leadId)))
    }, "Conversations retrieved"));
});

export const getMessages = asyncHandler(async (req, res) => {
    const { conversation, client } = await findConversation(req);
    const messages = await WhatsappMessage.find({ conversationId: conversation._id }).sort({ sentAt: -1, _id: -1 }).limit(300).lean();
    return res.status(200).json(new ApiResponse(200, { conversation: present(conversation, client), messages: messages.reverse() }, "Messages retrieved"));
});

export const markRead = asyncHandler(async (req, res) => {
    const { conversation } = await findConversation(req);
    await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { unread: 0 } });
    return res.status(200).json(new ApiResponse(200, {}, "Marked as read"));
});

/** Stops the AI. Also happens by itself when someone replies. */
export const takeOver = asyncHandler(async (req, res) => {
    const { conversation } = await findConversation(req);
    await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { mode: "staff", handoverReason: `${req.user.name || "A colleague"} took over` } });
    return res.status(200).json(new ApiResponse(200, {}, "You have the conversation"));
});

export const linkClient = asyncHandler(async (req, res) => {
    const { conversation } = await findConversation(req);
    const client = await Client.findOne({ leadId: String(req.body.leadId || "") }).select("leadId name assignedTo").lean();
    if (!client || !canSee(req.user, client)) throw new ApiError(404, "Client not found");
    await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { leadId: client.leadId } });
    return res.status(200).json(new ApiResponse(200, {}, "Linked"));
});

export const reply = asyncHandler(async (req, res) => {
    if (!isConnected()) throw new ApiError(503, "WhatsApp is not connected yet");
    const { conversation } = await findConversation(req);
    const { template } = req.body;
    let message;
    if (template?.name) {
        const found = (await listTemplates()).find((t) => t.name === template.name);
        if (!found) throw new ApiError(400, "That template is not approved");
        const params = (Array.isArray(template.params) ? template.params : []).map((p) => String(p).trim());
        if (params.length !== found.params || params.some((p) => !p)) throw new ApiError(400, "Fill in every blank of the template");
        const text = found.text.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? "");
        await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { mode: "staff" } });
        message = await sendMessage({ conversation, text, template: { name: found.name, language: found.language, params }, sender: "staff", senderName: req.user.name });
    } else {
        const text = String(req.body.text || "").trim();
        if (!text) throw new ApiError(400, "Write a message first");
        if (text.length > 4096) throw new ApiError(400, "WhatsApp allows up to 4096 characters");
        if (!canSendText(conversation)) throw new ApiError(409, "It is over 24 hours since they wrote. WhatsApp only allows an approved template now.");
        await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { mode: "staff" } });
        message = await sendMessage({ conversation, text, sender: "staff", senderName: req.user.name });
    }
    if (message.status === "failed") throw new ApiError(502, message.error);
    await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { unread: 0 } });
    return res.status(201).json(new ApiResponse(201, { message }, "Sent"));
});

const SAFE_MEDIA = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|3gpp)|audio\/[\w.+-]+|application\/pdf)/;

export const media = asyncHandler(async (req, res) => {
    const message = mongoose.isValidObjectId(req.params.id) ? await WhatsappMessage.findById(req.params.id).lean() : null;
    if (!message?.mediaId) throw new ApiError(404, "File not found");
    req.params.id = String(message.conversationId);
    await findConversation(req);
    const file = await getMedia(message.mediaId);
    const type = file.headers.get("content-type") || "";
    res.set({
        "Content-Type": SAFE_MEDIA.test(type) ? type : "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
        ...(SAFE_MEDIA.test(type) ? {} : { "Content-Disposition": "attachment" })
    });
    return res.send(Buffer.from(await file.arrayBuffer()));
});

export const templates = asyncHandler(async (_req, res) => {
    const rows = isConnected() ? await listTemplates() : [];
    // Media templates need a file as well, which this inbox does not send.
    return res.status(200).json(new ApiResponse(200, { templates: rows.filter((t) => t.type === "TEXT") }, "Templates retrieved"));
});

export const readSettings = asyncHandler(async (_req, res) =>
    res.status(200).json(new ApiResponse(200, {
        settings: await getSettings(),
        connected: isConnected(),
        campaigns: usesCampaigns(),
        webhookReady: Boolean(process.env.AISENSY_WEBHOOK_SECRET),
        aiReady: Boolean(process.env.ANTHROPIC_API_KEY)
    }, "Settings retrieved"))
);

export const updateSettings = asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const { aiEnabled, aiFacts, aiMaxReplies, reminders = {} } = req.body;
    if (typeof aiFacts === "string") settings.aiFacts = aiFacts.slice(0, 20000);
    if (aiMaxReplies !== undefined) settings.aiMaxReplies = Math.min(30, Math.max(1, Math.round(Number(aiMaxReplies)) || 6));
    if (aiEnabled !== undefined) settings.aiEnabled = aiEnabled === true;
    if (settings.aiEnabled && !settings.aiFacts.trim()) throw new ApiError(400, "Add what the AI may tell people before switching it on");
    if (settings.aiEnabled && !process.env.ANTHROPIC_API_KEY) throw new ApiError(400, "Add the Claude API key on the server before switching on AI replies");
    for (const type of ["shoot", "payment", "draft"]) {
        const next = reminders[type];
        if (!next) continue;
        const template = String(next.template || "").trim();
        if (next.auto && !template) throw new ApiError(400, usesCampaigns() ? "Add the campaign name before sending reminders automatically" : "Choose a template before sending reminders automatically");
        settings.set(`reminders.${type}`, { template, language: String(next.language || "en"), auto: next.auto === true });
    }
    await settings.save();
    return res.status(200).json(new ApiResponse(200, { settings }, "Settings saved"));
});

const remindersFor = async (user) => {
    const rows = await dueReminders();
    if (user.role !== "sales") return rows;
    const clients = await Client.find({ leadId: { $in: rows.map((r) => r.leadId) } }).select("leadId assignedTo").lean();
    const clientOf = new Map(clients.map((c) => [c.leadId, c]));
    return rows.filter((r) => canSee(user, clientOf.get(r.leadId)));
};

export const listReminders = asyncHandler(async (req, res) => {
    const [rows, settings] = await Promise.all([remindersFor(req.user), getSettings()]);
    const ready = Object.fromEntries(Object.keys(WORDING).map((type) => [type, canSendReminders() && Boolean(settings.reminders[type]?.template)]));
    return res.status(200).json(new ApiResponse(200, {
        reminders: rows.map((r) => ({ ...r, canSend: ready[r.type] && Boolean(r.phone) })),
        ready,
        wording: WORDING
    }, "Reminders retrieved"));
});

const deliver = async (row, user) => {
    const settings = await getSettings();
    if (!canSendReminders()) throw new ApiError(503, "WhatsApp is not connected yet");
    if (!settings.reminders[row.type].template) throw new ApiError(400, usesCampaigns() ? "Add the campaign name for this reminder in Setup first" : "Choose a template for this reminder in Setup first");
    try {
        const message = await sendReminder(row, settings, user.name);
        if (message.status === "failed") throw new ApiError(502, message.error);
    } catch (error) {
        if (error?.code === 11000) throw new ApiError(409, "A colleague just sent this reminder");
        throw error;
    }
};

/** Body: { key, manual, fields }. `manual` records one sent from a phone instead. `fields` are details changed by staff. */
export const actOnReminder = asyncHandler(async (req, res) => {
    const { key, manual, fields } = req.body;
    const due = (await remindersFor(req.user)).find((r) => r.key === key);
    if (!due) throw new ApiError(404, "This reminder was already sent or is no longer due");
    if (!due.phone) throw new ApiError(400, "This client has no phone number");
    const row = fields ? { ...due, ...composeEdited(due.type, fields) } : due;
    if (!manual) {
        await deliver(row, req.user);
        return res.status(200).json(new ApiResponse(200, {}, "Done"));
    }
    try {
        const conversation = await getConversation(row.phone, row.name);
        await WhatsappMessage.create({
            conversationId: conversation._id, direction: "out", sender: "staff", senderName: req.user.name,
            text: row.text, status: "manual", reminderKey: row.key
        });
    } catch (error) {
        if (error?.code === 11000) throw new ApiError(409, "A colleague just sent this reminder");
        throw error;
    }
    return res.status(200).json(new ApiResponse(200, {}, "Done"));
});

const REPEAT_MS = 10 * 60 * 1000;

/** A reminder to any client, due or not. Body: { leadId, type, fields }. */
export const remindClient = asyncHandler(async (req, res) => {
    const { type, fields } = req.body;
    const client = await Client.findOne({ leadId: String(req.body.leadId || "") }).select("leadId name phoneNumber assignedTo").lean();
    if (!client) throw new ApiError(404, "Client not found");
    if (!canSee(req.user, client)) throw new ApiError(403, "This client belongs to a colleague");
    const { params, text } = composeEdited(type, fields);
    const phone = normalizePhone(client.phoneNumber);
    if (!phone) throw new ApiError(400, "Add a phone number to this client first");

    const conversation = await getConversation(phone, client.name);
    const justSent = await WhatsappMessage.exists({
        conversationId: conversation._id, direction: "out", text, status: { $ne: "failed" }, sentAt: { $gte: new Date(Date.now() - REPEAT_MS) }
    });
    if (justSent) throw new ApiError(409, "This exact reminder went out a few minutes ago");

    // When it stands in for a listed one, that one leaves the list and is not sent again by the timer.
    const due = (await dueReminders()).filter((r) => r.leadId === client.leadId && r.type === type);
    const listed = due.find((r) => r.params[1] === params[1]) || (type === "payment" ? due[0] : undefined);
    await deliver({ type, phone, name: client.name, params, text, key: listed?.key }, req.user);
    return res.status(200).json(new ApiResponse(200, {}, "Done"));
});
