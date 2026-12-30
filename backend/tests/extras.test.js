// Checks which shoot add-ons and extra revisions count as owed, without a database.
// Run: node tests/extras.test.js
import assert from "node:assert/strict";
import { buildInvoices } from "../src/utils/finance.js";
import { needsPricing, openExtras } from "../src/utils/extras.js";

const shoot = (over) => ({
    shootId: "S1", leadId: "L1", upsellCrossSellId: "", addonHasAddons: "yes", additionalCost: "1500",
    addonPaymentStatus: "price_set", bookingStatus: "confirmed", createdAt: "2026-08-01T06:00:00Z", ...over
});
const edit = (over) => ({ taskId: "T1", editId: "E1", shootId: "S1", leadId: "L1", extraRevisionCost: "700", addonPaymentStatus: "price_set", createdAt: "2026-08-01T06:00:00Z", ...over });
const owed = (input) => openExtras({ shoots: [], ...input }).reduce((sum, x) => sum + x.amount, 0);

const tests = {
    "managers are told once when extras are saved, and again only if they change": () => {
        const none = shoot({ addonHasAddons: "no", addonPaymentStatus: "", extraCamera: "0" });
        const used = { ...none, addonHasAddons: "true", extraCamera: "1" };
        assert.equal(needsPricing(none, used), true);
        assert.equal(needsPricing(used, { ...used, shootNotes: "x" }), false);
        assert.equal(needsPricing(used, { ...used, extraCamera: "2" }), true);
        assert.equal(needsPricing(none, { ...used, addonPaymentStatus: "price_set" }), false);
    },
    "a priced add-on is owed until it is verified": () => {
        assert.equal(owed({ shoots: [shoot()] }), 1500);
        assert.equal(owed({ shoots: [shoot({ addonPaymentStatus: "screenshot_received" })] }), 1500);
        assert.equal(owed({ shoots: [shoot({ addonPaymentStatus: "Verified" })] }), 0);
    },
    "extras without a price, or a price never sent, are not owed": () => {
        assert.equal(owed({ shoots: [shoot({ additionalCost: "0", addonPaymentStatus: "" })] }), 0);
        assert.equal(owed({ shoots: [shoot({ addonPaymentStatus: "pending" })] }), 0);
        assert.equal(owed({ shoots: [shoot({ addonHasAddons: "no" })] }), 0);
    },
    "a cancelled shoot owes nothing unless proof was sent": () => {
        assert.equal(owed({ shoots: [shoot({ bookingStatus: "cancelled" })] }), 0);
        assert.equal(owed({ shoots: [shoot({ bookingStatus: "cancelled", addonScreenshot: "/x.png" })] }), 1500);
    },
    "an extra revision belongs to the sale its shoot was for": () => {
        const [row] = openExtras({ shoots: [shoot({ addonHasAddons: "no", upsellCrossSellId: "U1" })], tasks: [edit()] });
        assert.equal(row.upsellCrossSellId, "U1");
        assert.equal(row.amount, 700);
    },
    "a project split into tasks is not counted twice": () => {
        assert.equal(owed({ tasks: [edit()], projects: [edit({ taskId: undefined })] }), 700);
        assert.equal(owed({ projects: [edit({ taskId: undefined })] }), 700);
    },
    "finance shows the extra as billed and unpaid": () => {
        const [row] = buildInvoices({ invoices: [], payments: openExtras({ shoots: [shoot({ addonPricedAt: "2026-08-18T06:00:00Z" })] }), day: "2026-08-20" });
        assert.deepEqual([row.amount, row.due, row.covers, row.status, row.issueDate], [1500, 1500, "extras", "unpaid", "2026-08-18"]);
    }
};
let passed = 0;
for (const [name, run] of Object.entries(tests)) { run(); passed += 1; console.log("ok ", name); }
console.log(`${passed} passed`);
process.exit(0);
