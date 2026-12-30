'use client';

import { addonStatus, billableAddons } from '@/lib/shoot-addons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Columns } from '@/components/shared/Charts';
import { ChevronRight } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { FilterChips } from '@/components/shared/FilterChips';
import { StatCard } from '@/components/shared/StatCard';
import { DashboardShimmer } from '@/components/shared/ShimmerLoader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate, formatINR } from '@/lib/formatter';
import { isPendingPaymentVerification } from '@/lib/sheets/payment-utils';
import { countByStage, leadStage, repeatSaleStage, STAGES, type StageId } from '@/lib/stages';
import { PERIODS, periodRange, rangeQuery, type Period } from '@/lib/period';
import { cn } from '@/lib/utils';

const DAY = 86_400_000;
const isTrue = (value: unknown) => String(value ?? '').trim().toLowerCase() === 'true';
const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (list: any[], key: string) => {
  const unique = Array.from(new Set(list.map((x) => x[key]).filter(Boolean)));
  return unique.length > 3 ? `${unique.slice(0, 3).join(', ')} and ${unique.length - 3} more` : unique.join(', ');
};

interface DashboardData {
  realtime: any;
  shoots: any[];
  tasks: any[];
  leads: any[];
  entries: any[];
  repeatPayments: any[];
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const responses = await Promise.all(
        [
          '/api/realtime-data',
          '/api/shoots',
          '/api/editing',
          '/api/clients',
          '/api/upsell-crosssell',
          '/api/payments?upsell=1',
        ].map((url) => fetch(url, { cache: 'no-store' }))
      );
      const [realtime, shoots, editing, clients, repeat, payments] = await Promise.all(
        responses.map((res) => (res.ok ? res.json() : null))
      );
      if (!realtime && !clients) throw new Error('No data');
      setData((prev) => ({
        realtime: realtime ?? prev?.realtime,
        shoots: shoots?.shoots ?? prev?.shoots ?? [],
        tasks: editing?.tasks ?? prev?.tasks ?? [],
        leads: clients?.leads ?? prev?.leads ?? [],
        entries: repeat?.data?.entries ?? prev?.entries ?? [],
        repeatPayments: payments?.payments ?? prev?.repeatPayments ?? [],
      }));
      setFailed(false);
    } catch (error) {
      console.error('Error loading dashboard:', error);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = setInterval(load, 30_000);
    return () => clearInterval(interval);
  }, [load]);

  const view = useMemo(() => {
    if (!data) return null;
    const now = Date.now();
    const today = localDate(new Date());
    const tomorrow = localDate(new Date(now + DAY));
    const newBusiness = data.leads.filter((l) => !l.isExistingClient);
    const active = data.shoots.filter((s) => !['cancelled', 'conflict'].includes(s.bookingStatus ?? ''));

    const toVerify = newBusiness.filter(isPendingPaymentVerification);
    const repeatToVerify = data.repeatPayments.filter((p) => /screenshot|pending verification/i.test(p.paymentStatus ?? ''));
    const staleProposals = newBusiness.filter(
      (l) =>
        leadStage(l) === 'proposal' &&
        l.status !== 'Proposal Revoked' &&
        l.proposalSentAt &&
        now - new Date(l.proposalSentAt).getTime() > 3 * DAY
    );
    const unpitched = newBusiness.filter((l) => leadStage(l) === 'lead');
    const open = data.tasks.filter((t) => !t.finalDelivered && t.status !== 'Delivered');
    const overdue = open.filter((t) => t.deadlineAt && new Date(t.deadlineAt).getTime() < now);
    const reviews = open.filter((t) => t.status === 'Draft Ready');
    const tentative = active.filter((s) => s.bookingStatus === 'tentative' && s.shootDate >= today);
    const missingFootage = active.filter((s) => s.shootDate && s.shootDate < today && !isTrue(s.driveLinkUploaded));

    const addons = billableAddons(data.shoots);
    const addonsToVerify = addons.filter((s) => addonStatus(s) === 'screenshot_received');
    const addonsToPrice = addons.filter((s) => addonStatus(s) === 'pending');

    const attention = [
      { items: overdue, urgent: true, title: `${plural(overdue.length, 'edit')} past deadline`, detail: names(overdue, 'clientName'), href: '/manager?tab=task_board' },
      { items: toVerify, urgent: true, title: `${plural(toVerify.length, 'payment')} to verify`, detail: names(toVerify, 'name'), href: '/sales?tab=payments' },
      { items: repeatToVerify, urgent: true, title: `${plural(repeatToVerify.length, 'repeat-sale payment')} to verify`, detail: names(repeatToVerify, 'clientName'), href: '/repeat-sales?stage=payment' },
      { items: addonsToVerify, urgent: true, title: `${plural(addonsToVerify.length, 'extra equipment payment')} to verify`, detail: names(addonsToVerify, 'clientName'), href: '/manager?tab=extra_equipment' },
      { items: addonsToPrice, title: `${plural(addonsToPrice.length, 'shoot')} with extras to price`, detail: names(addonsToPrice, 'clientName'), href: '/manager?tab=extra_equipment' },
      { items: missingFootage, urgent: true, title: `${plural(missingFootage.length, 'shoot')} without footage uploaded`, detail: names(missingFootage, 'clientName'), href: '/shoot' },
      { items: reviews, title: `${plural(reviews.length, 'draft')} ready for review`, detail: names(reviews, 'clientName'), href: '/manager?tab=verify_editor_work' },
      { items: tentative, title: `${plural(tentative.length, 'tentative booking')} to confirm`, detail: names(tentative, 'clientName'), href: '/sales?tab=calendar' },
      { items: staleProposals, title: `${plural(staleProposals.length, 'proposal')} waiting over 3 days`, detail: names(staleProposals, 'name'), href: '/sales?stage=proposal' },
      { items: unpitched, title: `${plural(unpitched.length, 'lead')} not pitched yet`, detail: names(unpitched, 'name'), href: '/sales?stage=lead' },
    ].filter((row) => row.items.length > 0);

    return {
      attention,
      today,
      tomorrow,
      leadCounts: countByStage(newBusiness, leadStage),
      repeatCounts: countByStage(data.entries, repeatSaleStage),
      upcoming: active
        .filter((s) => s.shootDate && s.shootDate >= today && !isTrue(s.driveLinkUploaded))
        .sort((a, b) => `${a.shootDate}${a.shootStartTime ?? ''}`.localeCompare(`${b.shootDate}${b.shootStartTime ?? ''}`))
        .slice(0, 6),
    };
  }, [data]);

  if (!data || !view) {
    if (!failed) return <DashboardShimmer />;
    return (
      <div className="py-20 text-center">
        <h1 className="text-lg font-semibold">The dashboard couldn&apos;t load</h1>
        <p className="mb-4 mt-1 text-muted-foreground">The server didn&apos;t respond. Check that it is running, then try again.</p>
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }

  const analytics = data.realtime?.analytics;
  const sales = analytics?.salesMetrics;
  const revenue: { month: string; revenue: number }[] = analytics?.REVENUE_DATA ?? [];
  const editors: any[] = [...(analytics?.editingMetrics?.tasksPerEditor ?? [])].sort(
    (a, b) => b.assigned + b.inProgress - (a.assigned + a.inProgress)
  );
  const maxLoad = Math.max(1, ...editors.map((e) => e.assigned + e.inProgress));

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description={new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
      />

      {failed && (
        <p role="status" className="mb-4 rounded-md bg-warning/10 px-3 py-2 text-warning">
          The last refresh failed, so these figures may be out of date.
        </p>
      )}

      <Activity />

      <PipelineTable leadCounts={view.leadCounts} repeatCounts={view.repeatCounts} />

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {view.attention.length === 0 ? (
              <p className="px-3 pb-4 text-muted-foreground">Nothing is waiting on you.</p>
            ) : (
              <ul>
                {view.attention.map((row) => (
                  <li key={row.title}>
                    <Link
                      href={row.href}
                      className="flex items-center gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className={cn('block font-medium', row.urgent && 'text-danger')}>{row.title}</span>
                        <span className="block truncate text-[13px] text-muted-foreground">{row.detail}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Next shoots</CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {view.upcoming.length === 0 ? (
              <p className="px-3 pb-4 text-muted-foreground">No shoots booked. Schedule one from a paid lead.</p>
            ) : (
              <ul>
                {view.upcoming.map((s) => (
                  <li key={s.id ?? s.shootId} className="flex items-baseline gap-3 px-3 py-2.5">
                    <span className="w-24 shrink-0 text-[13px] tabular-nums">
                      <span className={cn('block', s.shootDate === view.today && 'font-semibold')}>
                        {s.shootDate === view.today ? 'Today' : s.shootDate === view.tomorrow ? 'Tomorrow' : formatDate(s.shootDate).replace(/ \d{4}$/, '')}
                      </span>
                      <span className="block text-muted-foreground">{s.shootStartTime || 'Time not set'}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{s.clientName}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">
                        {s.bookingStatus === 'tentative' ? 'Tentative, ' : ''}
                        {s.shootMemberName || 'No crew assigned'}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <h2 className="mb-3 mt-8 text-[15px] font-semibold">Money</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Collected" value={formatINR(sales?.totalCollectionValue ?? 0)} description="Verified payments" />
        <StatCard title="Still to collect" value={formatINR(sales?.totalPendingAmount ?? 0)} description="On accepted work" />
        <StatCard title="Total sold" value={formatINR(sales?.totalSalesValue ?? 0)} description="All accepted proposals" />
        <StatCard title="New clients" value={sales?.newClientsAdded ?? 0} description="This month" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Revenue by month</CardTitle>
            <Link href="/analytics" className="text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground">
              Open analytics
            </Link>
          </CardHeader>
          <CardContent>
            {revenue.length === 0 ? (
              <p className="text-muted-foreground">No verified payments yet.</p>
            ) : (
              <Columns
                data={revenue}
                x="month"
                money
                series={[{ key: 'revenue', label: 'Revenue', color: 'hsl(var(--chart-1))' }]}
              />
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Editor workload</CardTitle>
          </CardHeader>
          <CardContent>
            {editors.length === 0 ? (
              <p className="text-muted-foreground">No edits assigned yet.</p>
            ) : (
              <ul className="space-y-4">
                {editors.slice(0, 6).map((e) => {
                  const load = e.assigned + e.inProgress;
                  return (
                    <li key={e.editor_email || e.editor_name}>
                      <div className="flex justify-between gap-3">
                        <span className="truncate font-medium">{e.editor_name}</span>
                        <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
                          {load} active
                          {e.outOfTAT > 0 && <span className="text-danger">, {e.outOfTAT} late</span>}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-muted">
                        <div className="h-full rounded-full bg-chart-1" style={{ width: `${(load / maxLoad) * 100}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** The same five counts for whichever period is chosen. */
function Activity() {
  const [period, setPeriod] = useState<Period>('monthly');
  const [result, setResult] = useState<{ period: Period; data: any } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/dashboard/activity?${rangeQuery(periodRange(period))}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('Request failed');
        const data = await res.json();
        if (current) {
          setResult({ period, data });
          setFailed(false);
        }
      } catch {
        if (current) setFailed(true);
      }
    };
    void load();
    const interval = setInterval(load, 30_000);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [period]);

  const { startDate, endDate } = periodRange(period);
  const range = !startDate ? 'Everything so far' : startDate === endDate ? formatDate(startDate) : `${formatDate(startDate)} to ${formatDate(endDate)}`;
  // Never show one period's figures under another period's name.
  const data = result?.period === period ? result.data : null;
  const show = (value: number | undefined) => (data ? value ?? 0 : failed ? '–' : '…');

  return (
    <section aria-label="Activity" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">{failed && !data ? 'These figures could not load. Trying again.' : range}</p>
        <FilterChips label="Period" options={PERIODS} value={period} onChange={setPeriod} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-live="polite">
        <StatCard title="Leads added" value={show(data?.leadsAdded)} />
        <StatCard title="Proposals sent" value={show(data?.proposalsSent)} />
        <StatCard title="Payments received" value={show(data?.paymentsReceived)} description={data ? formatINR(data.amountReceived ?? 0) : undefined} />
        <StatCard title="Shoots completed" value={show(data?.shootsCompleted)} />
        <StatCard title="Edits delivered" value={show(data?.editsDelivered)} />
      </div>
    </section>
  );
}

/** Both sales streams against the same six stages. Every number opens its list. */
function PipelineTable({
  leadCounts,
  repeatCounts,
}: {
  leadCounts: Record<StageId, number>;
  repeatCounts: Record<StageId, number>;
}) {
  const rows = [
    { label: 'New business', href: '/sales', counts: leadCounts },
    { label: 'Repeat sales', href: '/repeat-sales', counts: repeatCounts },
  ];
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[640px] table-fixed border-collapse">
        <thead>
          <tr className="border-b">
            <th className="w-36 px-4 py-2.5 text-left font-semibold">Pipeline</th>
            {STAGES.map((s) => (
              <th key={s.id} scope="col" className="border-l px-4 py-2.5 text-left text-[13px] font-medium text-muted-foreground">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.href} className="border-b last:border-0">
              <th scope="row" className="px-4 text-left text-sm font-medium">
                <Link href={row.href} className="hover:underline hover:underline-offset-4">
                  {row.label}
                </Link>
              </th>
              {STAGES.map((s) => (
                <td key={s.id} className="border-l p-0">
                  <Link
                    href={`${row.href}?stage=${s.id}`}
                    aria-label={`${row.label}, ${s.label}: ${row.counts[s.id]}`}
                    className={cn(
                      'block px-4 py-2.5 text-2xl font-semibold tabular-nums transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                      row.counts[s.id] === 0 && 'text-muted-foreground/60'
                    )}
                  >
                    {row.counts[s.id]}
                  </Link>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
