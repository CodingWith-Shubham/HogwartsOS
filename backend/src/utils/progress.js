import { Shoot } from "../models/shoot.models.js";
import { Payment } from "../models/payment.models.js";
import { Client } from "../models/client.models.js";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";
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
const setName = (set) => String(set?.serviceName || set?.service_name || set?.service || "").trim();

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

const hasEdits = (set) => EDIT_COUNTS.some((key) => Number(set?.[key]) > 0);
/** Older bookings count on in hundreds for repeat visits: 102 is part 2 of the proposal. */
const setIndexOf = (shoot) => Math.max(0, Number(shoot.deliverable_set_index ?? shoot.deliverableSetIndex) || 0) % 100;
/** What was picked on the proposal, for sales whose proposal does not settle it. */
const chosenFor = (sale) => {
    const picked = sale?.serviceNotes || sale?.servicePitched;
    if (picked) return String(picked).split(",").map((s) => s.trim()).filter(Boolean);
    return setsOf(sale).some(setName) ? [] : (sale?.services || []);
};

/** Studio rental. Oldest bookings have no service name: only rentals were saved with a date but no times. */
export const isSpaceOnlyShoot = (shoot, sale) => {
    const stored = String(shoot.serviceName || "").trim();
    if (stored) return SPACE_ONLY.test(stored);
    if (SPACE_ONLY.test(setName(setsOf(sale)[setIndexOf(shoot)]))) return true;
    return Boolean(shoot.shootDate) && !shoot.shootStartTime && !shoot.shootEndTime && shoot.isEditingOnly !== true;
};

/**
 * True when the footage goes to an editor: Editing was sold for this shoot. Without it the
 * footage goes straight to the client. Editing sold with a recording is saved as edit counts
 * on that recording's part of the proposal.
 */
export const needsEditor = (shoot, sale) => {
    if (shoot.isEditingOnly === true) return true;
    if (isSpaceOnlyShoot(shoot, sale)) return false;
    const sets = setsOf(sale);
    if (sets.length) {
        if (hasEdits(sets[setIndexOf(shoot)])) return true;
        // Older proposals kept Editing as a part of its own next to the recording.
        if (sets.some((set) => EDITING.test(setName(set)))) return true;
        if (sets.some(hasEdits)) return false;
        return chosenFor(sale).some((n) => EDITING.test(n));
    }
    const chosen = chosenFor(sale);
    // Nothing on record about the sale: leave it where a manager will look at it.
    if (!chosen.length) return true;
    return hasEdits(sale) || chosen.some((n) => /editing/i.test(n) || DESK_SERVICE.test(n));
};

/** shootId → whether its footage goes to an editor. */
export const editorNeeds = async (shoots) => {
    const saleIds = [...new Set(shoots.map((s) => String(s.upsellCrossSellId || "").trim()).filter((id) => /^[a-f\d]{24}$/i.test(id)))];
    const [leads, sales] = await Promise.all([
        Client.find({ leadId: { $in: [...new Set(shoots.map((s) => s.leadId))] } })
            .select(`leadId serviceNotes servicePitched deliverableSets deliverable_sets ${EDIT_COUNTS.join(" ")}`).lean(),
        saleIds.length ? UpsellCrossSell.find({ _id: { $in: saleIds } }).select("services deliverableSets deliverable_sets").lean() : []
    ]);
    const leadById = new Map(leads.map((l) => [l.leadId, l]));
    const saleById = new Map(sales.map((s) => [String(s._id), s]));
    return new Map(shoots.map((shoot) => {
        const saleId = String(shoot.upsellCrossSellId || "").trim();
        return [shoot.shootId, needsEditor(shoot, saleId ? saleById.get(saleId) : leadById.get(shoot.leadId))];
    }));
};

/**
 * '' (still to film), 'footage' (filmed, no editor yet), 'editing', 'deliver' (nothing left
 * but sending the client their footage) or 'delivered'.
 */
