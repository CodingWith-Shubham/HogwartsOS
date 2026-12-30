/**
 * Turns raw CRM records into plain rows Aria can filter, group and total.
 * All arithmetic happens here, never in the model, using the same rules as the pages.
 */
import { isClientRecord } from '../clients';
import { extrasDueFor, isPaymentToVerify, isVerifiedPayment, saleBalance } from '../payments';
import { isAccepted } from '../repeat-sales';
import { leadStage, repeatSaleStage, SALE_TYPES, STAGES, type SaleType, type StageId } from '../stages';

export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;

const DAY = 86_400_000;
const text = (v: unknown) => String(v ?? '').trim();
const lower = (v: unknown) => text(v).toLowerCase();
const isTrue = (v: unknown) => lower(v) === 'true';
export const toNumber = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Calendar date in India for a moment in time. */
export const istDate = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const addDays = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** The CRM stores dates as YYYY-MM-DD, DD/MM/YYYY or ISO timestamps. */
export function toDate(value: unknown): string | null {
  const v = text(value);
  if (!v) return null;
  const dmy = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const parsed = new Date(v);
  return isNaN(parsed.getTime()) ? null : istDate(parsed);
}

const stageLabel = (id: StageId) => STAGES.filter((s) => s.id === id)[0].label;
const isCash = (p: any) => lower(p.paymentMode) === 'cash' || lower(p.paymentStatus) === 'cash received';

export const paymentState = (p: any): 'received' | 'awaiting_verification' | 'not_paid' =>
  isVerifiedPayment(p) ? 'received' : isPaymentToVerify(p) ? 'awaiting_verification' : 'not_paid';

export function groupBy<T>(items: T[], keyOf: (item: T) => string): Record<string, T[]> {
  const groups: Record<string, T[]> = Object.create(null);
  items.forEach((item) => (groups[keyOf(item)] ??= []).push(item));
  return groups;
}

export function leadRows(leads: any[], payments: any[], extras: any[], today: string): Row[] {
  const byLead = groupBy(payments, (p) => text(p.leadId));
  const extrasByLead = groupBy(extras, (p) => text(p.leadId));
  return leads.map((l) => {
    const value = toNumber(l.cost);
    const balance = saleBalance({ payments: byLead[l.leadId] ?? [], cost: value, status: text(l.status) });
    const proposalOn = l.proposalSent === true || isTrue(l.proposalSent) ? toDate(l.proposalSentAt) : null;
    const stage = leadStage(l);
    // Clients added by hand have no first project to track.
    const noProject = Boolean(l.isExistingClient) && ['', 'new lead', 'existing client'].indexOf(lower(l.status)) >= 0;
    return {
      lead_id: text(l.leadId),
      name: text(l.name) || 'Unnamed',
      phone: text(l.phoneNumber),
      email: text(l.clientEmail),
      service: text(l.servicePitched),
      value,
      stage: noProject ? 'No first project' : stageLabel(stage),
      status: text(l.status),
      sales_rep: text(l.assignedTo) || 'Unassigned',
      source: text(l.source),
      added_on: toDate(l.date) ?? toDate(l.createdAt),
      proposal_sent_on: proposalOn,
      days_waiting_on_proposal: stage === 'proposal' && lower(l.status) !== 'proposal revoked' && proposalOn ? daysBetween(proposalOn, today) : null,
      collected: balance.collected + balance.extras,
      due: (l.proposalAccepted ? balance.remaining : 0) + extrasDueFor(extrasByLead[l.leadId] ?? []),
      is_client: isClientRecord(l),
      in_leads_pipeline: !l.isExistingClient,
    };
  });
}

export function repeatSaleRows(entries: any[], payments: any[], extras: any[]): Row[] {
  const bySale = groupBy(payments, (p) => text(p.upsellCrossSellId));
  return entries.map((e) => {
    const saleId = text(e._id);
    const value = toNumber(e.cost);
    const balance = saleBalance({ payments: bySale[saleId] ?? [], cost: value, saleId });
    return {
      sale_id: saleId,
      lead_id: text(e.clientLeadId),
      client: text(e.clientName),
      type: SALE_TYPES[e.type as SaleType]?.label ?? text(e.type),
      services: (e.services ?? []).join(', '),
      value,
      stage: stageLabel(repeatSaleStage(e)),
      status: text(e.status).replace(/_/g, ' '),
      sales_rep: text(e.assignedTo) || 'Unassigned',
      collected: balance.collected + balance.extras,
      due: (isAccepted(e) ? balance.remaining : 0) + extrasDueFor(extras, saleId),
      created_on: toDate(e.createdAt),
    };
  });
}

