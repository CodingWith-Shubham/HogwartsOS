/**
 * The only ways Aria can reach CRM data. Every call uses the signed-in person's
 * own login, and the role checks below decide what they may ask about.
 * Nothing here can change a record.
 */
import type Anthropic from '@anthropic-ai/sdk';
import {
  addDays, compact, editRows, expenseRows, groupBy, invoiceRows, leadRows, marketingRows, MAX_ROWS, OPS, paymentRows, paymentState, QueryError,
  repeatSaleRows, runQuery, shootRows, similarNames, targetRows, teamRows, toDate, toNumber, type Query, type Row,
} from './data';
import { STAGES } from '../stages';

export interface AriaUser {
  id: string;
  name: string;
  email: string;
  username: string;
  role: string;
}

/** Reads from the backend; must throw when a request fails, so a failure never looks like "no records". */
export type Loader = (path: string) => Promise<any>;
export interface Context {
  user: AriaUser;
  load: Loader;
  now: Date;
  today: string;
}

const MANAGERS = ['manager', 'admin', 'super_admin'];
const SELLERS = [...MANAGERS, 'sales'];
const EVERYONE = [...SELLERS, 'shoot', 'editor', 'marketing'];

interface Dataset {
  roles: string[];
  about: string;
  fields: string[];
  rows: (ctx: Context, query: { month?: string }) => Promise<Row[]>;
}

const same = (a: unknown, b: unknown) => {
  const x = String(a ?? '').trim().toLowerCase();
  return x !== '' && x === String(b ?? '').trim().toLowerCase();
};
const list = async (ctx: Context, path: string, key: string): Promise<any[]> => {
  const data = await ctx.load(path);
  if (!Array.isArray(data?.[key])) throw new Error(`Unexpected reply from ${path}`);
  return data[key];
};
/** The backend already limits sales reps to their own records. Checked again here so a change there can't leak others'. */
const own = (ctx: Context, records: any[]) =>
  ctx.user.role === 'sales'
    ? records.filter((r) => [ctx.user.name, ctx.user.email, ctx.user.username].some((me) => same(r.assignedTo, me)))
    : records;
const leads = async (ctx: Context) => own(ctx, await list(ctx, '/clients', 'leads'));
const sales = async (ctx: Context) => own(ctx, await list(ctx, '/upsell-crosssell', 'entries'));

/**
 * Payments, plus extras the client has been asked to pay but hasn't yet. The backend
 * returns everyone's, so a sales rep's view is narrowed here.
 */
async function money(ctx: Context): Promise<{ payments: any[]; extras: any[] }> {
  const [payments, reply, myLeads, mySales] = await Promise.all([list(ctx, '/payments', 'payments'), ctx.load('/payments'), leads(ctx), sales(ctx)]);
  const extras: any[] = reply.openExtras ?? [];
  if (MANAGERS.indexOf(ctx.user.role) >= 0) return { payments, extras };
  const leadIds = groupBy(myLeads, (l) => String(l.leadId));
  const saleIds = groupBy(mySales, (e) => String(e._id));
  const mine = (p: any) => Boolean(p.upsellCrossSellId ? saleIds[p.upsellCrossSellId] : leadIds[p.leadId]);
  return { payments: payments.filter(mine), extras: extras.filter(mine) };
}

const LEAD_FIELDS = ['lead_id', 'name', 'phone', 'email', 'service', 'value', 'stage', 'status', 'sales_rep', 'source', 'added_on', 'proposal_sent_on', 'days_waiting_on_proposal', 'collected', 'due'];
const allLeadRows = async (ctx: Context) => {
  const [all, paid] = await Promise.all([leads(ctx), money(ctx)]);
  return leadRows(all, paid.payments, paid.extras, ctx.today);
};

