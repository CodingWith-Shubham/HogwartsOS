import { Client } from "../models/client.models.js";
import { User } from "../models/user.models.js";
import { WhatsappConversation, WhatsappMessage, WhatsappSettings } from "../models/whatsapp.models.js";
import { sendPushNotification } from "./notification.service.js";
import { normalizePhone, sendTemplate, sendText } from "./aisensy.service.js";
import { draftReply } from "./whatsappAi.service.js";

const WINDOW_MS = 24 * 60 * 60 * 1000;
// People often send a thought in several messages. Answer them together.
const AI_WAIT_MS = 6000;

export const getSettings = async () =>
    (await WhatsappSettings.findById("main")) ||
    (await WhatsappSettings.findOneAndUpdate({ _id: "main" }, {}, { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }));

export const canSendText = (conversation) =>
    Boolean(conversation.lastInboundAt) && Date.now() - new Date(conversation.lastInboundAt).getTime() < WINDOW_MS;

const findClient = async (phone) => {
    // Numbers are saved in many formats, so compare them after tidying.
    const clients = await Client.find({ phoneNumber: { $ne: "" } }).select("leadId name phoneNumber isExistingClient proposalSent proposalAccepted").lean();
    return clients.find((c) => normalizePhone(c.phoneNumber) === phone) || null;
};

export const getConversation = async (phone, name = "", { inbound = false } = {}) => {
    const existing = await WhatsappConversation.findOne({ phone });
    if (existing) {
        if (!existing.leadId) {
            const client = await findClient(phone);
            if (client) {
                existing.leadId = client.leadId;
                await existing.save();
            }
        }
        return existing;
    }
    const [client, settings] = await Promise.all([findClient(phone), getSettings()]);
    // Someone who has a proposal is already talking to a colleague.
    const isKnown = [client?.isExistingClient, client?.proposalSent, client?.proposalAccepted].some((v) => String(v).toLowerCase() === "true");
    try {
        return await WhatsappConversation.create({
            phone,
            name: client?.name || name,
            leadId: client?.leadId || "",
            // The message that opens it sets the real time.
            ...(inbound ? { lastMessageAt: new Date(0) } : {}),
            // The AI only takes the first conversation of a new enquiry.
            mode: inbound && settings.aiEnabled && settings.aiFacts.trim() && !isKnown ? "ai" : "staff"
        });
    } catch (error) {
        if (error?.code !== 11000) throw error;
        return WhatsappConversation.findOne({ phone });
    }
};

const preview = (m) => m.text || { image: "Photo", video: "Video", audio: "Voice message", document: "File", sticker: "Sticker", location: "Location" }[m.type] || "Message";

const notifyStaff = async (conversation, message) => {
    const client = conversation.leadId ? await Client.findOne({ leadId: conversation.leadId }).select("assignedTo").lean() : null;
    const assigned = String(client?.assignedTo || "").trim().toLowerCase();
    const users = assigned ? await User.find({}).select("name email username").lean() : [];
    const owner = users.find((u) => [u.name, u.email, u.username].some((v) => String(v || "").toLowerCase() === assigned));
    await sendPushNotification(owner ? { userIds: [owner._id] } : { roles: ["manager", "super_admin"] }, {
        title: `WhatsApp from ${conversation.name || `+${conversation.phone}`}`,
        message,
        href: `/whatsapp?open=${conversation._id}`
    });
};

/**
 * Sends one message and keeps it in the conversation, also when it fails, so staff can
 * see it and send it another way.
 */
export const sendMessage = async ({ conversation, text, template, sender, senderName = "", reminderKey }) => {
    const message = await WhatsappMessage.create({
        conversationId: conversation._id,
        direction: "out",
        sender,
        senderName,
        type: template ? "template" : "text",
        text,
        status: "sending",
        ...(reminderKey ? { reminderKey } : {})
    });
    try {
        const externalId = template ? await sendTemplate(conversation.phone, template) : await sendText(conversation.phone, text);
        if (externalId) message.externalId = externalId;
        message.status = "sent";
    } catch (error) {
        message.status = "failed";
        message.error = error.message || "Not sent";
        if (reminderKey) {
            message.failedReminderKey = reminderKey;
            message.reminderKey = undefined;
        }
    }
    await message.save();
    if (message.status === "sent") {
        await WhatsappConversation.updateOne({ _id: conversation._id }, { $set: { lastText: text, lastMessageAt: new Date() } });
    }
    return message;
};

const handOver = async (conversation, reason) => {
    await WhatsappConversation.updateOne({ _id: conversation._id, mode: "ai" }, { $set: { mode: "staff", handoverReason: reason } });
    await notifyStaff(conversation, reason || "Ready for a colleague");
};

