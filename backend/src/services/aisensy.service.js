import { createHmac, timingSafeEqual } from "crypto";
import { ApiError } from "../utils/api-error.js";

// AiSensy Project API: https://aisensy.stoplight.io/docs/project-api
const BASE = process.env.AISENSY_API_BASE || "https://apis.aisensy.com/project-apis/v1/project";

export const isConnected = () => Boolean(process.env.AISENSY_PROJECT_ID && process.env.AISENSY_API_PASSWORD);

/** The BASIC plan has no Project API. Its campaign key can send templates, but nothing comes back. */
export const usesCampaigns = () => !isConnected() && Boolean(process.env.AISENSY_CAMPAIGN_KEY);
export const canSendReminders = () => isConnected() || usesCampaigns();

const request = async (url, { headers, ...options }) => {
    let res;
    try {
        res = await fetch(url, {
            ...options,
            headers: { Accept: "application/json", "Content-Type": "application/json", ...headers },
            signal: AbortSignal.timeout(20_000)
        });
    } catch {
        throw new ApiError(502, "AiSensy did not respond");
    }
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new ApiError(502, String(body.message || body.error?.message || `AiSensy refused the request (${res.status})`));
    }
    return res;
};

const call = async (path, options = {}) => {
    if (!isConnected()) throw new ApiError(503, "WhatsApp is not connected yet");
    return request(`${BASE}/${process.env.AISENSY_PROJECT_ID}/${path}`, { ...options, headers: { "X-AiSensy-Project-API-Pwd": process.env.AISENSY_API_PASSWORD } });
};

/** https://aisensy.com/tutorials/api-reference-docs */
const sendCampaign = async (phone, { name, userName, params }) => {
    const res = await request(process.env.AISENSY_CAMPAIGN_URL || "https://backend.aisensy.com/campaign/t1/api/v2", {
        method: "POST",
        body: JSON.stringify({
            apiKey: process.env.AISENSY_CAMPAIGN_KEY, campaignName: name, destination: `+${phone}`,
            userName: userName || phone, source: "CRM", templateParams: params.map(String)
        })
    });
    const data = await res.json().catch(() => ({}));
    if (String(data.success) === "false") throw new ApiError(502, String(data.message || data.errorMessage || "AiSensy refused the reminder"));
    return data.submitted_message_id || "";
};

const send = async (body) => {
    const res = await call("messages", { method: "POST", body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return data.messages?.[0]?.id || "";
};

/** Free text. WhatsApp only allows it within 24 hours of the client's last message. */
export const sendText = (phone, text) => send({ to: phone, type: "text", recipient_type: "individual", text: { body: text } });

/** An approved template. Allowed at any time. With a campaign key, `name` is the API campaign's name. */
export const sendTemplate = (phone, { name, language = "en", params = [], userName = "" }) =>
    usesCampaigns() ? sendCampaign(phone, { name, userName, params }) : send({
        to: phone,
        type: "template",
        recipient_type: "individual",
        template: {
            name,
            language: { policy: "deterministic", code: language },
            components: params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text: String(text) })) }] : []
        }
    });

const LANGUAGE_CODES = { english: "en", "english (us)": "en_US", "english (uk)": "en_GB", hindi: "hi" };

export const listTemplates = async () => {
    const rows = await (await call("wa_template/?limit=100")).json();
    return (Array.isArray(rows) ? rows : [])
        .filter((t) => t.status === "APPROVED")
        .map((t) => ({
            name: t.name,
            text: t.text || "",
            type: t.type || "TEXT",
            language: LANGUAGE_CODES[String(t.language || "").toLowerCase()] || t.language || "en",
            params: Number(t.total_parameters) || 0
        }));
};

export const getMedia = (id) => call("get-media", { method: "POST", body: JSON.stringify({ id, responseType: "arraybuffer" }) });

/** Signature is HMAC-SHA256 of the raw body, as hex, keyed with the webhook's shared secret. */
export const isSignatureValid = (rawBody, signature, secret) => {
    if (!rawBody || !signature || !secret) return false;
    const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
    const given = Buffer.from(String(signature).trim().toLowerCase());
    return expected.length === given.length && timingSafeEqual(expected, given);
};

