import { Expense } from "../models/expense.models.js";
import { ApiResponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { ApiError } from "../utils/api-error.js";
import { rangeFrom, today } from "../utils/dates.js";
import { expensesInPeriod } from "../utils/finance.js";

const RECURRENCES = ["one-time", "weekly", "monthly", "yearly"];

const readRecurrence = ({ recurrence = "one-time", endDate }) => {
    if (!RECURRENCES.includes(recurrence)) {
        throw new ApiError(400, `recurrence must be one of: ${RECURRENCES.join(", ")}`);
    }
    return { recurrence, endDate: recurrence !== "one-time" && endDate ? new Date(endDate) : null };
};

const getAllExpenses = asyncHandler(async (req, res) => {
    const { category } = req.query;
    const { from, to } = rangeFrom(req.query);

    const filter = {};
    if (category && category !== 'all') {
        filter.category = category;
    }

    const saved = await Expense.find(filter).sort({ date: -1 }).lean();
    const day = today();
    const inPeriod = new Map(
        expensesInPeriod({ expenses: saved, from, to, day }).map((row) => [String(row.expense._id), row])
    );
    // Without dates, keep expenses that start later in the list, at no cost yet.
    const expenses = saved
        .filter((expense) => inPeriod.has(String(expense._id)) || (!from && !to))
        .map((expense) => {
            const row = inPeriod.get(String(expense._id));
            return { ...expense, timesDue: row?.dates.length ?? 0, periodTotal: row?.total ?? 0 };
        });

    const totalExpense = expenses.reduce((sum, exp) => sum + exp.periodTotal, 0);

    return res.status(200).json(new ApiResponse(200, {
        expenses,
        metrics: {
            totalExpense
        }
    }, "Expenses retrieved successfully"));
});

const createExpense = asyncHandler(async (req, res) => {
    const { amount, category, description, date } = req.body;
    const { recurrence, endDate } = readRecurrence(req.body);

    if (!amount || !category || !date) {
        throw new ApiError(400, "Amount, category, and date are required");
    }

    const expense = await Expense.create({
        amount: Number(amount),
        category,
        description,
        date: new Date(date),
        recurrence,
        endDate,
        recordedBy: req.user?.name || req.user?.email || "System"
    });

    return res.status(201).json(new ApiResponse(201, expense, "Expense created successfully"));
});

const updateExpense = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { amount, category, description, date } = req.body;

    const expense = await Expense.findById(id);
    if (!expense) {
        throw new ApiError(404, "Expense not found");
    }

    if (amount !== undefined) expense.amount = Number(amount);
    if (category !== undefined) expense.category = category;
    if (description !== undefined) expense.description = description;
    if (date !== undefined) expense.date = new Date(date);

    if (req.body.recurrence !== undefined || req.body.endDate !== undefined) {
        const next = readRecurrence({ recurrence: expense.recurrence, endDate: expense.endDate, ...req.body });
        expense.recurrence = next.recurrence;
        expense.endDate = next.endDate;
    }

    await expense.save();

    return res.status(200).json(new ApiResponse(200, expense, "Expense updated successfully"));
});

const deleteExpense = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const expense = await Expense.findByIdAndDelete(id);

    if (!expense) {
        throw new ApiError(404, "Expense not found");
    }

    return res.status(200).json(new ApiResponse(200, {}, "Expense deleted successfully"));
});

export { getAllExpenses, createExpense, updateExpense, deleteExpense };
