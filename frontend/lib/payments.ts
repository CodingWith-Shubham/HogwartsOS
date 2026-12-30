/**
 * One set of payment rules, shared by New Sales, Repeat Sales and Clients, so the
 * same sale shows the same balance wherever it is opened.
 */

const VERIFIED = [
  'payment verified',
  'payment confirmed',
  'payment completed',
  'final payment completed',
  'full payment completed',
  'screenshot verified',
  'cash received',
  'confirmed',
  'verified',
];
const TO_VERIFY = [
  'screenshot received',
  'screenshot uploaded',
  'screenshot uploaded - pending verification',
  'pending verification',
  'payment under review',
];
const EXTRA_LABELS = ['addon payment', 'addon', 'revision addon'];

/** Payments arrive in camelCase from the backend and snake_case from older screens. */
export const readPayment = (p: any, camel: string, snake: string) => String(p?.[camel] ?? p?.[snake] ?? '').trim();

const statusOf = (p: any) => readPayment(p, 'paymentStatus', 'payment_status').toLowerCase();

/** Money we have confirmed. Cash is confirmed by whoever collected it. */
export const isVerifiedPayment = (p: any) =>
  VERIFIED.includes(statusOf(p)) || readPayment(p, 'paymentMode', 'payment_mode').toLowerCase() === 'cash';

/** The client has sent proof and someone still has to check it. */
export const isPaymentToVerify = (p: any) =>
  Boolean(p) &&
  !isVerifiedPayment(p) &&
  (TO_VERIFY.includes(statusOf(p)) || readPayment(p, 'screenshotUrl', 'screenshot_url') !== '');

/** The client has been asked to pay and has not sent proof yet. */
export const isPaymentAwaitingProof = (p: any) =>
  Boolean(p) && !isVerifiedPayment(p) && !isPaymentToVerify(p);

/** Charges for extras on a booking. They are paid on top of the price of the sale. */
export const isAddonPayment = (p: any) =>
  EXTRA_LABELS.includes(readPayment(p, 'installmentLabel', 'installment_label').toLowerCase());

/** The repeat sale a payment belongs to, or '' for the client's original project. */
export const paymentSaleId = (p: any) => readPayment(p, 'upsellCrossSellId', 'upsell_crosssell_id');

/** Only the payments of the original project (no sale id) or of one repeat sale. */
export const paymentsForSale = <T,>(payments: T[], saleId = '') => payments.filter((p) => paymentSaleId(p) === saleId);

const amountOf = (p: any) => {
  const amount = Number(p?.amount ?? 0);
  return Number.isFinite(amount) ? amount : 0;
};

export interface SaleBalance {
  /** Verified money towards the price of the sale. */
  collected: number;
  /** Verified money for extras, charged on top of the price. */
  extras: number;
  remaining: number;
}

const SETTLED = ['final payment completed', 'full payment completed', 'payment completed'];

/**
 * Balance of ONE sale. Pass every payment of the client; only those tagged with
 * `saleId` count. `status` matters only for old records closed without itemised payments.
 */
export function saleBalance({
  payments,
  cost,
  saleId = '',
  status = '',
}: {
  payments: any[];
  cost: number;
  saleId?: string;
  status?: string;
}): SaleBalance {
  let collected = 0;
  let extras = 0;
  const own = paymentsForSale(payments, saleId);
  own.filter(isVerifiedPayment).forEach((p) => {
    if (isAddonPayment(p)) extras += amountOf(p);
    else collected += amountOf(p);
  });
  // A payment on record that was never verified means the money is still owed, whatever the status says.
  const settled = own.every(isAddonPayment) && SETTLED.includes(status.trim().toLowerCase());
  return { collected, extras, remaining: settled || !(cost > 0) ? 0 : Math.max(0, cost - collected) };
}

export interface ClientSale {
  /** '' for the original project, otherwise the repeat sale id. */
  id: string;
  cost: number;
  status?: string;
  /** The client turned the proposal down, so nothing is owed for it. */
  declined?: boolean;
}

/** Add-ons and extra revisions priced and sent to the client, but not paid yet. */
export const extrasDueFor = (openExtras: any[], saleId = '') =>
  paymentsForSale(openExtras, saleId).reduce((sum, p) => sum + amountOf(p), 0);

/**
 * Everything a client owes and has paid, sale by sale, with one total.
 * `openExtras` comes with the payments from the backend, for this client only.
 */
export function clientAccount<T extends ClientSale>(payments: any[], sales: T[], openExtras: any[] = []) {
  const rows = sales.map((sale) => {
    const balance = saleBalance({ payments, cost: sale.cost, saleId: sale.id, status: sale.status });
    const cost = sale.declined ? 0 : sale.cost;
    const extrasDue = extrasDueFor(openExtras, sale.id);
    return {
      ...sale,
      ...balance,
      extrasDue,
      remaining: (sale.declined ? 0 : balance.remaining) + extrasDue,
      total: cost + balance.extras + extrasDue,
    };
  });
  const known = new Set(sales.map((s) => s.id));
  // Payments of a repeat sale that has since been deleted still count as money received.
  const orphaned = payments
    .filter((p) => isVerifiedPayment(p) && !known.has(paymentSaleId(p)))
    .reduce((sum, p) => sum + amountOf(p), 0);
  const total = (key: 'total' | 'collected' | 'extras' | 'extrasDue' | 'remaining') => rows.reduce((sum, r) => sum + r[key], 0);
  return {
    rows,
    orphaned,
    sold: total('total') - total('extras') - total('extrasDue'),
    /** Every sale at its price, plus extras (paid or not) and money received for deleted orders. */
    total: total('total') + orphaned,
    collected: total('collected') + total('extras') + orphaned,
    outstanding: total('remaining'),
  };
}