export const DATASETS: Record<string, Dataset> = {
  leads: {
    roles: SELLERS,
    about: `New-business pipeline. stage is one of ${STAGES.map((s) => `${s.label} (${s.hint.toLowerCase()})`).join(', ')}. value = quoted price. due = still to collect on accepted proposals, unpaid extras included.`,
    fields: LEAD_FIELDS,
    rows: async (ctx) => (await allLeadRows(ctx)).filter((r) => r.in_leads_pipeline),
  },
  clients: {
    roles: SELLERS,
    about: 'People who have paid at least once or were added as existing clients. Same fields as leads; covers their first project only.',
    fields: LEAD_FIELDS,
    rows: async (ctx) => (await allLeadRows(ctx)).filter((r) => r.is_client),
  },
  repeat_sales: {
    roles: SELLERS,
    about: 'Further sales to existing clients. type: Upsell, Cross-sell or New sale. Same stages as leads.',
    fields: ['sale_id', 'lead_id', 'client', 'type', 'services', 'value', 'stage', 'status', 'sales_rep', 'collected', 'due', 'created_on'],
    rows: async (ctx) => {
      const [all, paid] = await Promise.all([sales(ctx), money(ctx)]);
      return repeatSaleRows(all, paid.payments, paid.extras);
    },
  },
  dues: {
    roles: SELLERS,
    about: 'Who owes money: one row per sale with something still to collect, first projects and repeat sales together. The place to answer any question about outstanding money. sale: New business, Upsell, Cross-sell or New sale. proof_to_verify = the client says they have paid this much and someone must check it.',
    fields: ['lead_id', 'client', 'sale', 'service', 'due', 'value', 'collected', 'proof_to_verify', 'stage', 'sales_rep'],
    rows: async (ctx) => {
      const [first, repeat, paid] = await Promise.all([allLeadRows(ctx), DATASETS.repeat_sales.rows(ctx, {}), money(ctx)]);
      const waiting = groupBy(paid.payments.filter((p) => paymentState(p) === 'awaiting_verification'), (p) => `${p.leadId}|${p.upsellCrossSellId ?? ''}`);
      const row = (r: Row, client: Row[string], sale: Row[string], service: Row[string], saleId: string): Row => ({
        lead_id: r.lead_id, client, sale, service, due: r.due, value: r.value, collected: r.collected,
        proof_to_verify: (waiting[`${r.lead_id}|${saleId}`] ?? []).reduce((sum, p) => sum + toNumber(p.amount), 0),
        stage: r.stage, sales_rep: r.sales_rep,
      });
      return [
        ...first.map((r) => row(r, r.name, 'New business', r.service, '')),
        ...repeat.map((r) => row(r, r.client, r.type, r.services, String(r.sale_id))),
      ].filter((r) => Number(r.due) > 0).sort((a, b) => Number(b.due) - Number(a.due));
    },
  },
  payments: {
    roles: SELLERS,
    about: 'One row per instalment or payment link. state: received, awaiting_verification (client sent proof) or not_paid (link sent). For revenue use state is received and received_on. kind: new_business or repeat_sale. mode: Online or Cash.',
    fields: ['payment_id', 'lead_id', 'client', 'amount', 'state', 'status', 'mode', 'label', 'kind', 'sales_rep', 'link_sent_on', 'received_on'],
    rows: async (ctx) => {
      const [paid, l, s] = await Promise.all([money(ctx), leads(ctx), sales(ctx)]);
      return paymentRows(paid.payments, l, s);
    },
  },
  shoots: {
    roles: [...SELLERS, 'shoot'],
    about: 'Studio bookings. booking: confirmed, tentative, conflict or cancelled. footage_missing = past shoot with no footage uploaded. editing_only rows are placeholders, not real shoots.',
    fields: ['shoot_id', 'lead_id', 'client', 'date', 'start', 'end', 'service', 'set', 'crew', 'booking', 'footage_uploaded', 'footage_missing', 'editing_only'],
    rows: async (ctx) => shootRows(await list(ctx, '/shoots', 'shoots'), ctx.today),
  },
  editing_tasks: {
    roles: [...SELLERS, 'editor'],
    about: 'One row per item being edited. open = not delivered yet. overdue = open and past its deadline.',
    fields: ['task_id', 'lead_id', 'client', 'task', 'service', 'editor', 'status', 'open', 'deadline', 'overdue', 'revisions'],
    rows: async (ctx) => editRows(await list(ctx, '/editing', 'tasks'), ctx.now.getTime()),
  },
  marketing_tasks: {
    roles: [...SELLERS, 'editor', 'marketing'],
    about: 'Social media work. status: Unassigned, Assigned, In Progress or Completed.',
    fields: ['task_id', 'client', 'status', 'assigned_to', 'months', 'posts', 'created_on'],
    rows: async (ctx) => {
      const all = await list(ctx, '/marketing', 'tasks');
      return marketingRows(MANAGERS.indexOf(ctx.user.role) >= 0 ? all : all.filter((t) => same(t.assignedToEmail, ctx.user.email)));
    },
  },
  team: {
    roles: EVERYONE,
    about: 'Staff. role: super_admin, admin, manager, sales, shoot, editor or marketing.',
    fields: ['name', 'role', 'designation', 'active', 'email', 'phone'],
    rows: async (ctx) => teamRows(await list(ctx, '/users', 'users'), MANAGERS.indexOf(ctx.user.role) >= 0),
  },
  sales_targets: {
    roles: SELLERS,
    about: 'Monthly revenue target and achievement per sales rep. Pass month as YYYY-MM.',
    fields: ['sales_rep', 'month', 'target', 'achieved', 'remaining', 'percent'],
    rows: async (ctx, { month }) => targetRows(await list(ctx, `/sales-targets?period=${month ?? ctx.today.slice(0, 7)}`, 'targets')),
  },
  expenses: {
    roles: ['manager', 'super_admin'],
    about: 'Studio costs. A recurring cost has one row for each date it was due. repeats: one-time, weekly, monthly or yearly.',
    fields: ['date', 'category', 'description', 'amount', 'repeats', 'recorded_by'],
    rows: async (ctx) => expenseRows(await list(ctx, '/expenses', 'expenses'), ctx.today),
  },
  invoices: {
    roles: ['manager', 'super_admin'],
    about: 'Everything billed, by invoice or payment link. status: paid, partial, unpaid, overdue or cancelled. For what clients owe in all, use dues, since some of it may not be billed yet.',
    fields: ['number', 'client', 'amount', 'paid', 'due', 'status', 'issued_on', 'due_on', 'service', 'sales_rep'],
    rows: async (ctx) => invoiceRows(await list(ctx, '/finance/overview', 'invoices')),
  },
};

