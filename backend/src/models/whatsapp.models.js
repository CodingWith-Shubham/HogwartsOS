import mongoose, { Schema } from "mongoose";

const conversationSchema = new Schema({
    // Digits with country code, such as 919876543210.
    phone: { type: String, required: true, unique: true },
    name: { type: String, default: "" },
    leadId: { type: String, default: "", index: true },
    // "ai" answers a new enquiry until it hands over. It never goes back from "staff".
    mode: { type: String, enum: ["ai", "staff"], default: "staff" },
    handoverReason: { type: String, default: "" },
    unread: { type: Number, default: 0 },
    lastText: { type: String, default: "" },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastInboundAt: { type: Date, default: null },
    aiReplies: { type: Number, default: 0 },
    // The client message the AI last picked up, so no message is answered twice.
    aiAnsweredId: { type: String, default: "" }
}, { timestamps: true });

const messageSchema = new Schema({
    conversationId: { type: Schema.Types.ObjectId, ref: "WhatsappConversation", required: true, index: true },
    externalId: { type: String },
    direction: { type: String, enum: ["in", "out"], required: true },
    sender: { type: String, enum: ["client", "ai", "staff", "reminder"], required: true },
    senderName: { type: String, default: "" },
    type: { type: String, default: "text" },
    text: { type: String, default: "" },
    mediaId: { type: String, default: "" },
    mediaUrl: { type: String, default: "" },
    status: { type: String, enum: ["received", "sending", "sent", "delivered", "read", "failed", "manual"], default: "received" },
    error: { type: String, default: "" },
    // Set only on a reminder that went out, so each one goes out once.
    reminderKey: { type: String },
    failedReminderKey: { type: String, index: true },
    sentAt: { type: Date, default: Date.now }
}, { timestamps: true });
messageSchema.index({ externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: "string" } } });
messageSchema.index({ reminderKey: 1 }, { unique: true, partialFilterExpression: { reminderKey: { $type: "string" } } });

const reminder = { template: { type: String, default: "" }, language: { type: String, default: "en" }, auto: { type: Boolean, default: false } };

/** One record. Everything that writes to clients by itself starts switched off. */
const settingsSchema = new Schema({
    _id: { type: String, default: "main" },
    aiEnabled: { type: Boolean, default: false },
    // The only facts about the studio the AI may state.
    aiFacts: { type: String, default: "" },
    aiMaxReplies: { type: Number, default: 6, min: 1, max: 30 },
    reminders: { shoot: reminder, payment: reminder, draft: reminder }
}, { timestamps: true });

export const WhatsappConversation = mongoose.model("WhatsappConversation", conversationSchema);
export const WhatsappMessage = mongoose.model("WhatsappMessage", messageSchema);
export const WhatsappSettings = mongoose.model("WhatsappSettings", settingsSchema);
