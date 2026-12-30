import { authFetch } from '@/lib/auth-fetch';

export interface Conversation {
  _id: string;
  phone: string;
  name: string;
  leadId: string;
  mode: 'ai' | 'staff';
  handoverReason: string;
  unread: number;
  lastText: string;
  lastMessageAt: string;
  clientStatus: string;
  assignedTo: string;
  canSendText: boolean;
}

export interface WhatsappMessage {
  _id: string;
  direction: 'in' | 'out';
  sender: 'client' | 'ai' | 'staff' | 'reminder';
  senderName: string;
  type: string;
  text: string;
  mediaId: string;
  mediaUrl: string;
  status: 'received' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'manual';
  error: string;
  sentAt: string;
}

export interface Template {
  name: string;
  text: string;
  language: string;
  params: number;
}

export type ReminderType = 'shoot' | 'payment' | 'draft';

/** The blanks of a reminder. The wording around them is fixed by WhatsApp's approval. */
export interface ReminderFields {
  name: string;
  /** YYYY-MM-DD */
  date?: string;
  time?: string;
  amount?: number | string;
  work?: string;
}

export interface Reminder {
  key: string;
  leadId: string;
  fields: ReminderFields;
  type: ReminderType;
  phone: string;
  name: string;
  text: string;
  error: string;
  canSend: boolean;
}

export interface ReminderList {
  reminders: Reminder[];
  /** Whether each kind can be sent from the CRM. */
  ready: Record<ReminderType, boolean>;
  wording: Record<ReminderType, string>;
}

const longDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** What each blank will say, in order. '' while it is not filled in. Twin of compose() in the backend. */
export const reminderBlanks = (type: ReminderType, fields: ReminderFields): string[] => {
  const amount = Number(fields.amount);
  const rest: Record<ReminderType, string[]> = {
    shoot: [fields.date ? longDay(fields.date) : '', fields.time ?? ''],
    payment: [amount > 0 ? `₹${amount.toLocaleString('en-IN')}` : ''],
    draft: [fields.work ?? ''],
  };
  return [fields.name, ...rest[type]].map((v) => v.replace(/\s+/g, ' ').trim());
};

export interface WhatsappSettings {
  aiEnabled: boolean;
  aiFacts: string;
  aiMaxReplies: number;
  reminders: Record<ReminderType, { template: string; language: string; auto: boolean }>;
}

export async function whatsapp<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await authFetch(`/api/whatsapp/${path}`, {
    method,
    cache: 'no-store',
    ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The server did not respond');
  return data as T;
}

/** Opens the chat in WhatsApp itself. Always works, also when AiSensy does not. */
export const waLink = (phone: string, text = '') => `https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export const showPhone = (phone: string) =>
  phone.startsWith('91') && phone.length === 12 ? `+91 ${phone.slice(2, 7)} ${phone.slice(7)}` : `+${phone}`;

export const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