export function paymentRows(payments: any[], leads: any[], entries: any[]): Row[] {
  const leadById = groupBy(leads, (l) => text(l.leadId));
  const saleById = groupBy(entries, (e) => text(e._id));
  return payments.map((p) => {
    const saleId = text(p.upsellCrossSellId);
    const rep = saleId ? saleById[saleId]?.[0]?.assignedTo : leadById[text(p.leadId)]?.[0]?.assignedTo;
    const state = paymentState(p);
    return {
      payment_id: text(p.paymentId),
      lead_id: text(p.leadId),
      client: text(p.clientName) || text(leadById[text(p.leadId)]?.[0]?.name) || 'Unknown',
      amount: toNumber(p.amount),
      state,
      status: text(p.paymentStatus),
      mode: isCash(p) ? 'Cash' : text(p.paymentMode) || 'Online',
      label: text(p.installmentLabel),
      kind: saleId ? 'repeat_sale' : 'new_business',
      sales_rep: text(rep) || 'Unassigned',
      link_sent_on: toDate(p.paymentLinkSentAt),
      received_on: state === 'received' ? toDate(p.verifiedAt) ?? toDate(p.createdAt) ?? toDate(p.paymentLinkSentAt) : null,
    };
  });
}

export function shootRows(shoots: any[], today: string): Row[] {
  return shoots.map((s) => {
    const date = toDate(s.shootDate);
    const footage = isTrue(s.driveLinkUploaded);
    const booking = text(s.bookingStatus) || 'confirmed';
    const live = booking !== 'cancelled' && booking !== 'conflict';
    return {
      shoot_id: text(s.shootId),
      lead_id: text(s.leadId),
      client: text(s.clientName),
      date,
      start: text(s.shootStartTime),
      end: text(s.shootEndTime),
      service: text(s.serviceName),
      set: text(s.setName),
      crew: text(s.shootMemberName) || 'Not assigned',
      booking,
      footage_uploaded: footage,
      footage_missing: Boolean(live && date && date < today && !footage && !s.isEditingOnly),
      editing_only: Boolean(s.isEditingOnly),
    };
  });
}

export function editRows(tasks: any[], now: number): Row[] {
  return tasks.map((t) => {
    const open = !t.finalDelivered && lower(t.status) !== 'delivered';
    const deadline = t.deadlineAt ? new Date(t.deadlineAt).getTime() : NaN;
    return {
      task_id: text(t.taskId),
      lead_id: text(t.leadId),
      client: text(t.clientName),
      task: text(t.taskLabel) || text(t.taskType),
      service: text(t.serviceType),
      editor: text(t.assignedToName) || 'Unassigned',
      status: text(t.status),
      open,
      deadline: toDate(t.deadlineAt),
      overdue: open && deadline < now,
      revisions: toNumber(t.revisionCount),
    };
  });
}

export const marketingRows = (tasks: any[]): Row[] =>
  tasks.map((t) => ({
    task_id: text(t.taskId),
    client: text(t.clientName),
    status: text(t.status),
    assigned_to: text(t.assignedToName) || 'Unassigned',
    months: text(t.months),
    posts: text(t.posts),
    created_on: toDate(t.createdAt),
  }));

export const teamRows = (users: any[], showContact: boolean): Row[] =>
  users.map((u) => ({
    name: text(u.name),
    role: text(u.role),
    designation: text(u.designation),
    active: u.isActive !== false,
    ...(showContact ? { email: text(u.email), phone: text(u.phone) } : {}),
  }));

export const targetRows = (targets: any[]): Row[] =>
  targets.map((t) => ({
    sales_rep: text(t.salesPersonName),
    month: text(t.period),
    target: toNumber(t.targetAmount),
    achieved: toNumber(t.achieved),
    remaining: toNumber(t.remaining),
    percent: Math.round(toNumber(t.achievementPercentage)),
  }));

const addMonths = (ymd: string, count: number) => {
  const [year, month, day] = ymd.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + count, Math.min(day, last))).toISOString().slice(0, 10);
};

/** One row each time an expense was due up to today, the way Finance counts recurring costs. */
export function expenseRows(expenses: any[], today: string): Row[] {
  const rows: Row[] = [];
  expenses.forEach((e) => {
    const start = toDate(e.date);
    const repeats = text(e.recurrence) || 'one-time';
    const ends = toDate(e.endDate);
    const until = ends && ends < today ? ends : today;
    const add = (date: string | null) =>
      rows.push({ date, category: text(e.category), description: text(e.description), amount: toNumber(e.amount), repeats, recorded_by: text(e.recordedBy) });
    if (!start || repeats === 'one-time') return void add(start);
    for (let i = 0; i < 2000; i++) {
      const date = repeats === 'weekly' ? addDays(start, i * 7) : addMonths(start, repeats === 'yearly' ? i * 12 : i);
      if (date > until) break;
      add(date);
    }
  });
  return rows;
}

export const invoiceRows = (invoices: any[]): Row[] =>
  invoices.map((i) => ({
    number: text(i.number),
    client: text(i.clientName),
    amount: toNumber(i.amount),
    paid: toNumber(i.paid),
    due: toNumber(i.due),
    status: text(i.status),
    issued_on: toDate(i.issueDate),
    due_on: toDate(i.dueDate),
    service: text(i.service),
    sales_rep: text(i.assignedTo) || 'Unassigned',
  }));

// ── Query ────────────────────────────────────────────────────────────────────

