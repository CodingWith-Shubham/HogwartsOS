'use client';

import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { BarList, Columns } from '@/components/shared/Charts';
import { CorrectionsVsRevisionsWidget } from '@/components/dashboard/CorrectionsVsRevisionsWidget';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatINR, formatPercent } from '@/lib/formatter';
import { useRealtimeData } from '@/hooks/use-realtime-data';

const BLUE = 'hsl(var(--chart-1))';
const ORANGE = 'hsl(var(--chart-2))';

export default function AnalyticsPage() {
  const { analytics, loading, error, refresh } = useRealtimeData();
  const header = <PageHeader title="Analytics" description={`Sales and production in ${new Date().getFullYear()}`} />;

  if (error) {
    return (
      <div>
        {header}
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <p>Analytics could not load: {error}</p>
          <Button onClick={refresh} variant="outline">Try again</Button>
        </Card>
      </div>
    );
  }

  if (loading || !analytics) {
    return (
      <div>
        {header}
        <div className="space-y-6">
          <Card className="h-24 animate-pulse" />
          <Card className="h-72 animate-pulse" />
          <Card className="h-72 animate-pulse" />
        </div>
      </div>
    );
  }

  const {
    totalRevenue,
    totalProjects,
    avgProject,
    conversionRate,
    REVENUE_DATA,
    SERVICE_DISTRIBUTION,
    SALES_TREND,
    EDITORS,
    shootMetrics,
    editingMetrics,
  } = analytics;

  const editors = editingMetrics?.tasksPerEditor.length
    ? editingMetrics.tasksPerEditor.map((e) => ({
        id: e.editor_email || e.editor_name,
        name: e.editor_name,
        assigned: e.assigned,
        inProgress: e.inProgress,
        delivered: e.delivered,
        late: e.outOfTAT as number | null,
      }))
    : EDITORS.map((e) => ({
        id: e.id,
        name: e.name,
        assigned: e.activeProjects + e.completedProjects,
        inProgress: e.activeProjects,
        delivered: e.completedProjects,
        late: null as number | null,
      }));
  editors.sort((a, b) => b.delivered - a.delivered);

  return (
    <div className="space-y-6">
      {header}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Revenue" value={formatINR(totalRevenue)} />
        <StatCard title="Projects" value={totalProjects} />
        <StatCard title="Average project" value={formatINR(avgProject)} />
        <StatCard title="Leads that converted" value={formatPercent(conversionRate)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Revenue by month</CardTitle></CardHeader>
          <CardContent>
            <Columns data={REVENUE_DATA} x="month" money series={[{ key: 'revenue', label: 'Revenue', color: BLUE }]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Leads and accepted proposals</CardTitle></CardHeader>
          <CardContent>
            <Columns
              data={SALES_TREND}
              x="month"
              className="h-48"
              series={[
                { key: 'leads', label: 'Leads', color: BLUE },
                { key: 'converted', label: 'Accepted', color: ORANGE },
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Leads by service</CardTitle></CardHeader>
          <CardContent>
            <BarList items={SERVICE_DISTRIBUTION} emptyMessage="No leads yet." />
          </CardContent>
        </Card>
        {editingMetrics && (
          <Card>
            <CardHeader><CardTitle>Editing tasks by status</CardTitle></CardHeader>
            <CardContent>
              <BarList
                sort={false}
                items={[
                  { name: 'Not started', value: editingMetrics.notStarted },
                  { name: 'In progress', value: editingMetrics.inProgress },
                  { name: 'In review', value: editingMetrics.sharedForReview },
                  { name: 'Delivered', value: editingMetrics.delivered },
                ]}
              />
              <p className="mt-5 text-muted-foreground">
                {editingMetrics.total} tasks in all, {editingMetrics.outOfTAT} past deadline.
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {shootMetrics && (
        <Card>
          <CardHeader><CardTitle>Shoots</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
              {[
                ['Today', shootMetrics.shootsToday],
                ['Upcoming', shootMetrics.shootsFuture],
                ['Completed', shootMetrics.shootsPast],
                ['With extra equipment', shootMetrics.shootExtraEquipment],
                ['Extra hours this month', `${shootMetrics.shootExtraHoursSummary} h`],
                ['Average recording', `${shootMetrics.avgRecordTime} h`],
                ['Average studio time', `${shootMetrics.avgStudioTime} h`],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[13px] text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Editors</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {editors.length === 0 ? (
            <p className="text-muted-foreground">No editing work assigned yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-0">Editor</TableHead>
                  <TableHead className="text-right">Assigned</TableHead>
                  <TableHead className="text-right">In progress</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="pr-0 text-right">Past deadline</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {editors.map((e) => (
                  <TableRow key={e.id} className="hover:bg-transparent">
                    <TableCell className="pl-0 font-medium">{e.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.assigned}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.inProgress}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.delivered}</TableCell>
                    <TableCell className={`pr-0 text-right tabular-nums ${e.late ? 'font-medium text-danger' : 'text-muted-foreground'}`}>
                      {e.late ?? 'Not tracked'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <CorrectionsVsRevisionsWidget />
    </div>
  );
}
