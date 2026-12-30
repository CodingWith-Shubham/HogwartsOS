import { EditingTask, EditProject } from "../models/editing.models.js";
import { Payment } from "../models/payment.models.js";
import { Shoot } from "../models/shoot.models.js";
import { dayOf } from "./dates.js";
import { isVerifiedPayment } from "./payments.js";

const lower = (value) => String(value || "").trim().toLowerCase();
const isYes = (value) => ["yes", "true"].includes(lower(value));

/** Priced and sent to the client, but the money is not confirmed yet. */
const isAwaitingMoney = (record) =>
    !["", "pending", "verified"].includes(lower(record.addonPaymentStatus)) && !record.addonVerifiedBy;

const asRequest = (record, id, label, amount, upsellCrossSellId) => ({
    paymentId: `EXTRA_${id}`,
    leadId: record.leadId,
    clientName: record.clientName || "",
    upsellCrossSellId: upsellCrossSellId || "",
    amount,
    installmentLabel: label,
    paymentStatus: "Link Sent",
    createdAt: record.addonPricedAt || dayOf(record.updatedAt) || dayOf(record.createdAt)
});

/**
 * Shoot add-ons and extra revisions the client still has to pay for. They only become a
 * payment once verified, so until then this is the one place that knows they are owed.
 */
export const openExtras = ({ shoots, tasks = [], projects = [] }) => {
    const saleByShoot = new Map(shoots.map((s) => [s.shootId, s.upsellCrossSellId || ""]));
    const fromShoots = shoots
        .filter((s) => isYes(s.addonHasAddons) && Number(s.additionalCost) > 0 && isAwaitingMoney(s))
        // A cancelled shoot owes nothing, unless the client already sent proof of paying.
        .filter((s) => !["cancelled", "conflict"].includes(s.bookingStatus) || s.addonScreenshot)
        .map((s) => asRequest(s, s.shootId, "Addon Payment", Number(s.additionalCost), s.upsellCrossSellId));

    // A project that was split into tasks is billed on its tasks.
    const split = new Set(tasks.map((t) => t.editId));
    const fromEdits = [...tasks, ...projects.filter((p) => !split.has(p.editId))]
        .filter((e) => Number(e.extraRevisionCost) > 0 && isAwaitingMoney(e))
        .map((e) => asRequest(e, e.taskId || e.editId, "Revision Addon", Number(e.extraRevisionCost), saleByShoot.get(e.shootId)));
    return [...fromShoots, ...fromEdits];
};

const ADDON_FIELDS = "leadId clientName shootId addonPaymentStatus addonScreenshot addonVerifiedBy addonPricedAt createdAt updatedAt";

export const loadOpenExtras = async (filter = {}) => {
    const [shoots, tasks, projects] = await Promise.all([
        Shoot.find(filter).select(`${ADDON_FIELDS} addonHasAddons additionalCost bookingStatus upsellCrossSellId`).lean(),
        EditingTask.find(filter).select(`${ADDON_FIELDS} taskId editId extraRevisionCost`).lean(),
        EditProject.find(filter).select(`${ADDON_FIELDS} editId extraRevisionCost`).lean()
    ]);
    return openExtras({ shoots, tasks, projects });
};

/** Extras were just saved, or changed, and nobody has priced them yet. */
export const needsPricing = (before, after) =>
    isYes(after.addonHasAddons) &&
    ["", "pending"].includes(lower(after.addonPaymentStatus)) &&
    (!isYes(before?.addonHasAddons) ||
        ["extraCamera", "extraTeleprompter", "extraDurationHours"].some((f) => String(before[f] || "0") !== String(after[f] || "0")));

/** Confirmed money for one sale so far. */
export const paidSoFar = async (leadId, upsellCrossSellId = "") => {
    const payments = await Payment.find({ leadId }).select("amount paymentStatus paymentMode upsellCrossSellId").lean();
    return payments
        .filter((p) => (p.upsellCrossSellId || "") === upsellCrossSellId && isVerifiedPayment(p))
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
};
