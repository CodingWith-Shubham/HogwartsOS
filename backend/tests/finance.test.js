// Checks billing, receipts, recurring expenses and profit without a database.
// Run: node tests/finance.test.js
import assert from "node:assert/strict";
import { addMonths, dayOf } from "../src/utils/dates.js";
import { buildInvoices, expensesInPeriod, profitAndLoss } from "../src/utils/finance.js";

const day = "2026-08-20";
const invoice = (over) => ({
    _id: over.number, leadId: "L1", upsellCrossSellId: "", covers: "sale", clientName: "Asha",
    amount: 10000, issueDate: "2026-08-10", dueDate: "2026-08-17", createdAt: "2026-08-10T06:00:00Z", status: "open", ...over
});
const payment = (over) => ({
    paymentId: "P1", leadId: "L1", upsellCrossSellId: "", amount: 4000, paymentStatus: "Payment Verified",
    installmentLabel: "Advance", createdAt: "2026-08-11T06:00:00Z", verifiedAt: "2026-08-12T06:00:00Z", ...over
});
const billed = (rows) => rows.filter((r) => !r.cancelled).reduce((sum, r) => sum + r.amount, 0);

const tests = {
    "an unpaid invoice raises billed, not received": () => {
        const invoices = buildInvoices({ invoices: [invoice({ number: "INV-1" })], payments: [], day });
        const { totals } = profitAndLoss({ invoices, receipts: [], expenseRows: [] });
        assert.equal(totals.billed, 10000);
        assert.equal(totals.received, 0);
        assert.equal(invoices[0].status, "overdue");
    },
    "a verified payment reduces what the invoice is due": () => {
        const [row] = buildInvoices({ invoices: [invoice({ number: "INV-1" })], payments: [payment({})], day });
        assert.equal(row.paid, 4000);
        assert.equal(row.due, 6000);
    },
    "a payment waiting for a check does not count as paid": () => {
        const rows = buildInvoices({ invoices: [invoice({ number: "INV-1" })], payments: [payment({ paymentStatus: "Screenshot Received" })], day });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].paid, 0);
    },
    "a payment link for an invoiced sale is not billed twice": () => {
        const rows = buildInvoices({ invoices: [invoice({ number: "INV-1" })], payments: [payment({ amount: 10000, paymentStatus: "Link Sent" })], day });
        assert.equal(billed(rows), 10000);
    },
    "money received before the first invoice keeps its own bill": () => {
        const rows = buildInvoices({
            invoices: [invoice({ number: "INV-1", amount: 6000 })],
            payments: [payment({ createdAt: "2026-08-01T06:00:00Z", verifiedAt: "2026-08-02T06:00:00Z" })],
            day
        });
        assert.equal(billed(rows), 10000);
        assert.equal(rows.find((r) => r.source === "invoice").paid, 0);
    },
    "money of a repeat sale never pays the first project": () => {
        const rows = buildInvoices({ invoices: [invoice({ number: "INV-1" })], payments: [payment({ upsellCrossSellId: "S1" })], day });
        assert.equal(rows.find((r) => r.source === "invoice").paid, 0);
    },
    "a cancelled invoice is not billed": () => {
        assert.equal(billed(buildInvoices({ invoices: [invoice({ number: "INV-1", status: "cancelled" })], payments: [], day })), 0);
    },
    "a monthly salary counts once per month and never ahead of today": () => {
        const salary = { amount: 50000, category: "Salary", date: "2026-05-31", recurrence: "monthly" };
        const [row] = expensesInPeriod({ expenses: [salary], from: "", to: "2026-12-31", day });
        assert.deepEqual(row.dates, ["2026-05-31", "2026-06-30", "2026-07-31"]);
        assert.equal(row.total, 150000);
    },
    "a recurring expense stops at its end date": () => {
        const rent = { amount: 100, date: "2026-08-01", endDate: "2026-08-10", recurrence: "weekly" };
        const [row] = expensesInPeriod({ expenses: [rent], from: "", to: "", day });
        assert.deepEqual(row.dates, ["2026-08-01", "2026-08-08"]);
    },
    "old expenses without a recurrence are one-time": () => {
        const rows = expensesInPeriod({ expenses: [{ amount: 100, date: "2026-07-01" }], from: "2026-08-01", to: "2026-08-31", day });
        assert.equal(rows.length, 0);
    },
    "profit is given on billed and on received": () => {
        const { totals } = profitAndLoss({
            invoices: [{ issueDate: "2026-08-10", amount: 10000 }],
            receipts: [{ date: "2026-08-12", amount: 4000 }],
            expenseRows: [{ expense: { amount: 1000 }, dates: ["2026-08-05"] }]
        });
        assert.equal(totals.profitOnBilled, 9000);
        assert.equal(totals.profitOnReceived, 3000);
    },
    "days are Indian days": () => {
        assert.equal(dayOf("2026-08-19T20:00:00Z"), "2026-08-20");
        assert.equal(dayOf("05/08/2026"), "2026-08-05");
        assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
    }
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
    try {
        run();
        console.log(`PASS  ${name}`);
    } catch (error) {
        failed += 1;
        console.log(`FAIL  ${name}\n${error.message}`);
    }
}
process.exit(failed ? 1 : 0);
