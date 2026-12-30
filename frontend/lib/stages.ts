/**
 * One pipeline, used everywhere: new leads and repeat sales both move through
 * the same six stages, so a stage means the same thing on every screen.
 */
export const STAGES = [
  { id: 'lead', label: 'Lead', hint: 'Not pitched yet' },
  { id: 'proposal', label: 'Proposal', hint: 'Waiting for a yes' },
  { id: 'payment', label: 'Payment', hint: 'Accepted, not paid' },
  { id: 'shoot', label: 'Shoot', hint: 'Paid, to be filmed' },
  { id: 'edit', label: 'Edit', hint: 'In post-production' },
  { id: 'delivered', label: 'Delivered', hint: 'Finished' },
] as const;

export type StageId = (typeof STAGES)[number]['id'];

export const stageIndex = (id: StageId) => STAGES.findIndex((s) => s.id === id);

const LEAD_STATUS_STAGE: Record<string, StageId> = {
  'new lead': 'lead',
  'existing client': 'lead',
  'proposal revoked': 'proposal',
  'proposal sent': 'proposal',
  'proposal accepted': 'payment',
  'awaiting payment': 'payment',
  'payment link sent': 'payment',
  'payment verified': 'shoot',
  'payment confirmed': 'shoot',
  'payment completed': 'shoot',
  'shoot scheduled': 'shoot',
  'footage received': 'edit',
  editing: 'edit',
  'draft sent': 'edit',
  'revision requested': 'edit',
  delivered: 'delivered',
  closed: 'delivered',
};

/** What the shoots, edits and payments show. The backend works it out, since nobody updates the status by hand. */
const PROGRESS_STAGE: Record<string, StageId> = { footage: 'edit', editing: 'edit', deliver: 'edit', delivered: 'delivered' };

export function leadStage(lead: { status?: string; proposalAccepted?: boolean; progress?: string }): StageId {
  const status = (lead.status ?? '').trim().toLowerCase();
  const reached = PROGRESS_STAGE[lead.progress ?? ''];
  let stage: StageId = LEAD_STATUS_STAGE[status] ?? (lead.proposalAccepted ? 'payment' : 'lead');
  if (stage === 'proposal' && lead.proposalAccepted) stage = 'payment';
  // Marked paid when the link went out, but no payment has been verified.
  if (lead.progress === 'unpaid' && /^payment (verified|confirmed|completed)$/.test(status)) stage = 'payment';
  return reached && stageIndex(reached) > stageIndex(stage) ? reached : stage;
}

const REPEAT_STATUS_STAGE: Record<string, StageId> = {
  initiated: 'lead',
  proposal_sent: 'proposal',
  payment_sent: 'payment',
  payment_done: 'shoot',
  shoot_scheduled: 'shoot',
  shoot_done: 'edit',
  editing: 'edit',
  delivered: 'delivered',
};

export interface RepeatSaleLike {
  status: string;
  proposalAccepted?: boolean;
  editingOnly?: boolean;
  services?: string[];
  deliverableSets?: any[];
  deliverable_sets?: any[];
}

/** Services on the sale form that are finished at a desk. Twin of backend/src/utils/progress.js. */
const DESK_SERVICE = /thumbnail|editing|social media|design/i;

/** The services quoted in the proposal, or the ones picked when the sale was added. */
const serviceNames = (entry: RepeatSaleLike) => {
  const sets = entry.deliverableSets?.length ? entry.deliverableSets : entry.deliverable_sets ?? [];
  const quoted = sets.map((d: any) => String(d.serviceName || d.service || '').trim()).filter(Boolean);
  return { quoted: quoted.length > 0, names: quoted.length ? quoted : entry.services ?? [] };
};

/** True when nothing in the sale needs a shoot, so it goes straight to an editor. */
export function isEditingOnlySale(entry: RepeatSaleLike): boolean {
  const { quoted, names } = serviceNames(entry);
  if (!quoted && entry.editingOnly) return true;
  const atDesk = (n: string) => /only[\s-]*editing/i.test(n) || (!quoted && DESK_SERVICE.test(n));
  return names.some(atDesk) && names.every((n) => atDesk(n) || /only[\s-]*marketing/i.test(n));
}

export function isMarketingOnlySale(entry: RepeatSaleLike): boolean {
  const { names } = serviceNames(entry);
  return names.length > 0 && names.every((n) => /only[\s-]*marketing/i.test(n));
}

export function repeatSaleStage(entry: RepeatSaleLike): StageId {
  if (entry.status === 'proposal_sent' && entry.proposalAccepted) return 'payment';
  if (entry.status === 'payment_done' && isEditingOnlySale(entry)) return 'edit';
  return REPEAT_STATUS_STAGE[entry.status] ?? 'lead';
}

export function countByStage<T>(items: T[], stageOf: (item: T) => StageId): Record<StageId, number> {
  const counts = Object.fromEntries(STAGES.map((s) => [s.id, 0])) as Record<StageId, number>;
  items.forEach((item) => {
    counts[stageOf(item)] += 1;
  });
  return counts;
}

export type SaleType = 'upsell' | 'crosssell' | 'newsale';

/**
 * The three kinds of sale to an existing client. First question: does it belong to a project
 * they already have? No: new sale. Yes: upsell for more of the same service, cross-sell for a
 * different service alongside it.
 */
export const SALE_TYPES: Record<SaleType, { label: string; plural: string; description: string; example: string }> = {
  newsale: {
    label: 'New sale',
    plural: 'New sales',
    description: 'A separate new project or service, not part of anything they already have.',
    example: 'A podcast client books a brand film, or a fresh podcast shoot.',
  },
  upsell: {
    label: 'Upsell',
    plural: 'Upsells',
    description: 'More of a service on a project they already have.',
    example: 'Five more reels from the same episode, or an extra hour.',
  },
  crosssell: {
    label: 'Cross-sell',
    plural: 'Cross-sells',
    description: 'A different service added to a project they already have.',
    example: 'Thumbnails or social media design for a podcast they recorded.',
  },
};
