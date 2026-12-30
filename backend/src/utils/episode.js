import mongoose from "mongoose";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";

/** What a repeat sale is for, in words: the episode name, then the earlier work it adds to. */
export const episodeLabelOf = (sale) =>
    [sale?.episodeName, sale?.linkedLabel].map((part) => String(part || "").trim()).filter(Boolean).join(", ");

/**
 * Payments, shoots and edits only store the repeat sale's id. This resolves those ids
 * to the project or episode, so billing and delivery screens can name it.
 */
export const episodeLabelsBySaleId = async (saleIds) => {
    const ids = [...new Set(saleIds.map((id) => String(id || "").trim()))].filter((id) => mongoose.isValidObjectId(id));
    if (ids.length === 0) return new Map();
    const sales = await UpsellCrossSell.find({ _id: { $in: ids } }).select("episodeName linkedLabel").lean();
    return new Map(sales.map((sale) => [String(sale._id), episodeLabelOf(sale)]));
};
