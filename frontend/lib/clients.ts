// Statuses a lead can only reach after its first payment is verified.
const POST_PAYMENT_STATUSES = [
  'Payment Verified',
  'Payment Completed',
  'Payment Confirmed',
  'Shoot Scheduled',
  'Footage Received',
  'Editing',
  'Draft Sent',
  'Revision Requested',
  'Delivered',
  'Closed',
];

/** A lead becomes a client once its first payment is verified, or if it was added as one. */
export function isClientRecord(lead: {
  isExistingClient?: boolean;
  hasVerifiedPayment?: boolean;
  status?: string;
}): boolean {
  return Boolean(
    lead?.isExistingClient || lead?.hasVerifiedPayment || POST_PAYMENT_STATUSES.includes((lead?.status || '').trim())
  );
}
