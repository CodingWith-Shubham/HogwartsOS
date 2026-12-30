// Runs the real app on an in-memory database. AiSensy and Claude are replaced, so nothing is sent.
// Run: node tests/whatsapp.test.js
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import webpush from "web-push";

const vapid = webpush.generateVAPIDKeys();
Object.assign(process.env, {
    MONGO_URI: "", ACCESS_TOKEN_SECRET: "test", N8N_SECRET: "n8n-test", EMAIL_USER: "", EMAIL_PASS: "",
    VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey,
    AISENSY_PROJECT_ID: "p1", AISENSY_API_PASSWORD: "pwd", AISENSY_WEBHOOK_SECRET: "shh",
    AISENSY_API_BASE: "https://aisensy.test", ANTHROPIC_API_KEY: "test",
    // Set, so a real key in .env is never picked up.
    AISENSY_CAMPAIGN_KEY: "", AISENSY_CAMPAIGN_URL: ""
});

// Every call that leaves this machine lands here.
const realFetch = globalThis.fetch;
const outbox = [];
const campaigns = [];
let refuse = false;
const TEMPLATES = [{ name: "shoot_reminder", status: "APPROVED", type: "TEXT", language: "English", text: "Hi {{1}}, shoot on {{2}} at {{3}}", total_parameters: 3 }];
globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("http://127.0.0.1")) return realFetch(url, options);
    if (String(url) === "https://aisensy.test/campaign") {
        if (refuse) return Response.json({ message: "Campaign is not live" }, { status: 400 });
        campaigns.push(JSON.parse(options.body));
        return Response.json({ success: "true", submitted_message_id: `camp-${campaigns.length}` });
    }
    if (!String(url).startsWith("https://aisensy.test/p1/")) throw new Error(`Unexpected call to ${url}`);
    if (String(url).includes("wa_template")) return Response.json(TEMPLATES);
    if (refuse) return Response.json({ message: "No credits" }, { status: 402 });
    outbox.push(JSON.parse(options.body));
    return Response.json({ messages: [{ id: `out-${outbox.length}` }] });
};

const db = await MongoMemoryServer.create();
await mongoose.connect(db.getUri());
const { default: app } = await import("../src/app.js");
const { User } = await import("../src/models/user.models.js");
const { Client } = await import("../src/models/client.models.js");
const { Payment } = await import("../src/models/payment.models.js");
const { Shoot } = await import("../src/models/shoot.models.js");
const { WhatsappConversation, WhatsappMessage, WhatsappSettings } = await import("../src/models/whatsapp.models.js");
const { normalizePhone, phonePattern } = await import("../src/services/aisensy.service.js");
const { answerWithAi, receiveMessage } = await import("../src/services/whatsapp.service.js");
const { dueReminders, runAutomaticReminders } = await import("../src/services/whatsappReminders.service.js");
const { readAnswer } = await import("../src/services/whatsappAi.service.js");
const { addDays, today } = await import("../src/utils/dates.js");
await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).init()));

