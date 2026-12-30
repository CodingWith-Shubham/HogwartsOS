/** Backend twin of frontend/lib/payments.ts. Keep the two lists the same. */
const VERIFIED = [
    "payment verified", "payment confirmed", "payment completed", "final payment completed",
    "full payment completed", "screenshot verified", "cash received", "confirmed", "verified"
];
const EXTRA_LABELS = ["addon payment", "addon", "revision addon"];

const lower = (value) => String(value || "").trim().toLowerCase();

/** Money we have confirmed. Everything else is only asked for, or waiting for a check. */
export const isVerifiedPayment = (p) => VERIFIED.includes(lower(p?.paymentStatus)) || lower(p?.paymentMode) === "cash";

/** Extras on a booking, paid on top of the price of the sale. */
export const isAddonPayment = (p) => EXTRA_LABELS.includes(lower(p?.installmentLabel));
