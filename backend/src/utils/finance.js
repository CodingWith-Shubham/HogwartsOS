import { addDays, addMonths, dayOf, inRange } from "./dates.js";
import { isAddonPayment, isVerifiedPayment } from "./payments.js";

const DUE_DAYS = 7;
const money = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** The day money was confirmed, not the day it was asked for. */
export const receivedOn = (p) => dayOf(p.verifiedAt) || dayOf(p.createdAt);

const saleKey = (leadId, saleId, covers) => `${leadId}|${saleId || ""}|${covers}`;
const paymentKey = (p) => saleKey(p.leadId, p.upsellCrossSellId, isAddonPayment(p) ? "extras" : "sale");

const statusOf = (amount, paid, due, day) => {
    if (paid >= amount) return "paid";
    if (due && due < day) return "overdue";
    return paid > 0 ? "partial" : "unpaid";
};

/**
 * Everything billed. Invoices made in Finance come first. Payment links also carry an
 * invoice to the client, so they count too, except where they collect for an invoice
 * that already exists. That way nothing is billed twice.
 */
export const buildInvoices = ({ invoices, payments, day }) => {
    const rows = [];
    const open = new Map();
    invoices.forEach((inv) => {
        const row = {
            source: "invoice",
            id: String(inv._id),
            number: inv.number,
            leadId: inv.leadId,
            saleId: inv.upsellCrossSellId || "",
            covers: inv.covers || "sale",
            clientName: inv.clientName,
            description: inv.description || "",
            amount: money(inv.amount),
            paid: 0,
            issueDate: inv.issueDate,
            dueDate: inv.dueDate,
            createdAt: inv.createdAt,
            cancelled: inv.status === "cancelled"
        };
        rows.push(row);
        if (row.cancelled) return;
        const key = saleKey(row.leadId, row.saleId, row.covers);
        open.set(key, [...(open.get(key) || []), row]);
    });
    open.forEach((list) => list.sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.number.localeCompare(b.number)));

    const fromPayment = (p, amount, paid) => {
        const issueDate = dayOf(p.paymentLinkSentAt) || dayOf(p.createdAt);
        rows.push({
            source: "payment_link",
            id: p.paymentId || String(p._id),
            number: p.paymentId || String(p._id),
            leadId: p.leadId,
            saleId: p.upsellCrossSellId || "",
            covers: isAddonPayment(p) ? "extras" : "sale",
            clientName: p.clientName || "",
            description: p.installmentLabel || "",
            amount,
            paid,
            issueDate,
            dueDate: issueDate ? addDays(issueDate, DUE_DAYS) : "",
            createdAt: p.createdAt,
            cancelled: false
        });
    };

    const chronological = [...payments].sort((a, b) => receivedOn(a).localeCompare(receivedOn(b)));
    const requested = new Map();
    // Verified money first, so requests only claim what is still unpaid.
    [...chronological.filter(isVerifiedPayment), ...chronological.filter((p) => !isVerifiedPayment(p))].forEach((p) => {
        const amount = money(p.amount);
        if (amount <= 0) return;
        const key = paymentKey(p);
        const list = open.get(key) || [];
        const verified = isVerifiedPayment(p);
        if (list.length === 0) return fromPayment(p, amount, verified ? amount : 0);

        if (verified) {
            // Money confirmed before the first invoice existed was billed by its own link.
            const paidAt = new Date(p.verifiedAt || p.createdAt).getTime();
            const firstInvoice = Math.min(...list.map((row) => new Date(row.createdAt).getTime()));
            if (paidAt < firstInvoice) return fromPayment(p, amount, amount);
            let left = amount;
            list.forEach((row) => {
                const used = Math.min(left, row.amount - row.paid);
                row.paid = money(row.paid + used);
                left = money(left - used);
            });
            if (left > 0) fromPayment(p, left, left);
            return;
        }
        const due = list.reduce((sum, row) => sum + row.amount - row.paid, 0) - (requested.get(key) || 0);
        const covered = Math.min(amount, Math.max(0, money(due)));
        requested.set(key, (requested.get(key) || 0) + covered);
        if (amount - covered > 0) fromPayment(p, money(amount - covered), 0);
    });

    return rows
        .map((row) => ({
            ...row,
            due: row.cancelled ? 0 : money(row.amount - row.paid),
            status: row.cancelled ? "cancelled" : statusOf(row.amount, row.paid, row.dueDate, day)
        }))
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate));
};

/** Dates an expense was due, up to `until`. A one-time expense has one. */
export const expenseDates = (expense, until) => {
    const start = dayOf(expense.date);
    if (!start) return [];
    const recurrence = expense.recurrence || "one-time";
    if (recurrence === "one-time") return [start];
    const ends = dayOf(expense.endDate);
    const last = ends && ends < until ? ends : until;
    const dates = [];
    for (let i = 0; i < 2000; i += 1) {
        const next =
            recurrence === "weekly" ? addDays(start, i * 7) : addMonths(start, recurrence === "yearly" ? i * 12 : i);
        if (next > last) break;
        dates.push(next);
    }
    return dates;
};

/** Expenses with what each one cost inside the period. Recurring ones count once per due date, never ahead of today. */
export const expensesInPeriod = ({ expenses, from, to, day }) => {
    const until = to && to < day ? to : day;
    return expenses
        .map((expense) => {
            const dates = expenseDates(expense, until).filter((d) => inRange(d, from, to));
            return { expense, dates, total: money(dates.length * expense.amount) };
        })
        .filter((row) => row.dates.length > 0);
};

/** Billed and received are kept apart on purpose: which one is "the" profit is the studio's call. */
export const profitAndLoss = ({ invoices, receipts, expenseRows }) => {
    const months = new Map();
    const add = (day, key, amount) => {
        const month = day.slice(0, 7);
        if (!month) return;
        const row = months.get(month) || { month, billed: 0, received: 0, expenses: 0 };
        row[key] = money(row[key] + amount);
        months.set(month, row);
    };
    invoices.filter((i) => !i.cancelled).forEach((i) => add(i.issueDate, "billed", i.amount));
    receipts.forEach((r) => add(r.date, "received", r.amount));
    expenseRows.forEach(({ expense, dates }) => dates.forEach((d) => add(d, "expenses", expense.amount)));

    const withProfit = (row) => ({
        ...row,
        profitOnBilled: money(row.billed - row.expenses),
        profitOnReceived: money(row.received - row.expenses)
    });
    const rows = [...months.values()].sort((a, b) => b.month.localeCompare(a.month)).map(withProfit);
    const sum = (key) => money(rows.reduce((total, row) => total + row[key], 0));
    return { totals: withProfit({ billed: sum("billed"), received: sum("received"), expenses: sum("expenses") }), months: rows };
};