const allowed = (role: string) => Object.keys(DATASETS).filter((name) => DATASETS[name].roles.indexOf(role) >= 0);

// ── Tool definitions ─────────────────────────────────────────────────────────

export function toolsFor(role: string): Anthropic.Tool[] {
  const names = allowed(role);
  const seller = SELLERS.indexOf(role) >= 0;
  const manager = MANAGERS.indexOf(role) >= 0;
  const tools: Anthropic.Tool[] = [
    {
      name: 'query_crm',
      description:
        `Search, count, add up or group live CRM records. "matched" and every total cover ALL matching records, even though at most ${MAX_ROWS} rows are listed. ` +
        `Dates are YYYY-MM-DD. For a date range, use two filters (gte and lte).\n\n` +
        names.map((n) => `${n}: ${DATASETS[n].about} Fields: ${DATASETS[n].fields.join(', ')}.`).join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          dataset: { type: 'string', enum: names },
          filters: {
            type: 'array',
            description: 'All must hold. Text ignores case. Use contains for names.',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                op: { type: 'string', enum: [...OPS] },
                value: { type: ['string', 'number', 'boolean'] },
              },
              required: ['field', 'op'],
            },
          },
          group_by: { type: 'string', description: 'Return a count and totals per value of this field instead of rows.' },
          sum: { type: 'array', items: { type: 'string' }, description: 'Number fields to add up.' },
          sort_by: { type: 'string' },
          descending: { type: 'boolean' },
          limit: { type: 'integer', description: `Rows to list, 1 to ${MAX_ROWS}. Default 10.` },
          month: { type: 'string', description: 'sales_targets only: YYYY-MM.' },
        },
        required: ['dataset'],
      },
    },
    {
      name: 'overview',
      description: 'What is going on right now for this person: pipeline counts, money still to collect, payments to verify, today\'s and upcoming shoots, late edits and other work needing attention. Use for a summary, "what should I do today" or a general status question.',
      input_schema: { type: 'object', properties: {} },
    },
    {
      name: 'attendance',
      description: `Attendance and leave. mine: this person's month and recent days. my_leave: their leave balance and requests.${manager ? ' team_day: everyone on one date. team_leave: leave requests across the team.' : ''}`,
      input_schema: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: manager ? ['mine', 'my_leave', 'team_day', 'team_leave'] : ['mine', 'my_leave'] },
          date: { type: 'string', description: 'team_day only: YYYY-MM-DD. Default today.' },
        },
        required: ['view'],
      },
    },
  ];
  if (seller) {
    tools.push({
      name: 'client_details',
      description: 'Everything about one client or lead: contact, stage, money, payments, shoots, edits and repeat sales. Give a name, phone, email or lead ID. Returns a list to choose from if several match.',
      input_schema: { type: 'object', properties: { search: { type: 'string' } }, required: ['search'] },
    });
  }
  return tools;
}

