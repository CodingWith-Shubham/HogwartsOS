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

export function leadStage(lead: { status?: string; proposalAccepted?: boolean }): StageId {
  const mapped = LEAD_STATUS_STAGE[(lead.status ?? '').trim().toLowerCase()];
  if (mapped === 'proposal' && lead.proposalAccepted) return 'payment';
  if (mapped) return mapped;
  return lead.proposalAccepted ? 'payment' : 'lead';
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

interface RepeatSaleLike {
  status: string;
  proposalAccepted?: boolean;
  editingOnly?: boolean;
  services?: string[];
  deliverableSets?: any[];
  deliverable_sets?: any[];
}

/** True when nothing in the sale needs a shoot, so it goes straight to an editor. */
export function isEditingOnlySale(entry: RepeatSaleLike): boolean {
  const names = [
    ...(entry.services ?? []),
    ...(entry.deliverableSets || entry.deliverable_sets || []).map((d: any) => d.serviceName || d.service || ''),
  ];
  const hasEditing = entry.editingOnly || names.some((n) => /only[\s-]*editing/i.test(n));
  return Boolean(hasEditing) && !names.some((n) => !/only[\s-]*(editing|marketing)/i.test(n));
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

/** Plain-language meaning of the three repeat-sale types. */
export const SALE_TYPES: Record<SaleType, { label: string; plural: string; description: string }> = {
  upsell: {
    label: 'Upsell',
    plural: 'Upsells',
    description: 'More of what they already buy, such as extra episodes or reels.',
  },
  crosssell: {
    label: 'Cross-sell',
    plural: 'Cross-sells',
    description: 'A different service from the one they came in for.',
  },
  newsale: {
    label: 'New sale',
    plural: 'New sales',
    description: 'A separate new project for an existing client.',
  },
};
