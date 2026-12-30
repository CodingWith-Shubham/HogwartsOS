import { Shoot } from "../models/shoot.models.js";
import { Payment } from "../models/payment.models.js";
import { EditProject, EditingTask } from "../models/editing.models.js";
import { isAddonPayment, isVerifiedPayment } from "./payments.js";

/**
 * How far a sale really is, read from its shoots, edits and payments. Nothing writes
 * "Editing" or "Delivered" back to a sale when an editor is assigned or finishes, so the
 * saved status alone leaves finished work at Shoot. Used for first projects and repeat sales.
 */
const NO_SHOOT = /only[\s-]*(editing|marketing)/i;
const EDITING = /only[\s-]*editing/i;
const SPACE_ONLY = /only[\s-]*space/i;
/** Services on the New sale form that are finished at a desk. Twin of frontend/lib/stages.ts. */
const DESK_SERVICE = /thumbnail|editing|social media|design/i;

export const setsOf = (sale) => (sale?.deliverableSets?.length ? sale.deliverableSets : sale?.deliverable_sets) || [];
const setName = (set) => String(set?.serviceName || set?.service || "").trim();

/** The services picked when the sale was added, or the ones its proposal lists. */
export const servicesOf = (sale) =>
    sale?.services?.length ? sale.services : [...new Set(setsOf(sale).map(setName).filter(Boolean))];

/** True when nothing in the sale needs a shoot. Once a proposal lists its services, that list decides. */
export const isEditingOnlySale = (sale) => {
    const quoted = setsOf(sale).map(setName).filter(Boolean);
    if (quoted.length) return quoted.some((n) => EDITING.test(n)) && quoted.every((n) => NO_SHOOT.test(n));
    const services = (sale?.services || []).map((s) => String(s || "").trim()).filter(Boolean);
    if (sale?.editingOnly) return true;
    return services.some((n) => DESK_SERVICE.test(n)) && services.every((n) => DESK_SERVICE.test(n) || NO_SHOOT.test(n));
};

const isDone = (work) => work.finalDelivered === true || ["Completed", "Delivered"].includes(work.status);
const EDIT_COUNTS = ["podcastEdit", "reelEdit", "longFormatVideo", "shortFormatVideo", "teaserEdit", "thumbnailEdit"];

/** '' (still to film), 'footage' (filmed, no editor yet), 'editing' or 'delivered'. */
export const workState = ({ sale, shoots, tasks, projects }) => {
    const live = shoots.filter((s) => !["cancelled", "conflict"].includes(s.bookingStatus || ""));
    const sets = setsOf(sale);
    if (!isEditingOnlySale(sale)) {
        const toFilm = sets.map((set, i) => ({ name: setName(set), i })).filter(({ name }) => name && !NO_SHOOT.test(name));
        const filmed = live.filter((s) => !s.isEditingOnly && s.driveLinkUploaded === true);
        const filmedSets = new Set(filmed.map((s) => (Number(s.deliverableSetIndex) || 0) % 100));
        // Older bookings did not always record which part of the proposal they were for.
        const allFilmed = filmed.length > 0 && (toFilm.every(({ i }) => filmedSets.has(i)) || filmed.length >= toFilm.length);
        if (!allFilmed) return "";
        if (toFilm.length && toFilm.every(({ name }) => SPACE_ONLY.test(name)) && sets.length === toFilm.length) return "delivered";
    }
    const shootIds = new Set(live.map((s) => s.shootId));
    const own = tasks.filter((t) => shootIds.has(t.shootId));
    const itemised = new Set(own.map((t) => t.editId));
    // A project whose edits are listed one by one is counted through those edits.
    const whole = projects.filter((p) => shootIds.has(p.shootId) && !itemised.has(p.editId));
    const work = [...own, ...whole];
    if (work.length === 0) return "footage";
    // Edits that were promised but not handed to an editor yet still have to be made.
    const promised = sets.reduce((sum, set) => sum + EDIT_COUNTS.reduce((n, key) => n + (Number(set?.[key]) || 0), 0), 0);
    return work.every(isDone) && (whole.length > 0 || own.length >= promised) ? "delivered" : "editing";
};

/** Marked paid, yet every payment on record is still only asked for. */
export const isUnpaid = (payments) => {
    const towardsPrice = payments.filter((p) => !isAddonPayment(p));
    return towardsPrice.length > 0 && !towardsPrice.some(isVerifiedPayment);
};