/** Shown while a tool runs. */
export function statusFor(name: string, input: any): string {
  if (name === 'query_crm') return `Checking ${String(input?.dataset ?? 'records').replace(/_/g, ' ')}`;
  return ({ overview: 'Looking across the studio', attendance: 'Checking attendance', client_details: 'Opening the client record' } as Record<string, string>)[name] ?? 'Checking';
}

// ── Running a tool ───────────────────────────────────────────────────────────

export async function runTool(ctx: Context, name: string, input: any): Promise<unknown> {
  const args = input && typeof input === 'object' ? input : {};
  if (!toolsFor(ctx.user.role).some((t) => t.name === name)) throw new QueryError('That information is not available to this person.');
  if (name === 'query_crm') return queryCrm(ctx, args);
  if (name === 'overview') return overview(ctx);
  if (name === 'attendance') return attendance(ctx, args);
  return clientDetails(ctx, String(args.search ?? ''));
}

function checkQuery(args: any): Query & { month?: string } {
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (args.filters !== undefined) {
    const ok =
      Array.isArray(args.filters) &&
      args.filters.every((f: any) => f && typeof f.field === 'string' && OPS.indexOf(f.op) >= 0 && ['string', 'number', 'boolean', 'undefined'].indexOf(typeof f.value) >= 0);
    if (!ok) throw new QueryError(`Each filter needs a field, an op (${OPS.join(', ')}) and a value.`);
  }
  if (args.sum !== undefined && !strings(args.sum)) throw new QueryError('sum must be a list of field names.');
  if (args.month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(args.month)) throw new QueryError('month must look like 2026-03.');
  const word = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return {
    filters: args.filters, sum: args.sum, month: args.month, group_by: word(args.group_by), sort_by: word(args.sort_by),
    descending: args.descending === undefined ? undefined : args.descending === true,
    limit: Number.isFinite(args.limit) ? args.limit : undefined,
  };
}

async function queryCrm(ctx: Context, args: any) {
  if (allowed(ctx.user.role).indexOf(args.dataset) < 0) throw new QueryError(`This person can't see that. Available: ${allowed(ctx.user.role).join(', ')}.`);
  const dataset = DATASETS[args.dataset];
  const query = checkQuery(args);
  const rows = await dataset.rows(ctx, query);
  const result: Record<string, unknown> = runQuery(rows, dataset.fields, query);
  const unlisted = rows.length && !result.matched ? nameHint(rows, query) : null;
  return {
    covers: coverage(ctx, args.dataset),
    ...result,
    rows: result.rows ? (result.rows as Row[]).map((r) => pick(r, dataset.fields)) : undefined,
    ...(unlisted ? { similar_names: unlisted } : {}),
  };
}

const pick = (row: Row, fields: string[]) => {
  const out: Row = {};
  fields.forEach((f) => f in row && (out[f] = row[f]));
  return out;
};

function nameHint(rows: Row[], query: Query) {
  const f = (query.filters ?? []).filter((x) => ['name', 'client', 'editor', 'crew', 'sales_rep', 'assigned_to'].indexOf(x.field) >= 0)[0];
  const found = f && typeof f.value === 'string' ? similarNames(f.value, rows.map((r) => String(r[f.field] ?? ''))) : [];
  return found.length ? found : null;
}

/** Said with every result, so a person's own total is never passed off as the studio's. */
const coverage = (ctx: Context, dataset?: string) =>
  MANAGERS.indexOf(ctx.user.role) >= 0 || dataset === 'team' || dataset === 'sales_targets'
    ? 'the whole studio'
    : `only ${ctx.user.name}'s own records, NOT the studio total, which they can't see`;

