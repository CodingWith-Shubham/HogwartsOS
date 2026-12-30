import { Client } from "../models/client.models.js";
import { EditingTask, EditProject } from "../models/editing.models.js";
import { Payment } from "../models/payment.models.js";
import { Shoot } from "../models/shoot.models.js";
import { WhatsappMessage } from "../models/whatsapp.models.js";
import { addDays, dayOf, today } from "../utils/dates.js";
import { isVerifiedPayment } from "../utils/payments.js";
import { canSendReminders, normalizePhone } from "./aisensy.service.js";
import { getConversation, getSettings, sendMessage } from "./whatsapp.service.js";

const WAIT_DAYS = 2;
const GIVE_UP_DAYS = 30;
const CLOSED = /lost|not interested|closed|revoked/i;

const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const rupees = (amount) => `₹${Number(amount).toLocaleString("en-IN")}`;

/** Reminders worth sending now. Each has a key, and one key is only ever sent once. */
export const dueReminders = async (day = today()) => {
    const tomorrow = addDays(day, 1);
    const waiting = (value) => {
        const sent = dayOf(value);
        return sent && sent <= addDays(day, -WAIT_DAYS) && sent >= addDays(day, -GIVE_UP_DAYS);
    };
    const [clients, shoots, payments, tasks, projects] = await Promise.all([
        Client.find({}).select("leadId name phoneNumber status").lean(),
        Shoot.find({ bookingStatus: "confirmed", isEditingOnly: { $ne: true } }).lean(),
        Payment.find({ paymentLinkSentAt: { $nin: ["", null] } }).lean(),
        EditingTask.find({}).select("taskId editId leadId clientName taskLabel taskType status draftSentToClientAt").lean(),
        EditProject.find({}).select("editId leadId clientName serviceType status draftSentToClientAt").lean()
    ]);
    const clientOf = new Map(clients.map((c) => [c.leadId, c]));
    const rows = [];
    const add = (type, key, record, params, text) => {
        const client = clientOf.get(record.leadId);
        const phone = normalizePhone(client?.phoneNumber) || normalizePhone(record.contactNum);
        const name = client?.name || record.clientName || "";
        rows.push({ type, key, phone, name, leadId: record.leadId || "", params: [name || "there", ...params], text: `Hi ${name || "there"}, ${text}` });
    };

    shoots.filter((s) => dayOf(s.shootDate) === tomorrow).forEach((s) => {
        const time = s.shootStartTime || "the agreed time";
        add("shoot", `shoot:${s.shootId || s._id}:${tomorrow}`, s, [longDay(tomorrow), time], `a reminder that your shoot is on ${longDay(tomorrow)} at ${time}.`);
    });
    payments
        .filter((p) => !isVerifiedPayment(p) && !p.screenshotUrl && Number(p.amount) > 0 && waiting(p.paymentLinkSentAt))
        .filter((p) => !CLOSED.test(clientOf.get(p.leadId)?.status || ""))
        .forEach((p) => add("payment", `payment:${p.paymentId || p._id}`, p, [rupees(p.amount)], `your payment of ${rupees(p.amount)} is still due. If you have paid, please send us the screenshot.`));
    const split = new Set(tasks.map((t) => t.editId));
    [...tasks, ...projects.filter((p) => !split.has(p.editId))]
        .filter((t) => t.status === "Draft Sent" && waiting(t.draftSentToClientAt))
        .forEach((t) => {
            const work = t.taskLabel || t.taskType || t.serviceType || "video";
            add("draft", `draft:${t.taskId || t.editId}:${t.draftSentToClientAt}`, t, [work], `your ${work} draft is waiting for your feedback. We sent the review link by email.`);
        });

    const keys = rows.map((r) => r.key);
    const [sent, failed] = await Promise.all([
        WhatsappMessage.find({ reminderKey: { $in: keys } }).distinct("reminderKey"),
        WhatsappMessage.find({ failedReminderKey: { $in: keys } }).select("failedReminderKey error").lean()
    ]);
    const done = new Set(sent);
    const errors = new Map(failed.map((m) => [m.failedReminderKey, m.error]));
    return rows.filter((r) => !done.has(r.key)).map((r) => ({ ...r, error: errors.get(r.key) || (r.phone ? "" : "No phone number") }));
};

/** The unique reminderKey stops two people, or a person and the timer, sending the same one. */
export const sendReminder = async (row, settings, senderName = "Automatic") => {
    const { template, language } = settings.reminders[row.type];
    const conversation = await getConversation(row.phone, row.name);
    return sendMessage({
        conversation,
        text: row.text,
        template: { name: template, language, params: row.params, userName: row.name },
        sender: "reminder",
        senderName,
        reminderKey: row.key
    });
};

export const runAutomaticReminders = async (now = new Date()) => {
    // Only during the day in India.
    const hour = new Date(now.getTime() + 5.5 * 60 * 60 * 1000).getUTCHours();
    if (!canSendReminders() || hour < 10 || hour >= 19) return 0;
    const settings = await getSettings();
    const on = (type) => settings.reminders[type]?.auto && settings.reminders[type]?.template;
    if (!["shoot", "payment", "draft"].some(on)) return 0;
    let count = 0;
    // A reminder that failed once waits for a person instead of being tried over and over.
    for (const row of (await dueReminders(dayOf(now))).filter((r) => on(r.type) && r.phone && !r.error)) {
        try {
            if ((await sendReminder(row, settings)).status === "sent") count += 1;
        } catch (error) {
            if (error?.code !== 11000) console.error("WhatsApp reminder failed:", error.message);
        }
    }
    return count;
};

export const startWhatsappReminders = () => {
    setInterval(() => runAutomaticReminders().catch((error) => console.error("WhatsApp reminders failed:", error.message)), 30 * 60 * 1000).unref();
};