export const workState = ({ sale, shoots, tasks, projects }) => {
    const live = shoots.filter((s) => !["cancelled", "conflict"].includes(s.bookingStatus || ""));
    const sets = setsOf(sale);
    const atDesk = isEditingOnlySale(sale);
    const filmed = live.filter((s) => !s.isEditingOnly && s.driveLinkUploaded === true);
    if (!atDesk) {
        const toFilm = sets.map((set, i) => ({ name: setName(set), i })).filter(({ name }) => name && !NO_SHOOT.test(name));
        const filmedSets = new Set(filmed.map(setIndexOf));
        // Older bookings did not always record which part of the proposal they were for.
        const allFilmed = filmed.length > 0 && (toFilm.every(({ i }) => filmedSets.has(i)) || filmed.length >= toFilm.length);
        if (!allFilmed) return "";
    }
    const shootIds = new Set(live.map((s) => s.shootId));
    const own = tasks.filter((t) => shootIds.has(t.shootId));
    const itemised = new Set(own.map((t) => t.editId));
    // A project whose edits are listed one by one is counted through those edits.
    const whole = projects.filter((p) => shootIds.has(p.shootId) && !itemised.has(p.editId));
    const work = [...own, ...whole];
    const withEditor = new Set(work.map((w) => w.shootId));
    const unsent = filmed.some((s) => !s.deliveredAt && !withEditor.has(s.shootId) && !isSpaceOnlyShoot(s, sale) && !needsEditor(s, sale));
    const finished = unsent ? "deliver" : "delivered";
    if (work.length === 0) {
        const editingSold = atDesk || live.some((s) => needsEditor(s, sale)) || sets.some((set) => EDITING.test(setName(set)) || hasEdits(set));
        return editingSold ? "footage" : finished;
    }
    // Edits that were promised but not handed to an editor yet still have to be made.
    const promised = sets.reduce((sum, set) => sum + EDIT_COUNTS.reduce((n, key) => n + (Number(set?.[key]) || 0), 0), 0);
    return work.every(isDone) && (whole.length > 0 || own.length >= promised) ? finished : "editing";
};

/** Marked paid, yet every payment on record is still only asked for. */
export const isUnpaid = (payments) => {
    const towardsPrice = payments.filter((p) => !isAddonPayment(p));
    return towardsPrice.length > 0 && !towardsPrice.some(isVerifiedPayment);
};

const STATUS_ORDER = ["initiated", "proposal_sent", "payment_sent", "payment_done", "shoot_scheduled", "shoot_done", "editing", "delivered"];
const WORK_STATUS = { footage: "shoot_done", deliver: "shoot_done", editing: "editing", delivered: "delivered" };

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
const SHOOT_FIELDS = "shootId leadId upsellCrossSellId bookingStatus driveLinkUploaded isEditingOnly deliverableSetIndex deliverable_set_index serviceName shootDate shootStartTime shootEndTime deliveredAt";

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
        const saleWork = {
            sale,
            shoots: shootsBySale.get(id) || [],
            tasks: edits.tasks.get(sale.clientLeadId) || [],
            projects: edits.projects.get(sale.clientLeadId) || []
        };
        return {
            ...sale,
            deliverableSets: setsOf(sale),
            services: servicesOf(sale),
            editingOnly: isEditingOnlySale(sale),
            progress: workState(saleWork),
            status: repeatSaleStatus({ ...saleWork, payments: paymentsBySale.get(id) || [] })
        };
    });
};

/** For first projects: leadId → 'unpaid', 'footage', 'editing', 'deliver', 'delivered' or ''. Repeat work is left out. */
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
            sale: { ...(typeof lead.toObject === "function" ? lead.toObject() : lead), deliverableSets: setsOf(lead), services: String(lead.servicePitched || "").split(",") },
            shoots: mine,
            tasks: edits.tasks.get(id) || [],
            projects: edits.projects.get(id) || []
        });
        return [id, work || (isUnpaid(paymentsByLead.get(id) || []) ? "unpaid" : "")];
    }));
};
