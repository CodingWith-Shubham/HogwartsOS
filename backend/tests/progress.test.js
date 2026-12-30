// Checks how far a first project or repeat sale is, without a database.
// Run: node tests/progress.test.js
import assert from "node:assert/strict";
import { isEditingOnlySale, isUnpaid, repeatSaleStatus, servicesOf, workState } from "../src/utils/progress.js";

const podcast = { serviceName: "Podcast", podcastEdit: "1", reelEdit: "1" };
const shoot = (over) => ({ shootId: "S1", bookingStatus: "confirmed", driveLinkUploaded: true, isEditingOnly: false, deliverableSetIndex: 0, ...over });
const task = (over) => ({ editId: "E1", shootId: "S1", status: "Assigned", finalDelivered: false, ...over });
const status = (over) => repeatSaleStatus({
    sale: { status: "shoot_scheduled", cost: 10000, services: ["Podcast"], deliverableSets: [podcast], ...over.sale },
    shoots: over.shoots || [], tasks: over.tasks || [], projects: over.projects || [], payments: over.payments || []
});
const done = { status: "Completed" };

const tests = {
    "a booked shoot without footage stays at shoot": () => assert.equal(status({ shoots: [shoot({ driveLinkUploaded: false })] }), "shoot_scheduled"),
    "footage without an editor is shoot done": () => assert.equal(status({ shoots: [shoot()] }), "shoot_done"),
    "an assigned editor moves the sale to editing": () => assert.equal(status({ shoots: [shoot()], tasks: [task()] }), "editing"),
    "every promised edit delivered means delivered": () =>
        assert.equal(status({ shoots: [shoot()], tasks: [task(done), task({ editId: "E2", finalDelivered: true })] }), "delivered"),
    "one of two promised edits delivered is still editing": () => assert.equal(status({ shoots: [shoot()], tasks: [task(done)] }), "editing"),
    "a second episode still to film keeps the sale at shoot": () =>
        assert.equal(status({ sale: { deliverableSets: [podcast, podcast] }, shoots: [shoot()], tasks: [task()] }), "shoot_scheduled"),
    "a cancelled shoot does not count": () => assert.equal(status({ shoots: [shoot({ bookingStatus: "cancelled" })], tasks: [task()] }), "shoot_scheduled"),
    "work on another shoot does not count": () => assert.equal(status({ shoots: [shoot()], tasks: [task({ shootId: "S9" })] }), "shoot_done"),
    "only space is finished once filmed": () =>
        assert.equal(status({ sale: { deliverableSets: [{ serviceName: "Only space" }] }, shoots: [shoot()] }), "delivered"),
    "delivered by hand is never moved back": () => assert.equal(status({ sale: { status: "delivered" }, shoots: [shoot()], tasks: [task()] }), "delivered"),
    "marked paid with only a link sent is not paid": () =>
        assert.equal(status({ sale: { status: "payment_done" }, payments: [{ paymentStatus: "Link Sent" }] }), "payment_sent"),
    "a verified advance is paid": () =>
        assert.equal(status({ sale: { status: "payment_done" }, payments: [{ paymentStatus: "Payment Verified" }, { paymentStatus: "Link Sent" }] }), "payment_done"),
    "editing-only waits at paid until an editor has it": () => {
        const sale = { status: "payment_done", services: ["Reel Editing"], deliverableSets: [{ serviceName: "Only editing", reelEdit: "1" }] };
        const virtual = shoot({ isEditingOnly: true });
        assert.equal(status({ sale, shoots: [virtual] }), "payment_done");
        assert.equal(status({ sale, shoots: [virtual], tasks: [task()] }), "editing");
        assert.equal(status({ sale, shoots: [virtual], tasks: [task(done)] }), "delivered");
    },
    "the proposal decides whether a shoot is needed": () => {
        assert.equal(isEditingOnlySale({ services: ["Reel Editing"] }), true);
        assert.equal(isEditingOnlySale({ services: ["Reel Editing", "Podcast"] }), false);
        assert.equal(isEditingOnlySale({ services: ["Reel Editing"], deliverableSets: [{ serviceName: "Podcast" }] }), false);
        assert.equal(isEditingOnlySale({ services: ["Podcast"], deliverableSets: [{ serviceName: "Only editing" }] }), true);
    },
    "extras do not make a sale paid, and no payment at all proves nothing": () => {
        assert.equal(isUnpaid([]), false);
        assert.equal(isUnpaid([{ paymentStatus: "Payment Verified", installmentLabel: "Addon" }, { paymentStatus: "Link Sent" }]), true);
    },
    "a sale without services takes them from its proposal": () => {
        assert.deepEqual(servicesOf({ services: [] }), []);
        assert.deepEqual(servicesOf({ services: [], deliverableSets: [podcast, podcast] }), ["Podcast"]);
        assert.deepEqual(servicesOf({ services: ["Reel"], deliverableSets: [podcast] }), ["Reel"]);
        assert.equal(isEditingOnlySale({ services: [] }), false);
    },
    "older edits kept as one project count": () => {
        const base = { sale: { deliverableSets: [podcast] }, shoots: [shoot()], tasks: [] };
        assert.equal(workState({ ...base, projects: [{ editId: "E1", shootId: "S1", status: "In Progress" }] }), "editing");
        assert.equal(workState({ ...base, projects: [{ editId: "E1", shootId: "S1", status: "Completed" }] }), "delivered");
    }
};
for (const [name, run] of Object.entries(tests)) { run(); console.log("ok  " + name); }
console.log(`${Object.keys(tests).length} passed`);