/** Answers a client message, unless staff took over or a newer message came in. */
export const answerWithAi = async (conversationId, messageId, draft = draftReply) => {
    const isStillOurs = async () => {
        const newest = await WhatsappMessage.findOne({ conversationId, direction: "in" }).sort({ sentAt: -1, _id: -1 }).select("_id").lean();
        return String(newest?._id) === String(messageId) && WhatsappConversation.exists({ _id: conversationId, mode: "ai" });
    };
    if (!(await isStillOurs())) return;
    const conversation = await WhatsappConversation.findOneAndUpdate(
        { _id: conversationId, mode: "ai", aiAnsweredId: { $ne: String(messageId) } },
        { $set: { aiAnsweredId: String(messageId) } },
        { returnDocument: "after" }
    );
    if (!conversation) return;

    const settings = await getSettings();
    if (!settings.aiEnabled) return handOver(conversation, "AI replies were switched off");
    if (conversation.aiReplies >= settings.aiMaxReplies) return handOver(conversation, "The AI reached its reply limit");

    let answer;
    try {
        const history = await WhatsappMessage.find({ conversationId, status: { $ne: "failed" } }).sort({ sentAt: 1, _id: 1 }).lean();
        answer = await draft({ history, facts: settings.aiFacts });
    } catch (error) {
        console.error("WhatsApp AI reply failed:", error.message);
        return handOver(conversation, "The AI could not answer");
    }
    // Staff may have stepped in, or the client may have written more, while it was thinking.
    if (!(await isStillOurs())) return;

    if (answer.reply) {
        const sent = await sendMessage({ conversation, text: answer.reply, sender: "ai", senderName: "AI assistant" });
        if (sent.status === "failed") return handOver(conversation, "The AI reply was not delivered");
        await WhatsappConversation.updateOne({ _id: conversationId }, { $inc: { aiReplies: 1 }, ...(answer.handOver ? {} : { $set: { unread: 0 } }) });
    }
    if (answer.handOver) await handOver(conversation, answer.reason || "Ready for a colleague");
};

/** Stores one incoming message. Safe to call again with the same one: AiSensy can deliver twice. */
export const receiveMessage = async (incoming, { aiWaitMs = AI_WAIT_MS } = {}) => {
    if (await WhatsappMessage.exists({ externalId: incoming.externalId })) return null;
    const fromClient = incoming.from === "client";
    const conversation = await getConversation(incoming.phone, incoming.name, { inbound: fromClient });
    let message;
    try {
        message = await WhatsappMessage.create({
            conversationId: conversation._id,
            externalId: incoming.externalId,
            direction: fromClient ? "in" : "out",
            sender: fromClient ? "client" : "staff",
            senderName: fromClient ? incoming.name : "AiSensy",
            type: incoming.type,
            text: incoming.text,
            mediaId: incoming.mediaId,
            mediaUrl: incoming.mediaUrl,
            status: fromClient ? "received" : "sent",
            sentAt: incoming.at
        });
    } catch (error) {
        if (error?.code === 11000) return null;
        throw error;
    }
    const updated = await WhatsappConversation.findByIdAndUpdate(conversation._id, {
        $set: {
            lastText: preview(incoming),
            ...(fromClient ? {} : { mode: "staff", unread: 0 }),
            ...(!conversation.name && incoming.name ? { name: incoming.name } : {})
        },
        $max: { lastMessageAt: incoming.at, ...(fromClient ? { lastInboundAt: incoming.at } : {}) },
        ...(fromClient ? { $inc: { unread: 1 } } : {})
    }, { returnDocument: "after" });

    if (!fromClient) return message;
    if (updated.mode !== "ai") {
        notifyStaff(updated, preview(incoming)).catch(console.error);
    } else if (incoming.type !== "text" || !incoming.text) {
        handOver(updated, `Sent a ${incoming.type} the AI cannot read`).catch(console.error);
    } else {
        setTimeout(() => answerWithAi(updated._id, message._id).catch(console.error), aiWaitMs);
    }
    return message;
};

const RANK = ["sending", "sent", "delivered", "read"];

/** Status updates can arrive late or out of order, so a message only moves forward. */
export const applyStatus = async ({ externalIds, status, error }) => {
    if (status === "failed") {
        const message = await WhatsappMessage.findOne({ externalId: { $in: externalIds }, status: { $in: ["sending", "sent"] } });
        if (!message) return;
        message.status = "failed";
        message.error = error || "WhatsApp could not deliver it";
        if (message.reminderKey) {
            message.failedReminderKey = message.reminderKey;
            message.reminderKey = undefined;
        }
        await message.save();
        return;
    }
    await WhatsappMessage.updateOne(
        { externalId: { $in: externalIds }, status: { $in: RANK.slice(0, RANK.indexOf(status)) } },
        { $set: { status } }
    );
};
