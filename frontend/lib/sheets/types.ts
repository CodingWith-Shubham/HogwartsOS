export interface Payment {
  paymentId: string;
  leadId: string;
  clientName: string;
  amount: string;
  paymentLinkSent: string | boolean;
  paymentLinkSentAt: string;
  screenshotUrl: string;
  utrNumber: string;
  paymentStatus: string;
  verifiedBy: string;
  verifiedAt: string;
}

export interface CreateLeadInput {
  name: string;
  phoneNumber: string;
  whatsapp?: string;
  servicePitched: string;
  assignedTo: string;
  clientEmail?: string;
  cost?: string;
  reachoutDone: 'yes' | 'no';
  podcastDraft?: string;
  podcastEdit?: string;
  reelDraft?: string;
  reelEdit?: string;
  longFormatVideo?: string;
  teaserDemo?: string;
  teaser?: string;
  teaserEdit?: string;
  thumbnail?: string;
  thumbnailEdit?: string;
  serviceNotes?: string;
  camera?: string;
  recordTime?: string;
  studioTime?: string;
  remainingAmount?: string;
  shortFormatVideo?: string;
  longFormatDuration?: string;
  shortFormatDuration?: string;
  additionalNotes?: string;
  salesNotes?: string;
}

export interface Lead {
  id: string;
  leadId: string;
  phoneNumber: string;
  whatsapp?: string;
  date: string;
  adRefCode: string;
  source: string;
  assignedTo: string;
  name: string;
  reachoutDone: string;
  servicePitched: string;
  cost: string;
  status: string;
  clientEmail: string;
  proposalSent: string;
  proposalAccepted: boolean;
  isUpsell?: boolean;
  leadType?: 'lead' | 'upsell';
  /** How far the shoots, edits and payments really are, worked out by the backend. */
  progress?: '' | 'unpaid' | 'footage' | 'editing' | 'deliver' | 'delivered';
  proposalSentAt: string;
  podcastDraft: string;
  podcastEdit: string;
  reelDraft: string;
  reelEdit: string;
  longFormatVideo: string;
  teaserDemo: string;
  teaser: string;
  teaserEdit: string;
  thumbnail: string;
  thumbnailEdit: string;
  serviceNotes: string;
  camera: string;
  recordTime: string;
  studioTime: string;
  remainingAmount: string;
  shortFormatVideo: string;
  longFormatDuration: string;
  shortFormatDuration: string;
  additionalNotes: string;
  salesNotes: string;
  proposalRevokeReason: string;
  serialNo: number;
  searchText: string;
  payment: Payment | null;
  payment_status?: string;
  deliverableSets?: any[];
  profileImage?: string;
  /**
   * true for clients added directly from the Clients tab or imported from the
   * legacy client database — they NEVER appear in the Sales dashboard pipeline.
   */
  isExistingClient?: boolean;
  /**
   * Set by the backend: true once the lead's first installment payment has been
   * verified by the sales rep — this is when a lead becomes a client (Clients tab).
   */
  hasVerifiedPayment?: boolean;
}

export type LeadFilterTab = 'all' | 'new_leads' | 'proposal_sent' | 'revoked' | 'accepted' | 'upsells' | 'addons_payments';

export interface Shoot {
  id: string;
  shootId: string;
  leadId: string;
  clientName: string;
  contactNum: string;
  emailId: string;
  shootDate: string;
  shootStartTime: string;
  shootEndTime: string;
  camera: string;
  teleprompter: string;
  totalHours: string;
  assignedTo: string;
  bts: string;
  shootMemberName: string;
  shootMemberEmail: string;
  setName?: string;
  /**
   * Service name of the deliverable set this shoot was scheduled for
   * (e.g. "Podcast", "Only space"). Stored for shoots saved directly via the
   * backend (tentative holds + "Only space" bookings); older shoots created
   * through the n8n webhook may not have it.
   */
  serviceName?: string;
  dataLink: string;
  driveLinkUploaded: string | boolean;
  isEditingOnly?: string | boolean;
  /** Set by the backend: false when no editing was sold, so the footage goes straight to the client. */
  needsEditor?: boolean;
  deliveryMethod?: '' | 'link' | 'drive';
  deliveredAt?: string;
  deliveredBy?: string;
  createdAt: string;
  testimonials: string;
  recordTime: string;
  studioTime: string;
  extraCamera: string;
  extraTeleprompter: string;
  extraDurationHours: string;
  additionalCost: string;
  /** What sales added beyond the proposal, and whether it was included or charged. */
  scopeChanges?: string;
  scopeDecision?: '' | 'included' | 'charged';
  /** Project or episode of a repeat sale, resolved by the backend. */
  episodeLabel?: string;
  shootNotes: string;
  editedByShootTeam: string | boolean;
  searchText: string;
  deliverableSetIndex?: number;
  addonHasAddons?: string | boolean;
  addonPaymentStatus?: string;
  addonScreenshot?: string;
  addonUtr?: string;
  addonVerifiedBy?: string;
  addonVerifiedAt?: string;
  /** When set, this shoot belongs to a UpsellCrossSell pipeline entry (not the original lead). */
  upsellCrossSellId?: string;
  /**
   * Tentative booking status:
   *  - 'tentative'  Slot held, no calendar invite sent yet
   *  - 'confirmed'  Payment verified — calendar invite sent by n8n (also the default for old shoots)
   *  - 'conflict'   Another client's payment was verified first for the same slot
   *  - 'cancelled'  Manually cancelled by staff
   */
  bookingStatus?: 'tentative' | 'confirmed' | 'conflict' | 'cancelled';
  bookingStatusNote?: string;
}