const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}/api/v1`;

const tokenFor = async (name, role) => {
    const _id = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id, name, username: name.toLowerCase(), email: `${name.toLowerCase()}@example.test`, role });
    return jwt.sign({ _id }, process.env.ACCESS_TOKEN_SECRET);
};
const manager = await tokenFor("Mira", "manager");
const sales = await tokenFor("Sam", "sales");
const editor = await tokenFor("Ed", "editor");
const api = async (token, path, method = "GET", body) => {
    const res = await fetch(`${base}/${path}`, {
        method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body)
    });
    const json = await res.json();
    return { status: res.status, message: json.message, data: json.data };
};
const hook = async (body, secret = "shh") => {
    const raw = JSON.stringify(body);
    return (await fetch(`${base}/whatsapp/webhook`, {
        method: "POST", body: raw,
        headers: { "Content-Type": "application/json", "X-AiSensy-Signature": createHmac("sha256", secret).update(raw).digest("hex") }
    })).status;
};
const meta = (id, from, body, at = Date.now()) => ({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: {
        contacts: [{ wa_id: from, profile: { name: "Nisha" } }],
        messages: [{ id, from, type: "text", text: { body }, timestamp: String(Math.floor(at / 1000)) }]
    } }] }]
});
const incoming = (id, phone, text, extra = {}) => ({ externalId: id, phone, name: "New", from: "client", type: "text", text, mediaId: "", mediaUrl: "", at: new Date(), ...extra });
const NO_TIMER = { aiWaitMs: 10_000_000 };
const conv = (phone) => WhatsappConversation.findOne({ phone });

const tests = {
    "phone numbers are tidied": () => {
        ["98765 43210", "09876543210", "+91 98765-43210", "919876543210"].forEach((v) => assert.equal(normalizePhone(v), "919876543210"));
        assert.equal(normalizePhone("n/a"), "");
        // With a plus the country code is already there.
        assert.equal(normalizePhone("+65 8123 4567"), "6581234567");
        assert.equal(normalizePhone("+971501234567"), "971501234567");
        assert.equal(normalizePhone("+9876543210"), "919876543210");
        const same = phonePattern("+919876543210");
        ["9876543210", "98765 43210", "09876543210", "919876543210", "+91 98765-43210"].forEach((v) => assert.ok(same.test(v), v));
        ["9876543211", "919876543", "+65 8123 4567"].forEach((v) => assert.ok(!same.test(v), v));
        assert.ok(phonePattern("+6581234567").test("+65 8123 4567"));
        assert.ok(!phonePattern("+6581234567").test("+91 6581234567"));
    },
    "a webhook with a wrong signature is refused": async () => {
        assert.equal(await hook(meta("x", "919000000001", "hi"), "wrong"), 401);
        assert.equal(await WhatsappMessage.countDocuments(), 0);
    },
    "a message is stored once, also when delivered twice, and finds its client": async () => {
        await Client.create({ leadId: "L1", name: "Asha", phoneNumber: "+91 90000 00001", assignedTo: "Sam", date: "01/01/2026" });
        await Client.create({ leadId: "L2", name: "Bela", phoneNumber: "9000000002", assignedTo: "Other", date: "01/01/2026" });
        assert.equal(await hook(meta("in-1", "919000000001", "hello")), 200);
        assert.equal(await hook(meta("in-1", "919000000001", "hello")), 200);
        const c = await conv("919000000001");
        assert.equal(c.leadId, "L1");
        assert.equal(c.unread, 1);
        assert.equal(await WhatsappMessage.countDocuments({ conversationId: c._id }), 1);
    },
    "AiSensy's own message format is read as well": async () => {
        assert.equal(await hook({ topic: "message", data: { message: { id: "p-1", phone_number: "919000000002", sender: "USER", message_type: "TEXT", message_content: { text: "price?" }, sent_at: Date.now() } } }), 200);
        assert.equal((await conv("919000000002")).lastText, "price?");
    },
    "sales see their own clients only, editors nothing": async () => {
        assert.deepEqual((await api(sales, "whatsapp/conversations")).data.conversations.map((c) => c.leadId), ["L1"]);
        assert.equal((await api(manager, "whatsapp/conversations")).data.conversations.length, 2);
        assert.equal((await api(sales, `whatsapp/conversations/${(await conv("919000000002"))._id}/messages`)).status, 403);
        assert.equal((await api(editor, "whatsapp/conversations")).status, 403);
        assert.equal((await api(sales, "whatsapp/settings", "PUT", {})).status, 403);
    },
    "a reply goes out and its status only moves forward": async () => {
        const c = await conv("919000000001");
        assert.equal((await api(sales, `whatsapp/conversations/${c._id}/messages`, "POST", { text: "Hi Asha" })).status, 201);
        assert.equal(outbox.at(-1).to, "919000000001");
        const status = (s) => hook({ entry: [{ changes: [{ value: { statuses: [{ id: "out-1", status: s }] } }] }] });
        await status("read");
        await status("delivered");
        assert.equal((await WhatsappMessage.findOne({ externalId: "out-1" })).status, "read");
        assert.equal((await conv("919000000001")).unread, 0);
    },
    "after 24 hours only a template can be sent": async () => {
        const c = await conv("919000000001");
        await WhatsappConversation.updateOne({ _id: c._id }, { lastInboundAt: new Date(Date.now() - 25 * 3600e3) });
        const path = `whatsapp/conversations/${c._id}/messages`;
        const before = outbox.length;
        assert.equal((await api(manager, path, "POST", { text: "late" })).status, 409);
        assert.equal((await api(manager, path, "POST", { template: { name: "shoot_reminder", params: ["a"] } })).status, 400);
        assert.equal(outbox.length, before);
        assert.equal((await api(manager, path, "POST", { template: { name: "shoot_reminder", params: ["Asha", "1 May", "10:00"] } })).status, 201);
        assert.equal(outbox.at(-1).template.components[0].parameters.length, 3);
    },
    "a refused message stays visible with the reason": async () => {
        const c = await conv("919000000002");
        refuse = true;
        const res = await api(manager, `whatsapp/conversations/${c._id}/messages`, "POST", { text: "hello" });
        refuse = false;
        assert.equal(res.status, 502);
        assert.equal((await WhatsappMessage.findOne({ conversationId: c._id, status: "failed" })).error, "No credits");
    },
    "AI replies are off until switched on, and need facts": async () => {
        await receiveMessage(incoming("n-0", "919000000010", "hi"), NO_TIMER);
        assert.equal((await conv("919000000010")).mode, "staff");
        assert.equal((await api(manager, "whatsapp/settings", "PUT", { aiEnabled: true })).status, 400);
        assert.equal((await api(manager, "whatsapp/settings", "PUT", { aiEnabled: true, aiFacts: "Open 10 to 7" })).status, 200);
    },
    "AI answers a new enquiry, never an existing number": async () => {
        await receiveMessage(incoming("n-1", "919000000011", "hi"), NO_TIMER);
        await receiveMessage(incoming("n-2", "919000000010", "again"), NO_TIMER);
        assert.equal((await conv("919000000010")).mode, "staff");
        const c = await conv("919000000011");
        assert.equal(c.mode, "ai");
        const m = await WhatsappMessage.findOne({ externalId: "n-1" });
        const before = outbox.length;
        const draft = async () => ({ reply: "What would you like to record?", handOver: false, reason: "" });
        await Promise.all([answerWithAi(c._id, m._id, draft), answerWithAi(c._id, m._id, draft)]);
        assert.equal(outbox.length, before + 1);
    },
    "AI leaves a lead with a proposal to the team, and an old message keeps its time": async () => {
        await Client.create({ leadId: "L3", name: "Chet", phoneNumber: "9000000030", proposalSent: true, date: "01/01/2026" });
        const at = new Date(Date.now() - 30 * 3600e3);
        await receiveMessage(incoming("k-1", "919000000030", "hi", { at }), NO_TIMER);
        const c = await conv("919000000030");
        assert.equal(c.mode, "staff");
        assert.equal(c.lastMessageAt.getTime(), at.getTime());
    },
    "AI answers only the newest of several messages": async () => {
        const c = await conv("919000000011");
        const first = await receiveMessage(incoming("n-3", c.phone, "a podcast"), NO_TIMER);
        await new Promise((r) => setTimeout(r, 5));
        await receiveMessage(incoming("n-4", c.phone, "4 episodes"), NO_TIMER);
        const before = outbox.length;
        await answerWithAi(c._id, first._id, async () => ({ reply: "x", handOver: false, reason: "" }));
        assert.equal(outbox.length, before);
    },
    "AI stays silent when a colleague steps in while it is thinking": async () => {
        const c = await conv("919000000011");
        const m = await WhatsappMessage.findOne({ externalId: "n-4" });
        const before = outbox.length;
        await answerWithAi(c._id, m._id, async () => {
            await api(manager, `whatsapp/conversations/${c._id}/take-over`, "POST", {});
            return { reply: "too late", handOver: false, reason: "" };
        });
        assert.equal(outbox.length, before);
        assert.equal((await conv(c.phone)).mode, "staff");
    },
    "AI hands over on request, on an error, on a refusal and at its limit": async () => {
        const run = async (n, draft, set = {}) => {
            const m = await receiveMessage(incoming(`h-${n}`, `91900000002${n}`, "hi"), NO_TIMER);
            await WhatsappConversation.updateOne({ _id: m.conversationId }, set);
            await answerWithAi(m.conversationId, m._id, draft);
            return WhatsappConversation.findById(m.conversationId);
        };
        const asked = await run(1, async () => ({ reply: "A colleague will continue here.", handOver: true, reason: "Asked for a price" }));
        assert.deepEqual([asked.mode, asked.handoverReason, asked.unread], ["staff", "Asked for a price", 1]);
        assert.equal((await run(2, async () => { throw new Error("down"); })).mode, "staff");
        assert.equal((await run(3, async () => assert.fail("must not be called"), { aiReplies: 6 })).mode, "staff");
        assert.deepEqual(readAnswer({ stop_reason: "refusal", content: [] }).handOver, true);
        assert.deepEqual(readAnswer({ stop_reason: "end_turn", content: [{ type: "text", text: "{bad" }] }).handOver, true);
    },
    "reminders are found, sent once, and automatic only when switched on": async () => {
        const day = today();
        await Shoot.collection.insertMany([
            { shootId: "S1", leadId: "L1", clientName: "Asha", shootDate: addDays(day, 1), shootStartTime: "10:00", bookingStatus: "confirmed" },
            { shootId: "S2", leadId: "L1", clientName: "Asha", shootDate: addDays(day, 1), bookingStatus: "tentative" },
            { shootId: "S3", leadId: "L2", clientName: "Bela", shootDate: addDays(day, 1), shootStartTime: "11:00", bookingStatus: "confirmed" }
        ]);
        await Payment.collection.insertMany([
            { paymentId: "P1", leadId: "L1", amount: 5000, paymentStatus: "Pending", paymentLinkSentAt: `${addDays(day, -3)}T10:00:00Z` },
            { paymentId: "P2", leadId: "L1", amount: 5000, paymentStatus: "Payment Verified", paymentLinkSentAt: `${addDays(day, -3)}T10:00:00Z` }
        ]);
        assert.deepEqual((await dueReminders()).map((r) => r.key).sort(), ["payment:P1", `shoot:S1:${addDays(day, 1)}`, `shoot:S3:${addDays(day, 1)}`]);
        assert.equal((await api(sales, "whatsapp/reminders")).data.reminders.length, 2);
        const noon = new Date(`${day}T06:30:00Z`);
        assert.equal(await runAutomaticReminders(noon), 0);
        assert.equal((await api(manager, "whatsapp/reminders", "POST", { key: "payment:P1" })).status, 400);
        assert.equal((await api(manager, "whatsapp/reminders", "POST", { key: "payment:P1", manual: true })).status, 200);
        await api(manager, "whatsapp/settings", "PUT", { reminders: { shoot: { template: "shoot_reminder", language: "en", auto: true } } });
        assert.equal(await runAutomaticReminders(new Date(`${day}T20:00:00Z`)), 0);
        const counts = await Promise.all([runAutomaticReminders(noon), runAutomaticReminders(noon)]);
        assert.equal(counts[0] + counts[1], 2);
        assert.equal((await dueReminders()).length, 0);
    },
    "on the BASIC plan reminders go out as campaigns, and the inbox stays closed": async () => {
        const saved = { id: process.env.AISENSY_PROJECT_ID, pwd: process.env.AISENSY_API_PASSWORD };
        const day = addDays(today(), 1);
        await Client.create({ leadId: "L9", name: "Omar", phoneNumber: "+971501234567", assignedTo: "Sam", date: "01/01/2026" });
        await Shoot.collection.insertOne({ shootId: "S-basic", leadId: "L9", clientName: "Omar", shootDate: day, shootStartTime: "11:00", bookingStatus: "confirmed" });
        const send = () => api(manager, "whatsapp/reminders", "POST", { key: `shoot:S-basic:${day}` });
        delete process.env.AISENSY_PROJECT_ID;
        delete process.env.AISENSY_API_PASSWORD;
        try {
            assert.equal((await send()).status, 503);
            Object.assign(process.env, { AISENSY_CAMPAIGN_KEY: "secret-key", AISENSY_CAMPAIGN_URL: "https://aisensy.test/campaign" });
            const { data } = await api(manager, "whatsapp/settings");
            assert.equal(data.connected, false);
            assert.equal(data.campaigns, true);
            assert.ok(!JSON.stringify(data).includes("secret-key"));
            assert.equal((await api(manager, "whatsapp/settings", "PUT", { reminders: { shoot: { template: "crm_shoot", auto: false } } })).status, 200);
            const before = outbox.length;
            refuse = true;
            const refused = await send();
            refuse = false;
            assert.equal(refused.status, 502);
            assert.equal(refused.message, "Campaign is not live");
            assert.equal((await send()).status, 200);
            assert.equal((await send()).status, 404);
            assert.equal(campaigns.length, 1);
            const [sent] = campaigns;
            assert.equal(sent.campaignName, "crm_shoot");
            assert.equal(sent.destination, "+971501234567");
            assert.equal(sent.userName, "Omar");
            assert.equal(sent.templateParams.length, 3);
            assert.equal(sent.templateParams[2], "11:00");
            const c = await conv("971501234567");
            assert.equal((await api(manager, `whatsapp/conversations/${c._id}/messages`, "POST", { text: "hi" })).status, 503);
            assert.equal(outbox.length, before);
        } finally {
            refuse = false;
            delete process.env.AISENSY_CAMPAIGN_KEY;
            Object.assign(process.env, { AISENSY_PROJECT_ID: saved.id, AISENSY_API_PASSWORD: saved.pwd });
        }
    },
    "staff can remind any client and change the details first": async () => {
        const day = today();
        await Client.create({ leadId: "L20", name: "Tara", phoneNumber: "9000000020", assignedTo: "Mira", cost: 50000, date: "01/01/2026" });
        await Shoot.collection.insertOne({ shootId: "S-today", leadId: "L20", clientName: "Tara", shootDate: day, shootStartTime: "16:00", bookingStatus: "confirmed" });
        await Payment.collection.insertOne({ paymentId: "P20", leadId: "L20", amount: 20000, paymentStatus: "Link Sent", paymentLinkSentAt: `${addDays(day, -3)}T10:00:00Z` });
        await api(manager, "whatsapp/settings", "PUT", { reminders: {
            shoot: { template: "crm_shoot", auto: true }, payment: { template: "crm_payment", auto: false }, draft: { template: "", auto: false }
        } });
        const remind = (type, fields, leadId = "L20", token = manager) => api(token, "whatsapp/reminders/client", "POST", { leadId, type, fields });
        const mine = async () => (await dueReminders()).filter((r) => r.leadId === "L20").map((r) => r.key).sort();
        const lastParams = () => outbox.at(-1).template.components[0].parameters.map((p) => p.text);

        // Today's shoot is listed for staff, and the timer leaves it alone.
        assert.deepEqual(await mine(), ["payment:P20", `shoot:S-today:${day}`]);
        await runAutomaticReminders(new Date(`${day}T06:30:00Z`));
        assert.equal((await mine()).length, 2);

        const before = outbox.length;
        const bad = [
            ["payment", { name: "Tara", amount: 0 }], ["payment", { name: "Tara", amount: "abc" }], ["payment", { name: " ", amount: 5 }],
            ["shoot", { name: "Tara", date: "2027-02-31", time: "10:00" }], ["shoot", { name: "Tara", date: "2027-13-01", time: "10:00" }], ["shoot", { name: "Tara", date: day, time: "" }],
            ["draft", { name: "Tara", work: "" }], ["toString", { name: "Tara" }], ["draft", { name: "Tara", work: "Reel" }]
        ];
        for (const [type, fields] of bad) assert.equal((await remind(type, fields)).status, 400, `${type} ${JSON.stringify(fields)}`);
        assert.equal((await remind("payment", { name: "Tara", amount: 5 }, "nobody")).status, 404);
        assert.equal((await remind("payment", { name: "Tara", amount: 5 }, "L20", sales)).status, 403);
        assert.equal(outbox.length, before);

        // An edited amount goes out as typed, and replaces the listed reminder.
        assert.equal((await remind("payment", { name: "Tara\nK", amount: 45000 })).status, 200);
        assert.deepEqual(lastParams(), ["Tara K", "₹45,000"]);
        assert.deepEqual(await mine(), [`shoot:S-today:${day}`]);
        assert.equal((await remind("payment", { name: "Tara K", amount: 45000 })).status, 409);
        assert.equal((await remind("payment", { name: "Tara K", amount: 40000 })).status, 200);
        assert.equal((await Payment.findOne({ paymentId: "P20" })).amount, 20000);

        // A listed reminder can be edited too, and still goes out once.
        const edited = { key: `shoot:S-today:${day}`, fields: { name: "Tara", date: "2027-02-01", time: "5 PM" } };
        assert.equal((await api(manager, "whatsapp/reminders", "POST", edited)).status, 200);
        assert.deepEqual(lastParams(), ["Tara", "1 February 2027", "5 PM"]);
        assert.equal((await api(manager, "whatsapp/reminders", "POST", edited)).status, 404);
        const { data } = await api(manager, "whatsapp/reminders");
        assert.deepEqual(data.ready, { shoot: true, payment: true, draft: false });
    },
    "payment needs proof before a person can verify it": async () => {
        await Payment.create({ paymentId: "P9", leadId: "L1", amount: 100, paymentStatus: "Pending" });
        assert.equal((await api(sales, "payments/P9/verify", "PUT", { paymentStatus: "Payment Verified" })).status, 400);
        assert.notEqual((await Payment.findOne({ paymentId: "P9" })).paymentStatus, "Payment Verified");
        const ok = await api(sales, "payments/P9/verify", "PUT", { paymentStatus: "Payment Verified", screenshotUrl: "/x.png" });
        assert.equal(ok.status, 200, ok.message);
    },
    "a tentative hold does not move the lead, and finance is for managers": async () => {
        const before = (await Client.findOne({ leadId: "L2" })).status;
        const res = await api(sales, "shoots", "POST", {
            shootId: "S9", leadId: "L2", clientName: "Bela", contactNum: "9000000002", email: "b@example.test",
            shootDate: addDays(today(), 9), shootStartTime: "10:00", shootEndTime: "12:00", studioRoom: "Studio 1", bookingStatus: "tentative"
        });
        assert.equal(res.status, 201, res.message);
        assert.equal((await Client.findOne({ leadId: "L2" })).status, before);
        assert.equal((await api(sales, "finance/overview")).status, 403);
        const overview = await api(manager, "finance/overview");
        assert.equal(overview.status, 200, overview.message);
    },
    "extras move to a rescheduled booking once": async () => {
        await Shoot.updateOne({ shootId: "S9" }, { $set: { additionalCost: 700, addonHasAddons: "yes", bookingStatus: "cancelled" } });
        await api(sales, "shoots", "POST", {
            shootId: "S10", leadId: "L2", clientName: "Bela", contactNum: "9000000002", email: "b@example.test",
            shootDate: addDays(today(), 10), shootStartTime: "10:00", shootEndTime: "12:00", studioRoom: "Studio 1", bookingStatus: "tentative"
        });
        const payments = await Payment.countDocuments();
        const res = await api(sales, "shoots/S10", "PUT", { carryExtrasFrom: "S9" });
        assert.equal(res.status, 200, res.message);
        assert.equal(Number((await Shoot.findOne({ shootId: "S10" })).additionalCost), 700);
        assert.equal((await Shoot.findOne({ shootId: "S9" })).addonHasAddons, "no");
        assert.equal(await Payment.countDocuments(), payments);
    }
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
    try {
        await test();
        console.log(`PASS ${name}`);
    } catch (error) {
        failed += 1;
        console.error(`FAIL ${name}\n`, error);
    }
}
server.close();
await mongoose.disconnect();
await db.stop();
process.exit(failed ? 1 : 0);
