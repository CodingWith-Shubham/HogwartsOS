import mongoose, { Schema } from "mongoose";

// A change request / requirement (SRS item) submitted by the client through
// the MCP connector, and tracked by the developer until it ships.

export const SRS_STATUSES = [
    "submitted",   // client sent it, not yet looked at
    "in_review",   // developer is reading / estimating
    "needs_info",  // developer asked the client a question
    "approved",    // agreed, queued for work
    "in_progress", // being built
    "done",        // shipped
    "rejected",    // won't do (reason in comments)
];

export const SRS_TYPES = ["new_feature", "change", "bug", "ui_ux", "report", "integration", "other"];
export const SRS_PRIORITIES = ["low", "medium", "high", "urgent"];

const commentSchema = new Schema(
    {
        author: { type: String, enum: ["client", "developer"], required: true },
        text: { type: String, required: true, maxlength: 10000 },
    },
    { timestamps: true }
);

const historySchema = new Schema(
    {
        by: { type: String, enum: ["client", "developer"], required: true },
        from: { type: String },
        to: { type: String, required: true },
        note: { type: String, default: "" },
        at: { type: Date, default: Date.now },
    },
    { _id: false }
);

const srsRequestSchema = new Schema(
    {
        srsId: { type: String, required: true, unique: true, index: true }, // e.g. SRS-0007
        title: { type: String, required: true, trim: true, maxlength: 200 },
        module: { type: String, required: true, trim: true },
        type: { type: String, enum: SRS_TYPES, default: "change" },
        priority: { type: String, enum: SRS_PRIORITIES, default: "medium" },
        description: { type: String, required: true, maxlength: 20000 },
        currentBehaviour: { type: String, default: "", maxlength: 10000 },
        expectedBehaviour: { type: String, default: "", maxlength: 10000 },
        acceptanceCriteria: { type: [String], default: [] },
        affectedRoles: { type: [String], default: [] },
        relatedFiles: { type: [String], default: [] },
        status: { type: String, enum: SRS_STATUSES, default: "submitted", index: true },
        submittedBy: { type: String, default: "client" },
        comments: { type: [commentSchema], default: [] },
        history: { type: [historySchema], default: [] },
    },
    { timestamps: true }
);

export const SrsRequest = mongoose.model("SrsRequest", srsRequestSchema);
