import { NextResponse } from 'next/server';
import type { Lead, Payment, EditingProject } from '@/lib/sheets/types';

import { getBackendUrl } from '@/lib/backend-url';
import { clientAccount, isVerifiedPayment } from '@/lib/payments';
import { repeatSaleStage } from '@/lib/stages';

async function fetchFromExpress(endpoint: string, token: string | null) {
  try {
    const BACKEND_URL = await getBackendUrl();
    const res = await fetch(`${BACKEND_URL}${endpoint}`, {
      headers: {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      },
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.data || null;
  } catch (err) {
    return null;
  }
}

export const dynamic = 'force-dynamic';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SERVICE_COLORS: Record<string, string> = {
  'Podcast': 'hsl(var(--theme-accent))',
  'Brand Film': 'hsl(var(--success))',
  'Reel': 'hsl(var(--theme-warning))',
  'Product Video': 'hsl(var(--chart-4))',
  'Event Coverage': 'hsl(var(--danger))',
  'Social Media': 'hsl(var(--muted-foreground))',
  'Rentals': 'hsl(var(--chart-5))',
  'Other': 'hsl(var(--chart-2))',
};

function normalizeService(service: string | undefined): string {
  if (!service) return 'Other';
  const s = service.toLowerCase();
  if (s.includes('podcast')) return 'Podcast';
  if (s.includes('reel')) return 'Reel';
  if (s.includes('brand')) return 'Brand Film';
  if (s.includes('product')) return 'Product Video';
  if (s.includes('event') || s.includes('coverage')) return 'Event Coverage';
  if (s.includes('social') || s.includes('media')) return 'Social Media';
  if (s.includes('rent') || s.includes('teleprompter') || s.includes('camera')) return 'Rentals';
  return 'Other';
}

/** Returns today's date as YYYY-MM-DD in IST (Asia/Kolkata, UTC+5:30). */
function getTodayIST(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** Returns { year, month (0-indexed) } for the current month in IST. */
function getThisMonthIST(): { year: number; month: number } {
  const ist = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  return { year: ist.getFullYear(), month: ist.getMonth() };
}

/** Safely parses DD/MM/YYYY, YYYY-MM-DD, or ISO strings into a Date object */
function parseSafeDate(dateStr: string | undefined | null): Date {
  if (!dateStr) return new Date(NaN);
  if (dateStr.includes('/')) {
    const parts = dateStr.split('/');
    if (parts.length === 3) {
      const [day, month, year] = parts;
      // Assume DD/MM/YYYY
      return new Date(`${year}-${month}-${day}T00:00:00`);
    }
  }
  if (dateStr.includes('T')) {
    return new Date(dateStr);
  }
  return new Date(dateStr + 'T00:00:00');
}

/** Returns true if a date string falls in the given IST month. */
function isInMonth(dateStr: string | undefined, year: number, month: number): boolean {
  if (!dateStr) return false;
  const d = parseSafeDate(dateStr);
  if (isNaN(d.getTime())) return false;
  return d.getFullYear() === year && d.getMonth() === month;
}

/** Safe numeric parse ΓÇö returns 0 for falsy / NaN. */
function safeNum(v: string | undefined | null): number {
  const n = parseFloat(String(v ?? '').trim());
  return Number.isFinite(n) ? n : 0;
}

/** Days between a date string and now, rounded down. */
function daysSince(dateStr: string | undefined): number {
  if (!dateStr) return 0;
  const d = parseSafeDate(dateStr);
  if (isNaN(d.getTime())) return 0;
  return Math.floor((Date.now() - d.getTime()) / 86_400_000);
}

import { getAuthenticatedUser, getAccessToken } from '@/lib/auth-server';

export async function GET(request: Request) {
  try {
    const h = request.headers;
    const user = getAuthenticatedUser(h);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const token = getAccessToken(h);

    const [leadsRes, paymentsRes, editingRes, shootsRes, repeatRes] = await Promise.all([
      fetchFromExpress('/clients', token),
      fetchFromExpress('/payments', token),
      fetchFromExpress('/editing', token),
      fetchFromExpress('/shoots', token),
      fetchFromExpress('/upsell-crosssell', token),
    ]);

    const allLeads: Lead[] = leadsRes?.leads || [];
    const allPayments: Payment[] = paymentsRes?.payments || [];
    const allEditing: EditingProject[] = editingRes?.editingProjects || editingRes?.editing || [];
    const allShoots: any[] = shootsRes?.shoots || [];
    const allEditingTasks: any[] = editingRes?.tasks || [];

    let leads = allLeads;
    let payments = allPayments;
    let editingProjects = allEditing;
    let shoots = allShoots;
    let editingTasks = allEditingTasks;

    if (user.role === 'sales' || user.role === 'admin') {
      leads = allLeads.filter(
        (lead) =>
          lead.assignedTo.trim().toLowerCase() === user.name.trim().toLowerCase() ||
          lead.assignedTo.trim().toLowerCase() === user.email.trim().toLowerCase() ||
          lead.assignedTo.trim().toLowerCase() === user.username.trim().toLowerCase()
      );
      const allowedLeadIds = new Set(leads.map((l) => l.leadId));
      payments = allPayments.filter((p) => p.leadId && allowedLeadIds.has(p.leadId));
      editingProjects = allEditing.filter((e) => e.leadId && allowedLeadIds.has(e.leadId));
    } else if (user.role === 'editor') {
      editingProjects = allEditing.filter(
        (edit) =>
          edit.editorEmail.trim().toLowerCase() === user.email.trim().toLowerCase() ||
          edit.editorName.trim().toLowerCase() === user.name.trim().toLowerCase()
      );
      editingTasks = allEditingTasks.filter(
        (t) => t.assigned_to_email.trim().toLowerCase() === user.email.trim().toLowerCase()
      );
      const allowedLeadIds = new Set(editingProjects.map((e) => e.leadId));
      leads = allLeads.filter((l) => l.leadId && allowedLeadIds.has(l.leadId));
      payments = allPayments.filter((p) => p.leadId && allowedLeadIds.has(p.leadId));
    } else if (user.role === 'shoot') {
      const userShoots = allShoots.filter(
        (shoot) =>
          shoot.shootMemberEmail.trim().toLowerCase() === user.email.trim().toLowerCase() ||
          shoot.shootMemberName.trim().toLowerCase() === user.name.trim().toLowerCase()
      );
      shoots = userShoots;
      const allowedLeadIds = new Set(userShoots.map((s) => s.leadId));
      leads = allLeads.filter((l) => l.leadId && allowedLeadIds.has(l.leadId));
      payments = allPayments.filter((p) => p.leadId && allowedLeadIds.has(p.leadId));
      editingProjects = allEditing.filter((e) => e.leadId && allowedLeadIds.has(e.leadId));
      // Shoot role doesn't need editingTasks
      editingTasks = [];
    }

    // Extra revisions used to be saved without a payment id. Their money still counts.
    const validPayments = payments
      .map((p) => ({ ...p, paymentId: String(p.paymentId || (p as any)._id || '').trim() }))
      .filter((p) => p.paymentId !== '');

    // 1. Group payments by leadId for type inference
    const paymentsByLead: Record<string, Payment[]> = {};
    for (const p of validPayments) {
      if (!p.leadId) continue;
      if (!paymentsByLead[p.leadId]) {
        paymentsByLead[p.leadId] = [];
      }
      paymentsByLead[p.leadId].push(p);
    }

    const parsePaymentDate = (p: Payment) => {
      const d = parseSafeDate(p.paymentLinkSentAt);
      return isNaN(d.getTime()) ? 0 : d.getTime();
    };

    for (const leadId in paymentsByLead) {
      paymentsByLead[leadId].sort((a, b) => parsePaymentDate(a) - parsePaymentDate(b));
    }

    // 2. Map payments to invoices
    const invoices = validPayments.map((p) => {
      const amountVal = parseFloat(p.amount) || 0;
      const statusLower = (p.paymentStatus || '').trim().toLowerCase();

      let status: 'paid' | 'unpaid' | 'partial' | 'overdue' = 'unpaid';
      const isVerified = isVerifiedPayment(p);
      const isPendingVer = ['pending verification', 'screenshot uploaded - pending verification'].includes(statusLower);

      if (isVerified) {
        status = 'paid';
      } else if (isPendingVer) {
        status = 'partial';
      } else {
        status = 'unpaid';
      }

      const linkSentDate = p.paymentLinkSentAt ? parseSafeDate(p.paymentLinkSentAt) : null;
      let dueDateStr = '';
      if (linkSentDate && !isNaN(linkSentDate.getTime())) {
        const dueDateObj = new Date(linkSentDate.getTime() + 7 * 24 * 60 * 60 * 1000);
        dueDateStr = dueDateObj.toISOString();

        if (status !== 'paid' && Date.now() > dueDateObj.getTime()) {
          status = 'overdue';
        }
      } else {
        dueDateStr = new Date().toISOString();
      }

      const leadPayments = paymentsByLead[p.leadId] || [];
      const index = leadPayments.findIndex((x) => x.paymentId === p.paymentId);
      let type: 'advance' | 'final' | 'installment' = 'advance';
      if (leadPayments.length > 1) {
        if (index === 0) {
          type = 'advance';
        } else if (index === leadPayments.length - 1) {
          type = 'final';
        } else {
          type = 'installment';
        }
      }

      return {
        id: p.paymentId,
        projectId: p.leadId,
        clientName: p.clientName || 'Unknown Client',
        amount: amountVal,
        status,
        dueDate: dueDateStr,
        paidDate: isVerified ? (p.verifiedAt || p.paymentLinkSentAt) : undefined,
        type,
      };
    });

    // 3. Analytics Aggregations
    const currentYear = new Date().getFullYear();
    const getMonthName = (dateStr: string | undefined) => {
      if (!dateStr) return null;
      const d = parseSafeDate(dateStr);
      if (isNaN(d.getTime())) return null;
      if (d.getFullYear() === currentYear) {
        return MONTH_NAMES[d.getMonth()];
      }
      return null;
    };

    const revenueByMonth: Record<string, number> = {};
    const projectsByMonth: Record<string, Set<string>> = {};
    const leadsCountByMonth: Record<string, number> = {};
    const convertedCountByMonth: Record<string, number> = {};

    MONTH_NAMES.forEach((m) => {
      revenueByMonth[m] = 0;
      projectsByMonth[m] = new Set<string>();
      leadsCountByMonth[m] = 0;
      convertedCountByMonth[m] = 0;
    });

    // Populate revenue
    for (const p of validPayments) {
      const isVerified = isVerifiedPayment(p);
      if (!isVerified) continue;

      const m = getMonthName(p.verifiedAt || p.paymentLinkSentAt);
      if (m) {
        revenueByMonth[m] += parseFloat(p.amount) || 0;
      }
    }

    // Populate projects and sales trend
    for (const lead of leads) {
      const m = getMonthName(lead.date);
      if (m) {
        leadsCountByMonth[m]++;
        if (lead.proposalAccepted) {
          convertedCountByMonth[m]++;
          projectsByMonth[m].add(lead.leadId);
        }
      }
    }

    const REVENUE_DATA = MONTH_NAMES.map((m) => ({
      month: m,
      revenue: revenueByMonth[m],
      projects: projectsByMonth[m].size,
    }));

    const SALES_TREND = MONTH_NAMES.map((m) => ({
      month: m,
      leads: leadsCountByMonth[m],
      converted: convertedCountByMonth[m],
    }));

    // Service distribution (revenue-weighted, existing chart)
    const serviceCounts: Record<string, number> = {};
    for (const lead of leads) {
      const norm = normalizeService(lead.servicePitched);
      serviceCounts[norm] = (serviceCounts[norm] || 0) + 1;
    }
    const SERVICE_DISTRIBUTION = Object.keys(serviceCounts).map((name) => ({
      name,
      value: serviceCounts[name],
      color: SERVICE_COLORS[name] || 'hsl(var(--muted-foreground))',
    }));

    // Status distribution
    const statusCounts: Record<string, number> = {
      Active: 0,
      'In Progress': 0,
      'On Hold': 0,
      Closed: 0,
    };
    for (const lead of leads) {
      const s = (lead.status || '').trim().toLowerCase();
      if (['proposal accepted', 'shoot scheduled', 'editing', 'draft sent', 'existing client', 'payment verified', 'payment completed'].includes(s)) {
        statusCounts['Active']++;
      } else if (['new lead', 'proposal sent', 'awaiting payment'].includes(s)) {
        statusCounts['In Progress']++;
      } else if (['delivered', 'closed'].includes(s)) {
        statusCounts['Closed']++;
      } else {
        statusCounts['On Hold']++;
      }
    }
    const STATUS_DISTRIBUTION = [
      { name: 'Active', value: statusCounts['Active'], color: 'hsl(var(--success))' },
      { name: 'In Progress', value: statusCounts['In Progress'], color: 'hsl(var(--theme-accent))' },
      { name: 'On Hold', value: statusCounts['On Hold'], color: 'hsl(var(--theme-warning))' },
      { name: 'Closed', value: statusCounts['Closed'], color: 'hsl(var(--muted-foreground))' },
    ];

    // Editors performance (from Editing sheet)
    const editorsMap: Record<string, {
      id: string;
      name: string;
      initials: string;
      email: string;
      status: 'available' | 'busy' | 'offline';
      activeProjects: number;
      completedProjects: number;
      specialization: Set<string>;
    }> = {};

    for (const proj of editingProjects) {
      const name = (proj.editorName || '').trim();
      if (!name) continue;

      if (!editorsMap[name]) {
        const words = name.split(/\s+/);
        const initials = words.map((w) => w[0]?.toUpperCase()).join('').slice(0, 2);
        const id = 'ed_' + name.toLowerCase().replace(/[^a-z0-9]/g, '_');

        editorsMap[name] = {
          id,
          name,
          initials,
          email: proj.editorEmail || '',
          status: 'available',
          activeProjects: 0,
          completedProjects: 0,
          specialization: new Set<string>(),
        };
      }

      const isDelivered = (proj.status || '').trim().toLowerCase() === 'delivered' || proj.finalDelivered;
      if (isDelivered) {
        editorsMap[name].completedProjects++;
      } else {
        editorsMap[name].activeProjects++;
      }

      if (proj.serviceType) {
        editorsMap[name].specialization.add(normalizeService(proj.serviceType));
      }
    }

    const EDITORS = Object.values(editorsMap).map((e) => ({
      ...e,
      status: e.activeProjects > 0 ? ('busy' as const) : ('available' as const),
      specialization: Array.from(e.specialization),
    }));

    // Overall metrics
    const totalRevenue = validPayments.reduce((sum, p) => {
      const isVerified = isVerifiedPayment(p);
      return sum + (isVerified ? (parseFloat(p.amount) || 0) : 0);
    }, 0);

    const totalProjects = leads.filter((l) => l.proposalAccepted).length;
    const avgProject = totalProjects > 0 ? totalRevenue / totalProjects : 0;
    const totalLeads = leads.length;
    const totalConverted = leads.filter((l) => l.proposalAccepted).length;
    const conversionRate = totalLeads > 0 ? (totalConverted / totalLeads) * 100 : 0;

    // -------------------------------------------------------------------------
    // NEW METRICS
    // -------------------------------------------------------------------------

    const todayIST = getTodayIST();
    const { year: istYear, month: istMonth } = getThisMonthIST();

    // --- salesMetrics ---
    const convertedLeads = leads.filter((l) => l.proposalAccepted);

    const newClientsAdded = convertedLeads.filter((l) => isInMonth(l.date, istYear, istMonth)).length;

    // Accepted first projects and repeat sales, with the same balance rules as Clients.
    const priceOf = (cost: unknown) => safeNum(String(cost ?? '').replace(/[^\d.]/g, ''));
    const visibleLeadIds = new Set(leads.map((l) => l.leadId));
    const acceptedRepeats = ((repeatRes?.entries || []) as any[]).filter(
      (e) => visibleLeadIds.has(e.clientLeadId) && !['lead', 'proposal'].includes(repeatSaleStage(e))
    );
    const accounts = leads.map((l) =>
      clientAccount(paymentsByLead[l.leadId] ?? [], [
        ...(l.proposalAccepted ? [{ id: '', cost: priceOf(l.cost), status: l.status as string | undefined }] : []),
        ...acceptedRepeats.filter((e) => e.clientLeadId === l.leadId).map((e) => ({ id: String(e._id), cost: priceOf(e.cost) })),
      ], ((paymentsRes?.openExtras || []) as any[]).filter((x) => x.leadId === l.leadId))
    );
    const totalSalesValue = accounts.reduce((sum, a) => sum + a.sold, 0);

    const totalCollectionValue = validPayments.reduce((sum, p) => {
      const isVerified = isVerifiedPayment(p);
      return sum + (isVerified ? safeNum(p.amount) : 0);
    }, 0);

    const totalPendingAmount = accounts.reduce((sum, a) => sum + a.outstanding, 0);

    const serviceClientCounts: Record<string, number> = {};
    for (const lead of convertedLeads) {
      const norm = normalizeService(lead.servicePitched);
      serviceClientCounts[norm] = (serviceClientCounts[norm] || 0) + 1;
    }
    const serviceWiseClients = Object.entries(serviceClientCounts).map(([name, count]) => ({
      name,
      count,
      color: SERVICE_COLORS[name] || 'hsl(var(--muted-foreground))',
    }));

    const salesMetrics = {
      newClientsAdded,
      totalSalesValue,
      totalCollectionValue,
      totalPendingAmount,
      serviceWiseClients,
    };

    // --- shootMetrics ---
    const shootsToday = shoots.filter((s) => s.shootDate === todayIST).length;
    const shootsFuture = shoots.filter((s) => s.shootDate > todayIST).length;
    const shootsPast = shoots.filter((s) => s.shootDate < todayIST && s.shootDate !== '').length;

    // A rescheduled shoot leaves its cancelled record behind, extras included.
    const thisMonthShoots = shoots.filter(
      (s) => isInMonth(s.shootDate, istYear, istMonth) && !['cancelled', 'conflict'].includes(s.bookingStatus ?? '')
    );

    let shootExtraHoursSummary = 0;
    for (const s of thisMonthShoots) {
      const hrs = safeNum(s.extraDurationHours);
      if (hrs > 0) shootExtraHoursSummary += hrs;
    }

    const shootExtraEquipment = thisMonthShoots.filter(
      (s) => safeNum(s.extraCamera) > 0 || safeNum(s.extraTeleprompter) > 0
    ).length;

    const recordTimes = thisMonthShoots.map((s) => safeNum(s.recordTime)).filter((v) => v > 0);
    const studioTimes = thisMonthShoots.map((s) => safeNum(s.studioTime)).filter((v) => v > 0);
    const avgRecordTime = recordTimes.length > 0 ? recordTimes.reduce((a, b) => a + b, 0) / recordTimes.length : 0;
    const avgStudioTime = studioTimes.length > 0 ? studioTimes.reduce((a, b) => a + b, 0) / studioTimes.length : 0;

    const shootMetrics = {
      shootsToday,
      shootsFuture,
      shootsPast,
      shootExtraHoursSummary: Math.round(shootExtraHoursSummary * 100) / 100,
      shootExtraEquipment,
      avgRecordTime: Math.round(avgRecordTime * 100) / 100,
      avgStudioTime: Math.round(avgStudioTime * 100) / 100,
    };

    // --- editingMetrics ---
    const now = Date.now();
    const TWO_DAYS_MS = 2 * 86_400_000;

    let editTotal = 0;
    let editNotStarted = 0;
    let editInProgress = 0;
    let editSharedForReview = 0;
    let editDelivered = 0;
    let editOutOfTAT = 0;
    const agingList: { task_id: string; client_name: string; task_label: string; assigned_to_name: string; days: number }[] = [];

    const editorStatsMap: Record<string, {
      editor_name: string;
      editor_email: string;
      assigned: number;
      inProgress: number;
      sharedForReview: number;
      delivered: number;
      outOfTAT: number;
    }> = {};

    for (const task of editingTasks) {
      editTotal++;
      const statusRaw = (task.status || '').trim();
      const statusLower = statusRaw.toLowerCase();
      const isDelivered = task.finalDelivered === 'true' || task.finalDelivered === true as unknown as string || statusLower === 'delivered';
      const deadlineMs = task.deadlineAt ? new Date(task.deadlineAt).getTime() : 0;
      const isOutOfTAT = !isDelivered && deadlineMs > 0 && now > deadlineMs;
      const assignedAtParsed = task.assignedAt ? new Date(task.assignedAt).getTime() : 0;

      if (isDelivered) {
        editDelivered++;
      } else if (statusLower === 'in progress') {
        editInProgress++;
      } else if (statusLower === 'shared for review' || statusLower === 'pending review') {
        editSharedForReview++;
      } else if (statusLower === 'assigned') {
        // Only "not started" if assigned more than 2 days ago
        const ageMs = assignedAtParsed > 0 ? now - assignedAtParsed : 0;
        if (ageMs > TWO_DAYS_MS) {
          editNotStarted++;
        }
      }
      // out of TAT counted separately (can overlap statuses)
      if (isOutOfTAT) editOutOfTAT++;

      // Aging list for non-delivered tasks
      if (!isDelivered) {
        const days = assignedAtParsed > 0 ? Math.floor((now - assignedAtParsed) / 86_400_000) : 0;
        agingList.push({
          task_id: task.taskId || task.task_id,
          client_name: task.clientName || task.client_name,
          task_label: task.taskLabel || task.task_label,
          assigned_to_name: task.assignedToName || task.assigned_to_name,
          days,
        });
      }

      // Per-editor stats
      const editorKey = task.assignedToEmail || task.assigned_to_email || task.assignedToName || task.assigned_to_name || 'unknown';
      if (!editorStatsMap[editorKey]) {
        editorStatsMap[editorKey] = {
          editor_name: task.assignedToName || task.assigned_to_name || 'Unknown',
          editor_email: task.assignedToEmail || task.assigned_to_email || '',
          assigned: 0,
          inProgress: 0,
          sharedForReview: 0,
          delivered: 0,
          outOfTAT: 0,
        };
      }
      const es = editorStatsMap[editorKey];
      if (isDelivered) {
        es.delivered++;
      } else if (statusLower === 'in progress') {
        es.inProgress++;
      } else if (statusLower === 'shared for review' || statusLower === 'pending review') {
        es.sharedForReview++;
      } else if (statusLower === 'assigned') {
        es.assigned++;
      }
      if (isOutOfTAT) es.outOfTAT++;
    }

    agingList.sort((a, b) => b.days - a.days);
    const aging = agingList.slice(0, 50);

    const tasksPerEditor = Object.values(editorStatsMap);
    const loadCapacity = tasksPerEditor.map((e) => ({
      editor_name: e.editor_name,
      activeCount: e.assigned + e.inProgress,
    }));

    const editingMetrics = {
      total: editTotal,
      notStarted: editNotStarted,
      inProgress: editInProgress,
      sharedForReview: editSharedForReview,
      delivered: editDelivered,
      outOfTAT: editOutOfTAT,
      aging,
      tasksPerEditor,
      loadCapacity,
    };

    return NextResponse.json({
      success: true,
      invoices,
      analytics: {
        totalRevenue,
        totalProjects,
        avgProject,
        conversionRate,
        REVENUE_DATA,
        SERVICE_DISTRIBUTION,
        STATUS_DISTRIBUTION,
        SALES_TREND,
        EDITORS,
        salesMetrics,
        shootMetrics,
        editingMetrics,
      },
    });
  } catch (error) {
    console.error('Failed to aggregate real-time sheets data:', error);
    const message = error instanceof Error ? error.message : 'Unknown error occurred';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