const digits = (value) => String(value || "").replace(/\D/g, "");

/** 98765 43210, 098765..., +91 98765... all become 919876543210. '' when it is not a phone number. */
export const normalizePhone = (value) => {
    const number = digits(value).replace(/^0+/, "");
    // A plus means the country code is there: +65 8123 4567 is Singapore, not an Indian mobile.
    if (/^\s*\+/.test(String(value || "")) && !/^9\d{9}$/.test(number)) return number.length >= 8 && number.length <= 15 ? number : "";
    if (number.length === 10) return `91${number}`;
    return number.length >= 11 && number.length <= 15 ? number : "";
};

/** Finds a number however it was typed: 98765 43210 also matches +919876543210. */
export const phonePattern = (value) => {
    const number = normalizePhone(value);
    if (!number) return new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
    const indian = number.length === 12 && number.startsWith("91");
    const spaced = [...(indian ? number.slice(2) : number)].join("\\D*");
    return new RegExp(`^\\D*${indian ? "(?:0*9\\D*1|0)?\\D*" : "(?:00)?"}${spaced}\\D*$`);
};

const metaText = (m) =>
    m.text?.body ||
    m.button?.text ||
    m.interactive?.button_reply?.title ||
    m.interactive?.list_reply?.title ||
    m[m.type]?.caption ||
    (m.type === "location" ? [m.location?.name, m.location?.address].filter(Boolean).join(", ") : "") ||
    "";

const STATUSES = ["sent", "delivered", "read", "failed"];

/**
 * Reads a webhook into messages and status changes. AiSensy documents two shapes:
 * Meta's own (Direct webhooks) and its Message object with a topic (Project webhooks).
 */
export const parseWebhook = (body) => {
    const messages = [];
    const statuses = [];
    (Array.isArray(body?.entry) ? body.entry : []).forEach((entry) =>
        (entry.changes || []).forEach(({ value = {} }) => {
            (value.messages || []).forEach((m) => {
                const contact = (value.contacts || []).find((c) => c.wa_id === m.from);
                if (m.type === "reaction") return;
                messages.push({
                    externalId: m.id,
                    phone: normalizePhone(`+${digits(m.from)}`),
                    name: contact?.profile?.name || "",
                    from: "client",
                    type: m.type === "button" || m.type === "interactive" ? "text" : m.type || "text",
                    text: metaText(m),
                    mediaId: m[m.type]?.id || "",
                    mediaUrl: "",
                    at: Number(m.timestamp) ? new Date(Number(m.timestamp) * 1000) : new Date()
                });
            });
            (value.statuses || []).forEach((s) => {
                if (STATUSES.includes(s.status)) statuses.push({ externalIds: [s.id], status: s.status, error: s.errors?.[0]?.title || "" });
            });
        })
    );

    const m = body?.data?.message;
    if (m?.id && m.phone_number) {
        const sender = String(m.sender || "").toUpperCase();
        const content = m.message_content || {};
        const type = String(m.message_type || "TEXT").toLowerCase();
        if (sender === "USER" || sender === "AGENT") {
            messages.push({
                externalId: m.id,
                phone: normalizePhone(`+${digits(m.phone_number)}`),
                name: sender === "USER" ? m.user_name || "" : "",
                from: sender === "USER" ? "client" : "staff",
                type: ["image", "video", "audio", "sticker", "location"].includes(type) ? type : type === "file" ? "document" : "text",
                text: content.text || content.title || content.caption || "",
                mediaId: "",
                mediaUrl: /^https:\/\//.test(content.url || "") ? content.url : "",
                at: Number(m.sent_at) ? new Date(Number(m.sent_at)) : new Date()
            });
        } else if (STATUSES.includes(String(m.status).toLowerCase())) {
            statuses.push({ externalIds: [m.id, m.messageId].filter(Boolean), status: String(m.status).toLowerCase(), error: "" });
        }
    }
    return { messages: messages.filter((x) => x.phone && x.externalId), statuses };
};