const count = (rows: Row[]) => rows.length;
const top = (rows: Row[], fields: string[], max = 5) => rows.slice(0, max).map((r) => compact(pick(r, fields)));
const byStage = (rows: Row[]) => {
  const out: Record<string, number> = {};
  STAGES.forEach((s) => (out[s.label] = rows.filter((r) => r.stage === s.label).length));
  return out;
};
const add = (rows: Row[], field: string) => rows.reduce((sum, r) => sum + Number(r[field] ?? 0), 0);

async function overview(ctx: Context) {
  const { role } = ctx.user;
  const can = (name: string) => DATASETS[name].roles.indexOf(role) >= 0;
  const get = (name: string) => (can(name) ? DATASETS[name].rows(ctx, {}) : Promise.resolve(null));
  const [pipeline, repeat, dues, paid, shoots, edits, marketing] = await Promise.all(
    ['leads', 'repeat_sales', 'dues', 'payments', 'shoots', 'editing_tasks', 'marketing_tasks'].map(get)
  );
  const month = ctx.today.slice(0, 7);
  const out: Record<string, unknown> = { today: ctx.today, covers: coverage(ctx) };

  if (pipeline && repeat && dues && paid) {
    const received = paid.filter((p) => p.state === 'received' && String(p.received_on).slice(0, 7) === month);
    const waiting = paid.filter((p) => p.state === 'awaiting_verification');
    const stale = pipeline.filter((l) => Number(l.days_waiting_on_proposal) > 3);
    out.new_business_by_stage = byStage(pipeline);
    out.repeat_sales_by_stage = byStage(repeat);
    out.money = {
      received_this_month: add(received, 'amount'),
      still_to_collect_total: add(dues, 'due'),
      of_which_new_business: add(dues.filter((d) => d.sale === 'New business'), 'due'),
      of_which_repeat_sales: add(dues.filter((d) => d.sale !== 'New business'), 'due'),
    };
    out.payments_to_verify = { count: count(waiting), amount: add(waiting, 'amount'), first: top(waiting, ['client', 'amount', 'label']) };
    out.proposals_waiting_over_3_days = { count: count(stale), first: top(stale, ['name', 'value', 'days_waiting_on_proposal']) };
  }
  if (shoots) {
    const live = shoots.filter((s) => s.booking !== 'cancelled' && s.booking !== 'conflict' && !s.editing_only && s.date);
    const order = (a: Row, b: Row) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`);
    const fields = ['date', 'start', 'end', 'client', 'service', 'crew', 'booking'];
    const next = live.filter((s) => String(s.date) > ctx.today && String(s.date) <= addDays(ctx.today, 7)).sort(order);
    const missing = live.filter((s) => s.footage_missing);
    const today = live.filter((s) => s.date === ctx.today).sort(order);
    out.shoots_today = { count: count(today), list: top(today, fields, 10) };
    out.shoots_next_7_days = { count: count(next), first: top(next, fields) };
    out.past_shoots_without_footage = { count: count(missing), first: top(missing, ['client', 'date', 'crew']) };
  }
  if (edits) {
    const open = edits.filter((t) => t.open);
    const late = open.filter((t) => t.overdue).sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)));
    const review = open.filter((t) => t.status === 'Draft Ready');
    out.edits = {
      open: count(open), overdue: count(late), waiting_for_review: count(review),
      most_overdue: top(late, ['client', 'task', 'editor', 'deadline']),
    };
  }
  if (marketing) out.open_marketing_tasks = count(marketing.filter((t) => t.status !== 'Completed'));
  return out;
}

async function clientDetails(ctx: Context, search: string) {
  const term = search.trim().toLowerCase();
  if (term.length < 2) throw new QueryError('Give at least two characters to search for.');
  const all = await allLeadRows(ctx);
  const digits = term.replace(/\D/g, '');
  const exact = all.filter((r) => [r.lead_id, r.name, r.email].some((v) => same(v, term)));
  const hits = exact.length ? exact : all.filter((r) =>
    String(r.name).toLowerCase().indexOf(term) >= 0 || String(r.email).toLowerCase().indexOf(term) >= 0 ||
    (digits.length >= 6 && String(r.phone).replace(/\D/g, '').indexOf(digits) >= 0));
  if (!hits.length) {
    const similar = similarNames(search, all.map((r) => String(r.name)));
    return { matched: 0, ...(similar.length ? { similar_names: similar } : {}) };
  }
  if (hits.length > 1) {
    return { matched: hits.length, choose_one: top(hits, ['lead_id', 'name', 'phone', 'service', 'stage', 'sales_rep', 'added_on'], 8) };
  }
  const id = hits[0].lead_id;
  const about = async (name: string, fields: string[], sortBy: string) => {
    const found = (await DATASETS[name].rows(ctx, {})).filter((r) => r.lead_id === id);
    found.sort((a, b) => String(b[sortBy] ?? '').localeCompare(String(a[sortBy] ?? '')));
    return { count: found.length, list: top(found, fields, 8) };
  };
  const [paid, shoots, edits, repeat] = await Promise.all([
    about('payments', ['amount', 'state', 'label', 'mode', 'kind', 'link_sent_on', 'received_on'], 'link_sent_on'),
    about('shoots', ['date', 'start', 'end', 'service', 'crew', 'booking', 'footage_uploaded'], 'date'),
    about('editing_tasks', ['task', 'editor', 'status', 'deadline', 'overdue'], 'deadline'),
    about('repeat_sales', ['type', 'services', 'value', 'stage', 'collected', 'due', 'created_on'], 'created_on'),
  ]);
  return { client: compact(pick(hits[0], [...LEAD_FIELDS, 'is_client'])), note: 'value, collected and due under client cover the first project only. Add repeat_sales for everything they owe.', payments: paid, shoots, edits, repeat_sales: repeat };
}

async function attendance(ctx: Context, args: any) {
  const time = (v: unknown) => (v ? new Date(String(v)).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : null);
  const day = (l: any): Row => compact({ date: l.date, status: l.status, check_in: time(l.checkIn), check_out: time(l.checkOut) });
  const leave = (l: any): Row => compact({ name: l.employeeName, type: l.leaveType, from: toDate(l.startDate), to: toDate(l.endDate), days: l.totalDays, status: l.status, reason: l.reason });

  if (args.view === 'mine') {
    const [log, summary] = await Promise.all([ctx.load('/attendance/my-attendance'), ctx.load('/attendance/my-summary')]);
    if (!Array.isArray(log?.history)) throw new Error('Unexpected attendance reply');
    return { today: log.today ? day(log.today) : 'Not checked in', recent: log.history.slice(0, 10).map(day), this_month: summary?.months?.[ctx.today.slice(0, 7)] ?? null };
  }
  if (args.view === 'my_leave') {
    const [balance, requests] = await Promise.all([ctx.load('/attendance/leave-balance'), list(ctx, '/attendance/my-leaves', 'leaves')]);
    const b = balance?.balance ?? {};
    return { paid_leave_left: b.remainingPL, paid_leave_total: b.totalPL, sick_leave_left: b.remainingSL, sick_leave_total: b.totalSL, requests: requests.slice(0, 8).map(leave) };
  }
  if (MANAGERS.indexOf(ctx.user.role) < 0) throw new QueryError("This person can only see their own attendance.");
  if (args.view === 'team_leave') {
    const requests = await list(ctx, '/attendance/team-leaves', 'leaves');
    return { total: requests.length, pending: requests.filter((l) => l.status === 'Pending').length, latest: requests.slice(0, 15).map(leave) };
  }
  if (args.view !== 'team_day') throw new QueryError('view must be mine, my_leave, team_day or team_leave.');
  const date = args.date ?? ctx.today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > ctx.today) throw new QueryError('date must be today or earlier, as YYYY-MM-DD.');
  const [logs, users] = await Promise.all([list(ctx, `/attendance/team-attendance?date=${date}`, 'logs'), list(ctx, '/users', 'users')]);
  const counts: Record<string, number> = {};
  logs.forEach((l) => (counts[l.status] = (counts[l.status] ?? 0) + 1));
  return {
    date,
    counts,
    people: logs.map((l) => ({ name: l.employeeName, ...day(l) })),
    no_record: users.filter((u) => u.isActive !== false && !logs.some((l) => same(l.employeeEmail, u.email))).map((u) => u.name),
  };
}
