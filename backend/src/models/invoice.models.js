import mongoose, { Schema } from "mongoose";

/**
 * What a client was billed. Payment is never stored here: it is worked out from
 * verified payments of the same sale, so an invoice alone never counts as money received.
 */
const invoiceSchema = new Schema({
    number: { type: String, required: true, unique: true },
    leadId: { type: String, required: true, index: true },
    // Empty for the client's original project, otherwise the repeat sale.
    upsellCrossSellId: { type: String, default: "", index: true },
    // "extras" are charges on top of the price, such as shoot add-ons.
    covers: { type: String, enum: ["sale", "extras"], default: "sale" },
    clientName: { type: String, default: "" },
    description: { type: String, default: "" },
    amount: { type: Number, required: true, min: 0.01 },
    // Plain calendar days, YYYY-MM-DD.
    issueDate: { type: String, required: true },
    dueDate: { type: String, required: true },
    status: { type: String, enum: ["open", "cancelled"], default: "open" },
    createdBy: { type: String, default: "" }
}, { timestamps: true });

export const Invoice = mongoose.model("Invoice", invoiceSchema);
