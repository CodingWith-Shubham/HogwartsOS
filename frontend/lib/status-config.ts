import type { ProjectStatus, PaymentStatus, Priority } from './types';

export const STATUS_META: Record<
  ProjectStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  new_lead: { label: 'New Lead', color: 'hsl(var(--muted-foreground))', bg: 'hsl(var(--muted-foreground) / 0.13)', border: 'transparent' },
  requirements_filled: { label: 'Requirements Filled', color: 'hsl(var(--info))', bg: 'hsl(var(--info) / 0.13)', border: 'transparent' },
  proposal_sent: { label: 'Proposal Sent', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  payment_pending: { label: 'Payment Pending', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  payment_done: { label: 'Payment Done', color: 'hsl(var(--success))', bg: 'hsl(var(--success) / 0.13)', border: 'transparent' },
  shoot_scheduled: { label: 'Shoot Scheduled', color: 'hsl(var(--info))', bg: 'hsl(var(--info) / 0.13)', border: 'transparent' },
  footage_received: { label: 'Footage Received', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  editor_assigned: { label: 'Editor Assigned', color: 'hsl(var(--muted-foreground))', bg: 'hsl(var(--muted-foreground) / 0.13)', border: 'transparent' },
  editing: { label: 'Editing', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  draft_sent: { label: 'Draft Sent', color: 'hsl(var(--info))', bg: 'hsl(var(--info) / 0.13)', border: 'transparent' },
  in_revision: { label: 'In Revision', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  approved: { label: 'Approved', color: 'hsl(var(--success))', bg: 'hsl(var(--success) / 0.13)', border: 'transparent' },
  delivered: { label: 'Delivered', color: 'hsl(var(--success))', bg: 'hsl(var(--success) / 0.13)', border: 'transparent' },
  closed: { label: 'Closed', color: 'hsl(var(--muted-foreground))', bg: 'hsl(var(--muted-foreground) / 0.13)', border: 'transparent' },
};

export const PAYMENT_META: Record<
  PaymentStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  unpaid: { label: 'Unpaid', color: 'hsl(var(--danger))', bg: 'hsl(var(--danger) / 0.13)', border: 'transparent' },
  partial: { label: 'Partial', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  paid: { label: 'Paid', color: 'hsl(var(--success))', bg: 'hsl(var(--success) / 0.13)', border: 'transparent' },
  overdue: { label: 'Overdue', color: 'hsl(var(--danger))', bg: 'hsl(var(--danger) / 0.13)', border: 'transparent' },
};

export const PRIORITY_META: Record<
  Priority,
  { label: string; color: string; bg: string; border: string }
> = {
  low: { label: 'Low', color: 'hsl(var(--muted-foreground))', bg: 'hsl(var(--muted-foreground) / 0.13)', border: 'transparent' },
  medium: { label: 'Medium', color: 'hsl(var(--info))', bg: 'hsl(var(--info) / 0.13)', border: 'transparent' },
  high: { label: 'High', color: 'hsl(var(--warning))', bg: 'hsl(var(--warning) / 0.13)', border: 'transparent' },
  urgent: { label: 'Urgent', color: 'hsl(var(--danger))', bg: 'hsl(var(--danger) / 0.13)', border: 'transparent' },
};

export const STATUS_ORDER: ProjectStatus[] = [
  'new_lead',
  'requirements_filled',
  'proposal_sent',
  'payment_pending',
  'payment_done',
  'shoot_scheduled',
  'footage_received',
  'editor_assigned',
  'editing',
  'draft_sent',
  'in_revision',
  'approved',
  'delivered',
  'closed',
];

export const KANBAN_COLUMNS: ProjectStatus[] = [
  'new_lead',
  'requirements_filled',
  'proposal_sent',
  'payment_pending',
  'payment_done',
  'shoot_scheduled',
  'footage_received',
  'editor_assigned',
  'editing',
  'draft_sent',
  'approved',
  'delivered',
];
