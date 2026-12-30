import { Client } from "../models/client.models.js";
import { Expense } from "../models/expense.models.js";
import { Invoice } from "../models/invoice.models.js";
import { Payment } from "../models/payment.models.js";
import { UpsellCrossSell } from "../models/upsellCrossSell.models.js";
import { ApiError } from "../utils/api-error.js";
import { ApiResponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { addDays, dayOf, inRange, rangeFrom, today } from "../utils/dates.js";
import { episodeLabelOf } from "../utils/episode.js";
import { loadOpenExtras } from "../utils/extras.js";
import { buildInvoices, expensesInPeriod, profitAndLoss, receivedOn } from "../utils/finance.js";
import { isVerifiedPayment } from "../utils/payments.js";
import mongoose from "mongoose";

function normalizeService(service) {
  if (!service) return 'Other';
  const s = service.toLowerCase();
  if (s.includes('podcast')) return 'Podcast';
  if (s.includes('reel')) return 'Reel';
  if (s.includes('brand')) return 'Brand Film';
  if (s.includes('product')) return 'Product Video';
  if (s.includes('event') || s.includes('coverage')) return 'Event Coverage';
  if (s.includes('social') || s.includes('media')) return 'Social Media';
  if (s.includes('rent') || s.includes('teleprompter') || s.includes('camera')) return 'Rentals';
  return 'Other';
}

const CLIENT_FIELDS = "leadId name phoneNumber clientEmail servicePitched assignedTo cost deliverableSets deliverable_sets";

/** Looks up what a payment or invoice was for, whether first project or repeat sale. */
const saleLookup = async () => {
    const [clients, sales] = await Promise.all([
        Client.find({}).select(CLIENT_FIELDS).lean(),
        UpsellCrossSell.find({}).lean()
    ]);
    const clientById = new Map(clients.map((c) => [c.leadId, c]));
    const saleById = new Map(sales.map((s) => [String(s._id), s]));
    const setName = (record) => (record?.deliverableSets?.length ? record.deliverableSets : record?.deliverable_sets)?.[0]?.serviceName;

    const describe = (leadId, saleId) => {
        const client = clientById.get(leadId);
        const sale = saleId ? saleById.get(saleId) : null;
        return {
            clientName: client?.name || sale?.clientName || "",
            clientPhone: client?.phoneNumber || "",
            clientEmail: client?.clientEmail || "",
            assignedTo: (sale ?? client)?.assignedTo || "",
            service: sale ? (sale.services || []).join(", ") || setName(sale) || "" : client?.servicePitched || setName(client) || "",
            episodeLabel: sale ? episodeLabelOf(sale) : "",
            isRepeat: Boolean(saleId)
        };
    };
    return { clients, sales, describe };
};

/** GET /finance/overview — all four Finance views, from the same records and dates. */
const getFinanceOverview = asyncHandler(async (req, res) => {
    const { from, to } = rangeFrom(req.query);
    const day = today();
    // Read everything, then apply dates: whether an invoice is paid depends on payments outside the period.
    const [invoiceDocs, payments, expenses, { describe }, extras] = await Promise.all([
        Invoice.find({}).lean(),
        Payment.find({}).lean(),
        Expense.find({}).lean(),
        saleLookup(),
        loadOpenExtras()
    ]);

    const invoices = buildInvoices({ invoices: invoiceDocs, payments: [...payments, ...extras], day })
        .filter((row) => inRange(row.issueDate, from, to))
        .map((row) => {
            const about = describe(row.leadId, row.saleId);
            return { ...about, ...row, clientName: row.clientName || about.clientName || "Unknown client" };
        });

    const receipts = payments
        .filter((p) => isVerifiedPayment(p) && Number(p.amount) > 0)
        .map((p) => {
            const about = describe(p.leadId, p.upsellCrossSellId);
            return {
                ...about,
                id: p.paymentId || String(p._id),
                leadId: p.leadId,
                saleId: p.upsellCrossSellId || "",
                clientName: p.clientName || about.clientName || "Unknown client",
                serviceGroup: normalizeService(about.service),
                amount: Number(p.amount),
                date: receivedOn(p),
                label: p.installmentLabel || "",
                mode: p.paymentMode || "",
                reference: p.utrNumber || "",
                verifiedBy: p.verifiedBy || p.cashCollectedBy || ""
            };
        })
        .filter((r) => inRange(r.date, from, to))
        .sort((a, b) => b.date.localeCompare(a.date));

    const expenseRows = expensesInPeriod({ expenses, from, to, day });
    const byCategory = {};
    expenseRows.forEach(({ expense, total }) => {
        byCategory[expense.category] = (byCategory[expense.category] || 0) + total;
    });

    return res.status(200).json(new ApiResponse(200, {
        invoices,
        receipts,
        profitAndLoss: {
            ...profitAndLoss({ invoices, receipts, expenseRows }),
            expensesByCategory: Object.entries(byCategory).map(([name, value]) => ({ name, value }))
        }
    }, "Finance overview retrieved"));
});

/** GET /finance/billable — every sale an invoice can be made for, with what is not billed yet. */
const getBillableSales = asyncHandler(async (req, res) => {
    const [invoiceDocs, payments, { clients, sales, describe }] = await Promise.all([
        Invoice.find({}).lean(),
        Payment.find({}).lean(),
        saleLookup()
    ]);
    const billed = new Map();
    buildInvoices({ invoices: invoiceDocs, payments, day: today() })
        .filter((row) => !row.cancelled && row.covers === "sale")
        .forEach((row) => {
            const key = `${row.leadId}|${row.saleId}`;
            billed.set(key, (billed.get(key) || 0) + row.amount);
        });
    const priceOf = (value) => Number(String(value ?? "").replace(/[^\d.]/g, "")) || 0;
    const row = (leadId, saleId, cost) => ({
        leadId,
        saleId,
        ...describe(leadId, saleId),
        cost,
        unbilled: Math.max(0, cost - (billed.get(`${leadId}|${saleId}`) || 0))
    });
    const rows = [
        ...clients.filter((c) => c.leadId && priceOf(c.cost) > 0).map((c) => row(c.leadId, "", priceOf(c.cost))),
        ...sales.map((s) => row(s.clientLeadId, String(s._id), priceOf(s.cost)))
    ].sort((a, b) => a.clientName.localeCompare(b.clientName));
    return res.status(200).json(new ApiResponse(200, { sales: rows }, "Sales retrieved"));
});

const nextInvoiceNumber = async (issueDate) => {
    const prefix = `INV-${issueDate.slice(0, 4)}-`;
    const existing = await Invoice.find({ number: { $regex: `^${prefix}` } }).select("number").lean();
    const highest = Math.max(0, ...existing.map((i) => Number(i.number.slice(prefix.length)) || 0));
    return `${prefix}${String(highest + 1).padStart(4, "0")}`;
};

const createInvoice = asyncHandler(async (req, res) => {
    const { leadId, saleId = "", covers = "sale", description = "" } = req.body;
    const amount = Number(req.body.amount);
    const issueDate = dayOf(req.body.issueDate) || today();
    const dueDate = dayOf(req.body.dueDate) || addDays(issueDate, 7);

    if (!(amount > 0)) throw new ApiError(400, "Enter an amount above zero");
    if (dueDate < issueDate) throw new ApiError(400, "The due date is before the invoice date");
    if (!["sale", "extras"].includes(covers)) throw new ApiError(400, "covers must be sale or extras");
    const client = await Client.findOne({ leadId: String(leadId || "") });
    if (!client) throw new ApiError(404, "Client not found");
    if (saleId) {
        const sale = mongoose.isValidObjectId(saleId) ? await UpsellCrossSell.findById(saleId) : null;
        if (!sale || sale.clientLeadId !== client.leadId) throw new ApiError(400, "That sale does not belong to this client");
    }

    // Two people can save at once. The unique number makes one of them try the next.
    for (let attempt = 0; ; attempt += 1) {
        try {
            const invoice = await Invoice.create({
                number: await nextInvoiceNumber(issueDate),
                leadId: client.leadId,
                upsellCrossSellId: String(saleId),
                covers,
                clientName: client.name,
                description: String(description).trim().slice(0, 1000),
                amount,
                issueDate,
                dueDate,
                createdBy: req.user?.name || req.user?.email || ""
            });
            return res.status(201).json(new ApiResponse(201, { invoice }, "Invoice created"));
        } catch (error) {
            if (error?.code !== 11000 || attempt >= 4) throw error;
        }
    }
});

/** Invoices are cancelled, not deleted, so numbers never go missing. */
const cancelInvoice = asyncHandler(async (req, res) => {
    const invoice = mongoose.isValidObjectId(req.params.id)
        ? await Invoice.findByIdAndUpdate(req.params.id, { $set: { status: "cancelled" } }, { new: true })
        : null;
    if (!invoice) throw new ApiError(404, "Invoice not found");
    return res.status(200).json(new ApiResponse(200, { invoice }, "Invoice cancelled"));
});

export { cancelInvoice, createInvoice, getBillableSales, getFinanceOverview };
