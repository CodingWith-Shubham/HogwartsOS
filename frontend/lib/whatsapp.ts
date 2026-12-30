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

export interface Reminder {
  key: string;
  type: ReminderType;
  phone: string;
  name: string;
  text: string;
  error: string;
  canSend: boolean;
}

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