export interface EditingProject {
  id: string;
  editId: string;
  shootId: string;
  leadId: string;
  clientName: string;
  month: string;
  editStartDate: string;
  editDeliveryDate: string;
  podcastDraft: string;
  podcastEdit: string;
  longFormatVideo: string;
  reelDraft: string;
  reel: string;
  teaserDemo: string;
  teaser: string;
  thumbnail: string;
  dataLink: string;
  status: string;
  totalService: string;
  emailId: string;
  handoverToClient: string;
  editorName: string;
  editorEmail: string;
  serviceType: string;
  revisionCount: number;
  maxFreeRevisions: number;
  extraRevisionApproved: boolean;
  extraRevisionCost: string;
  currentDraftLink: string;
  assignedAt: string;
  deadlineAt: string;
  deadlineNotified: string;
  finalDelivered: boolean;
  revisionFeedback?: string;
  editorComment?: string;
  addonPaymentStatus?: string;
  addonScreenshot?: string;
  episodeLabel?: string;
  draftSentToClientAt?: string;
  draftResentAt?: string;
  searchText: string;
}

export const LEAD_STATUS_META: Record<
  string,
  { label: string; color: string; bg: string; border: string }
> = {
  'New Lead': {
    label: 'New Lead',
    color: 'hsl(var(--muted-foreground))',
    bg: 'hsl(var(--muted-foreground) / 0.13)',
    border: 'transparent',
  },
  'Existing Client': {
    label: 'Existing Client',
    color: 'hsl(var(--info))',
    bg: 'hsl(var(--info) / 0.13)',
    border: 'transparent',
  },
  'Proposal Sent': {
    label: 'Proposal Sent',
    color: 'hsl(var(--warning))',
    bg: 'hsl(var(--warning) / 0.13)',
    border: 'transparent',
  },
  'Proposal Revoked': {
    label: 'Proposal Revoked',
    color: 'hsl(var(--danger))',
    bg: 'hsl(var(--danger) / 0.13)',
    border: 'transparent',
  },
  'Proposal Accepted': {
    label: 'Proposal Accepted',
    color: 'hsl(var(--success))',
    bg: 'hsl(var(--success) / 0.13)',
    border: 'transparent',
  },
  'Shoot Scheduled': {
    label: 'Shoot Scheduled',
    color: 'hsl(var(--info))',
    bg: 'hsl(var(--info) / 0.13)',
    border: 'transparent',
  },
  Editing: {
    label: 'Editing',
    color: 'hsl(var(--warning))',
    bg: 'hsl(var(--warning) / 0.13)',
    border: 'transparent',
  },
  'Draft Sent': {
    label: 'Draft Sent',
    color: 'hsl(var(--info))',
    bg: 'hsl(var(--info) / 0.13)',
    border: 'transparent',
  },
  Delivered: {
    label: 'Delivered',
    color: 'hsl(var(--success))',
    bg: 'hsl(var(--success) / 0.13)',
    border: 'transparent',
  },
};

export const DEFAULT_LEAD_STATUS_META = {
  label: 'Unknown',
  color: 'hsl(var(--muted-foreground))',
  bg: 'hsl(var(--muted-foreground) / 0.13)',
  border: 'transparent',
};

// ---------------------------------------------------------------------------
// Analytics metric shapes returned by /api/realtime-data
// ---------------------------------------------------------------------------

export interface SalesMetrics {
  newClientsAdded: number;
  totalSalesValue: number;
  totalCollectionValue: number;
  totalPendingAmount: number;
  serviceWiseClients: { name: string; count: number; color: string }[];
}

export interface ShootMetrics {
  shootsToday: number;
  shootsFuture: number;
  shootsPast: number;
  shootExtraHoursSummary: number;
  shootExtraEquipment: number;
  avgRecordTime: number;
  avgStudioTime: number;
}

export interface AgingTask {
  task_id: string;
  client_name: string;
  task_label: string;
  assigned_to_name: string;
  days: number;
}

export interface EditorTaskStats {
  editor_name: string;
  editor_email: string;
  assigned: number;
  inProgress: number;
  sharedForReview: number;
  delivered: number;
  outOfTAT: number;
}

export interface EditingMetrics {
  total: number;
  notStarted: number;
  inProgress: number;
  sharedForReview: number;
  delivered: number;
  outOfTAT: number;
  aging: AgingTask[];
  tasksPerEditor: EditorTaskStats[];
  loadCapacity: { editor_name: string; activeCount: number }[];
}