const STATUS_ORDER = ["initiated", "proposal_sent", "payment_sent", "payment_done", "shoot_scheduled", "shoot_done", "editing", "delivered"];
const WORK_STATUS = { footage: "shoot_done", editing: "editing", delivered: "delivered" };

/** The status of a repeat sale with its real work and money taken into account. */
export const repeatSaleStatus = ({ sale, shoots, tasks, projects, payments }) => {
    let status = sale.status;
    if (status === "payment_done" && sale.cost > 0 && isUnpaid(payments)) status = "payment_sent";
    const work = workState({ sale, shoots, tasks, projects });
    // Without a shoot there is no footage step: the sale waits at Paid until an editor has it.
    const reached = work === "footage" && isEditingOnlySale(sale) ? "" : WORK_STATUS[work];
    return reached && STATUS_ORDER.indexOf(reached) > STATUS_ORDER.indexOf(status) ? reached : status;
};

const groupBy = (rows, key) => {
    const groups = new Map();
    rows.forEach((row) => groups.set(row[key], [...(groups.get(row[key]) || []), row]));
    return groups;
};

const loadEdits = async (shoots) => {
    const shootIds = shoots.map((s) => s.shootId);
    const fields = "editId shootId leadId status finalDelivered";
    const [tasks, projects] = await Promise.all([
        EditingTask.find({ shootId: { $in: shootIds } }).select(fields).lean(),
        EditProject.find({ shootId: { $in: shootIds } }).select(fields).lean()
    ]);
    return { tasks: groupBy(tasks, "leadId"), projects: groupBy(projects, "leadId") };
};
const SHOOT_FIELDS = "shootId leadId upsellCrossSellId bookingStatus driveLinkUploaded isEditingOnly deliverableSetIndex";

/** Plain copies of the repeat sales, each with its real status. Nothing is saved. */
export const withRealStatus = async (entries) => {
    const sales = entries.map((e) => (typeof e.toObject === "function" ? e.toObject() : { ...e }));
    const ids = sales.map((s) => String(s._id));
    const [shoots, payments] = await Promise.all([
        Shoot.find({ upsellCrossSellId: { $in: ids } }).select(SHOOT_FIELDS).lean(),
        Payment.find({ upsellCrossSellId: { $in: ids } }).select("upsellCrossSellId paymentStatus paymentMode installmentLabel").lean()
    ]);
    const edits = await loadEdits(shoots);
    const shootsBySale = groupBy(shoots, "upsellCrossSellId");
    const paymentsBySale = groupBy(payments, "upsellCrossSellId");
    return sales.map((sale) => {
        const id = String(sale._id);
        return {
            ...sale,
            deliverableSets: setsOf(sale),
            services: servicesOf(sale),
            editingOnly: isEditingOnlySale(sale),
            status: repeatSaleStatus({
                sale,
                shoots: shootsBySale.get(id) || [],
                payments: paymentsBySale.get(id) || [],
                tasks: edits.tasks.get(sale.clientLeadId) || [],
                projects: edits.projects.get(sale.clientLeadId) || []
            })
        };
    });
};

/** For first projects: leadId → 'unpaid', 'footage', 'editing', 'delivered' or ''. Repeat work is left out. */
export const leadProgress = async (leads, payments) => {
    const shoots = (await Shoot.find({ leadId: { $in: leads.map((l) => l.leadId) } }).select(SHOOT_FIELDS).lean())
        .filter((s) => !s.upsellCrossSellId);
    const edits = await loadEdits(shoots);
    const shootsByLead = groupBy(shoots, "leadId");
    const paymentsByLead = groupBy(payments.filter((p) => !p.upsellCrossSellId), "leadId");
    return new Map(leads.map((lead) => {
        const id = lead.leadId;
        const mine = shootsByLead.get(id) || [];
        const work = mine.length === 0 ? "" : workState({
            sale: { deliverableSets: setsOf(lead), services: String(lead.servicePitched || "").split(",") },
            shoots: mine,
            tasks: edits.tasks.get(id) || [],
            projects: edits.projects.get(id) || []
        });
        return [id, work || (isUnpaid(paymentsByLead.get(id) || []) ? "unpaid" : "")];
    }));
};
