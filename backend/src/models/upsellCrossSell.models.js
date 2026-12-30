import mongoose, { Schema } from "mongoose";

/**
 * Upsell & Cross-Sell pipeline statuses.
 * initiated → proposal_sent → payment_sent → payment_done → shoot_scheduled → shoot_done → editing → delivered
 *
 * Special bypass: for editing-only services (no shoot required),
 * the flow goes payment_done → editing directly (shoot stages skipped).
 */
export const UPSELL_CROSSSELL_STATUSES = [
    "initiated",
    "proposal_sent",
    "payment_sent",
    "payment_done",
    "shoot_scheduled",
    "shoot_done",
    "editing",
    "delivered"
];

/**
 * UpsellCrossSell model — COMPLETELY SEPARATE from the Lead/Client lead pipeline.
 * Documents here must NEVER appear in the sales leads dashboard or lead metrics.
 * It represents a parallel upsell/cross-sell deal initiated from an EXISTING client.
 */
const upsellCrossSellSchema = new Schema({
    clientId: {
        type: Schema.Types.ObjectId,
        ref: "Client",
        required: true,
        index: true
    },
    // Convenience copy of Client.leadId so the parallel pipeline can be
    // cross-referenced without an extra lookup.
    clientLeadId: {
        type: String,
        default: "",
        index: true
    },
    clientName: {
        type: String,
        required: true
    },
    clientPhone: {
        type: String,
        default: ""
    },
    clientEmail: {
        type: String,
        default: ""
    },
    type: {
        type: String,
        enum: ["upsell", "crosssell", "newsale"],
        required: true,
        index: true
    },
    services: {
        type: [String],
        default: []
    },
    cost: {
        type: Number,
        default: 0
    },
    assignedTo: {
        type: String,
        default: ""
    },
    notes: {
        type: String,
        default: ""
    },
    reachout_done: {
        type: String,
        default: "yes"
    },
    // Which earlier work this sale belongs to. linkedId is a shootId for "shoot",
    // another UpsellCrossSell id for "sale", and the client's leadId for "original".
    linkedType: {
        type: String,
        enum: ["", "original", "sale", "shoot"],
        default: ""
    },
    linkedId: {
        type: String,
        default: ""
    },
    linkedLabel: {
        type: String,
        default: ""
    },
    proposalSentAt: {
        type: String,
        default: ""
    },
    // Name or number of the episode this sale is for, as the team says it.
    episodeName: {
        type: String,
        default: ""
    },
    // When true: skip shoot_scheduled / shoot_done and go payment_done → editing.
    // Determined at initiation time from the selected services (or an explicit flag).
    editingOnly: {
        type: Boolean,
        default: false
    },
    status: {
        type: String,
        enum: UPSELL_CROSSSELL_STATUSES,
        default: "initiated",
        index: true
    },
    proposalLink: {
        type: String,
        default: ""
    },
    // Mirrors the Lead pipeline's proposal acceptance tracking so the upsell
    // pipeline shows the same "Client Accepted" / "Proposal Revoked" states.
    proposalAccepted: {
        type: Boolean,
        default: false
    },
    proposalRevoked: {
        type: Boolean,
        default: false
    },
    proposalRevokeReason: {
        type: String,
        default: ""
    },
    paymentLink: {
        type: String,
        default: ""
    },
    shootLink: {
        type: String,
        default: ""
    },
    editorAssigned: {
        type: String,
        default: ""
    },
    deliverableSets: { 
        type: [Schema.Types.Mixed], 
        default: [] 
    },
    deliverable_sets: { 
        type: [Schema.Types.Mixed] 
    }
}, { timestamps: true });

export const UpsellCrossSell = mongoose.model("UpsellCrossSell", upsellCrossSellSchema);