export const OPS = ['is', 'is_not', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty'] as const;
export type Op = (typeof OPS)[number];
export interface Query {
  filters?: { field: string; op: Op; value?: Value }[];
  group_by?: string;
  sum?: string[];
  sort_by?: string;
  descending?: boolean;
  limit?: number;
}

export const MAX_ROWS = 25;
/** A mistake in the request, worded so the model can correct itself. */
export class QueryError extends Error {}

const squash = (v: unknown) => lower(v).replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();

function matches(actual: Value, op: Op, wanted: Value | undefined): boolean {
  const missing = actual === null || actual === '';
  if (op === 'empty') return missing;
  if (op === 'not_empty') return !missing;
  const same =
    typeof actual === 'number' ? actual === toNumber(wanted) : squash(actual) === squash(wanted) || lower(actual) === lower(wanted);
  if (op === 'is') return same;
  if (op === 'is_not') return !same;
  if (op === 'contains') return !missing && (lower(actual).indexOf(lower(wanted)) >= 0 || (squash(wanted) !== '' && squash(actual).indexOf(squash(wanted)) >= 0));
  if (missing) return false;
  const [a, b] = typeof actual === 'number' ? [actual, toNumber(wanted)] : [String(actual), String(wanted)];
  return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b;
}

function compare(a: Value, b: Value): number {
  if (a === b) return 0;
  if (a === null || a === '') return 1;
  if (b === null || b === '') return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}

export function runQuery(rows: Row[], fields: string[], query: Query) {
  const known = (field: string) => {
    if (fields.indexOf(field) < 0) throw new QueryError(`Unknown field "${field}". Fields: ${fields.join(', ')}.`);
  };
  const filters = query.filters ?? [];
  filters.forEach((f) => {
    known(f.field);
    if (f.op !== 'empty' && f.op !== 'not_empty' && (f.value === undefined || f.value === null)) throw new QueryError(`Filter on "${f.field}" needs a value.`);
  });
  const sums = query.sum ?? [];
  sums.forEach((field) => {
    known(field);
    if (rows.some((r) => r[field] !== null && typeof r[field] !== 'number')) throw new QueryError(`"${field}" is not a number, so it can't be added up.`);
  });
  if (query.group_by) known(query.group_by);

  const found = rows.filter((row) => filters.every((f) => matches(row[f.field], f.op, f.value)));
  const addUp = (list: Row[]) => {
    const out: Record<string, number> = {};
    sums.forEach((field) => (out[`total_${field}`] = list.reduce((sum, r) => sum + Number(r[field] ?? 0), 0)));
    return out;
  };
  const limit = Math.max(1, Math.min(MAX_ROWS, Math.floor(query.limit ?? 10)));
  const result = { matched: found.length, ...addUp(found) };

  if (query.group_by) {
    const groups = groupBy(found, (r) => String(r[query.group_by!] ?? '') || '(blank)');
    const list: Row[] = Object.keys(groups).map((key) => ({ [query.group_by!]: key, count: groups[key].length, ...addUp(groups[key]) }));
    const key = query.sort_by && list[0] && query.sort_by in list[0] ? query.sort_by
      : query.sort_by && list[0] && `total_${query.sort_by}` in list[0] ? `total_${query.sort_by}`
      : sums.length ? `total_${sums[0]}` : 'count';
    list.sort((a, b) => compare(a[key], b[key]) * (query.descending === false ? 1 : -1));
    return { ...result, group_count: list.length, groups: list.slice(0, MAX_ROWS) };
  }

  if (query.sort_by) {
    known(query.sort_by);
    const field = query.sort_by;
    // Blanks stay last in either direction.
    found.sort((a, b) => {
      const blank = Number(a[field] === null || a[field] === '') - Number(b[field] === null || b[field] === '');
      return blank || compare(a[field], b[field]) * (query.descending ? -1 : 1);
    });
  }
  const shown = found.slice(0, limit);
  return { ...result, showing: shown.length, rows: shown.map(compact) };
}

/** Drop blanks and cap long text to keep requests small. */
export function compact(row: Row): Row {
  const out: Row = {};
  Object.keys(row).forEach((key) => {
    const v = row[key];
    if (v === null || v === '') return;
    out[key] = typeof v === 'string' && v.length > 120 ? `${v.slice(0, 117)}...` : v;
  });
  return out;
}

/** Closest names, for when someone misspells a client. */
export function similarNames(wanted: string, names: string[], max = 4): string[] {
  const pairs = (s: string) => {
    const t = ` ${squash(s)} `;
    return t.split('').slice(0, -1).map((_, i) => t.slice(i, i + 2));
  };
  const target = pairs(wanted);
  const seen: Record<string, boolean> = Object.create(null);
  return names
    .filter((n) => n && !seen[n] && (seen[n] = true))
    .map((name) => {
      const rest = pairs(name);
      const size = target.length + rest.length;
      let shared = 0;
      target.forEach((p) => {
        const at = rest.indexOf(p);
        if (at >= 0) {
          shared += 1;
          rest.splice(at, 1);
        }
      });
      return { name, score: (2 * shared) / size };
    })
    .filter((n) => n.score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((n) => n.name);
}
