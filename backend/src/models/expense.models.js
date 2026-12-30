import mongoose, { Schema } from "mongoose";

const expenseSchema = new Schema({
    amount: {
        type: Number,
        required: true,
        default: 0
    },
    category: {
        type: String,
        required: true,
        default: 'Other'
    },
    description: {
        type: String,
        default: ""
    },
    date: {
        type: Date,
        required: true,
        default: Date.now
    },
    // A recurring expense is one record. Its `date` is the first time it is due.
    recurrence: {
        type: String,
        enum: ["one-time", "weekly", "monthly", "yearly"],
        default: "one-time"
    },
    // Last day a recurring expense applies. Empty while it continues.
    endDate: {
        type: Date,
        default: null
    },
    recordedBy: {
        type: String,
        default: "System"
    }
}, { timestamps: true });

export const Expense = mongoose.model("Expense", expenseSchema);
