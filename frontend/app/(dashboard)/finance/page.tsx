'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Edit, Plus, Printer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { BarList } from '@/components/shared/Charts';
import { PaymentBadge } from '@/components/shared/Badges';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { FilterChips } from '@/components/shared/FilterChips';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { ExpenseDialog } from '@/components/finance/ExpenseDialog';
import { InvoiceDialog } from '@/components/finance/InvoiceDialog';
import { serviceLabel } from '@/components/pipeline/stageDialogShared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { authFetch } from '@/lib/auth-fetch';
import { formatDate, formatINR } from '@/lib/formatter';
import { EXPENSE_CATEGORIES, useExpenses, type Expense } from '@/lib/hooks/use-expenses';
import { printInvoice } from '@/lib/print-invoice';
import { PERIODS, periodRange, rangeQuery, type Period } from '@/lib/period';
import { cn } from '@/lib/utils';

interface SaleInfo {
  id: string;
  leadId: string;
  saleId: string;
  clientName: string;
  service: string;
  episodeLabel: string;
  assignedTo: string;
  isRepeat: boolean;
  amount: number;
}

interface FinanceInvoice extends SaleInfo {
  source: 'invoice' | 'payment_link';
  number: string;
  covers: 'sale' | 'extras';
  clientEmail: string;
  clientPhone: string;
  description: string;
  paid: number;
  due: number;
  issueDate: string;
  dueDate: string;
  status: 'paid' | 'partial' | 'unpaid' | 'overdue' | 'cancelled';
}

interface Receipt extends SaleInfo {
  date: string;
  label: string;
  mode: string;
  reference: string;
  verifiedBy: string;
  serviceGroup: string;
}

interface ProfitRow {
  billed: number;
  received: number;
  expenses: number;
  profitOnBilled: number;
  profitOnReceived: number;
}

interface Overview {
  invoices: FinanceInvoice[];
  receipts: Receipt[];
  profitAndLoss: {
    totals: ProfitRow;
    months: (ProfitRow & { month: string })[];
    expensesByCategory: { name: string; value: number }[];
  };
}

type View = 'invoices' | 'received' | 'expenses' | 'profit';

const sum = <T,>(rows: T[], amount: (row: T) => number) => rows.reduce((total, row) => total + amount(row), 0);
const groupBy = <T,>(rows: T[], name: (row: T) => string, amount: (row: T) => number) => {
  const totals = new Map<string, number>();
  rows.forEach((row) => totals.set(name(row), (totals.get(name(row)) ?? 0) + amount(row)));
  return Array.from(totals, ([key, value]) => ({ name: key, value }));
};
const saleHref = (row: SaleInfo) =>
  row.saleId ? `/repeat-sales?open=${encodeURIComponent(row.saleId)}` : `/sales?open=${encodeURIComponent(row.leadId)}`;
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

function exportToCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  if (rows.length === 0) {
    toast.error('Nothing to export');
    return;
  }
  // A leading = + - or @ would run as a formula in a spreadsheet.
  const cell = (value: string | number) =>
    typeof value === 'number' ? String(value) : `"${value.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const csv = [headers, ...rows].map((row) => row.map(cell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function FinancePage() {
  const [view, setView] = useState<View>('invoices');
  const [period, setPeriod] = useState<Period | 'custom'>('monthly');
  const [range, setRange] = useState(() => periodRange('monthly'));
  const [status, setStatus] = useState('all');
  const [rep, setRep] = useState('all');
  const [category, setCategory] = useState('all');

  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);

  const expenseFilters = useMemo(() => ({ ...range, category }), [range, category]);
  const {
    data: expenseData,
    error: expenseError,
    refresh: refreshExpenses,
    createExpense,
    updateExpense,
    deleteExpense,
  } = useExpenses(expenseFilters);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`/api/finance/overview?${rangeQuery(range)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'The server did not respond');
      setOverview(data);
      setFailed('');
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'The server did not respond');
    }
  }, [range]);

  useEffect(() => {
    setOverview(null);
    void load();
  }, [load]);

  const choosePeriod = (next: Period) => {
    setPeriod(next);
    setRange(periodRange(next));
  };
  const chooseDate = (key: 'startDate' | 'endDate', value: string) => {
    setPeriod('custom');
    setRange((prev) => ({ ...prev, [key]: value }));
  };

  const saveExpense = async (data: Partial<Expense>) => {
    if (selectedExpense) await updateExpense(selectedExpense._id, data);
    else await createExpense(data);
    toast.success(selectedExpense ? 'Expense updated' : 'Expense added');
    void load();
  };

  const handleDeleteExpense = async (id: string) => {
    if (!confirm('Delete this expense? This cannot be undone.')) return;
    try {
      await deleteExpense(id);
      toast.success('Expense deleted');
      void load();
    } catch (error) {
      toast.error('The expense was not deleted', { description: error instanceof Error ? error.message : undefined });
    }
  };

  const cancelInvoice = async (invoice: FinanceInvoice) => {
    if (!confirm(`Cancel ${invoice.number}? It will no longer count as billed.`)) return;
    const res = await authFetch(`/api/finance/invoices/${invoice.id}/cancel`, { method: 'POST', body: '{}' });
    if (!res.ok) {
      toast.error('The invoice was not cancelled');
      return;
    }
    toast.success(`${invoice.number} cancelled`);
    void load();
  };

  const reps = Array.from(
    new Set([...(overview?.invoices ?? []), ...(overview?.receipts ?? [])].map((r) => r.assignedTo).filter(Boolean))
  ).sort();
  const byRep = <T extends SaleInfo>(rows: T[]) => (rep === 'all' ? rows : rows.filter((r) => r.assignedTo === rep));
  const invoices = byRep(overview?.invoices ?? []).filter((i) => status === 'all' || i.status === status);
  const live = invoices.filter((i) => i.status !== 'cancelled');
  const receipts = byRep(overview?.receipts ?? []);
  const pnl = overview?.profitAndLoss;

  const clientCell = (row: SaleInfo) => (
    <div>
      <Link href={saleHref(row)} className="font-medium underline underline-offset-4">{row.clientName}</Link>
      <p className="text-[13px] text-muted-foreground">
        {[row.isRepeat ? 'Repeat sale' : '', serviceLabel(row.service), row.episodeLabel].filter(Boolean).join(', ')}
      </p>
    </div>
  );

  const invoiceColumns: Column<FinanceInvoice>[] = [
    {
      key: 'number',
      header: 'Invoice',
      sortable: true,
      sortValue: (i) => i.issueDate,
      cell: (i) => (
        <div>
          <p className="font-medium tabular-nums">{i.source === 'invoice' ? i.number : 'Payment link'}</p>
          <p className="text-[13px] text-muted-foreground">{formatDate(i.issueDate)}</p>
        </div>
      ),
    },
    { key: 'client', header: 'Client', sortable: true, sortValue: (i) => i.clientName, cell: clientCell, mobilePrimary: true },
    {
      key: 'amount',
      header: 'Billed',
      sortable: true,
      sortValue: (i) => i.amount,
      cell: (i) => (
        <div className="tabular-nums">
          <p className="font-medium">{formatINR(i.amount)}</p>
          {i.due > 0 && i.paid > 0 && <p className="text-[13px] text-muted-foreground">{formatINR(i.due)} still due</p>}
        </div>
      ),
    },
    { key: 'due', header: 'Due', sortable: true, sortValue: (i) => i.dueDate, cell: (i) => formatDate(i.dueDate), hideOnMobile: true },
    {
      key: 'status',
      header: 'Status',
      cell: (i) => (i.status === 'cancelled' ? <Badge variant="outline">Cancelled</Badge> : <PaymentBadge status={i.status} />),
    },
    {
      key: 'action',
      header: '',
      cell: (i) =>
        i.source === 'invoice' && i.status !== 'cancelled' ? (
          <div className="flex justify-end gap-1">
            <Button variant="ghost" size="icon" aria-label={`Print ${i.number}`} onClick={() => printInvoice(i)}>
              <Printer className="h-4 w-4" />
            </Button>
            {i.paid === 0 && (
              <Button variant="ghost" size="sm" onClick={() => void cancelInvoice(i)}>Cancel</Button>
            )}
          </div>
        ) : null,
    },
  ];

  const receiptColumns: Column<Receipt>[] = [
    { key: 'date', header: 'Confirmed', sortable: true, sortValue: (r) => r.date, cell: (r) => formatDate(r.date) },
    { key: 'client', header: 'Client', sortable: true, sortValue: (r) => r.clientName, cell: clientCell, mobilePrimary: true },
    { key: 'for', header: 'For', cell: (r) => r.label || 'Payment', hideOnMobile: true },
    {
      key: 'how',
      header: 'Paid by',
      cell: (r) => (
        <div>
          <p>{r.mode}</p>
          {r.reference && r.reference !== 'Not provided' && <p className="text-[13px] text-muted-foreground">Ref {r.reference}</p>}
        </div>
      ),
    },
    { key: 'verifiedBy', header: 'Confirmed by', cell: (r) => r.verifiedBy || 'Not recorded', hideOnMobile: true },
    {
      key: 'amount',
      header: 'Amount',
      sortable: true,
      sortValue: (r) => r.amount,
      cell: (r) => <span className="font-medium tabular-nums">{formatINR(r.amount)}</span>,
    },
  ];

  const expenseColumns: Column<Expense>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (i) => i.date,
      cell: (i) => <span className="text-sm">{formatDate(i.date)}</span>,
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      sortValue: (i) => i.category,
      cell: (i) => <span className="font-medium">{i.category}</span>,
    },
    {
      key: 'recurrence',
      header: 'How often',
      cell: (i) =>
        i.recurrence && i.recurrence !== 'one-time'
          ? `${i.recurrence[0].toUpperCase()}${i.recurrence.slice(1)}${i.endDate ? `, until ${formatDate(i.endDate)}` : ''}`
          : 'One-time',
    },
    {
      key: 'description',
      header: 'Description',
      cell: (i) => <span className="text-sm text-muted-foreground line-clamp-1">{i.description || '-'}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      sortable: true,
      sortValue: (i) => i.amount,
      cell: (i) => (
        <div className="tabular-nums">
          <p className="font-medium">{formatINR(i.amount)}</p>
          {i.recurrence && i.recurrence !== 'one-time' && (
            <p className="text-[13px] text-muted-foreground">{formatINR(i.periodTotal ?? 0)} in this period</p>
          )}
        </div>
      ),
    },
    {
      key: 'recordedBy',
      header: 'Recorded by',
      cell: (i) => <span className="text-xs text-muted-foreground">{i.recordedBy}</span>,
    },
    {
      key: 'actions',
      header: '',
      cell: (i) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Edit expense"
            onClick={(e) => { e.stopPropagation(); setSelectedExpense(i); setExpenseOpen(true); }}
          >
            <Edit className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Delete expense"
            className="text-danger hover:text-danger hover:bg-danger/10"
            onClick={(e) => { e.stopPropagation(); handleDeleteExpense(i._id); }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  const exportView = () => {
    if (view === 'invoices')
      exportToCSV(
        'invoices.csv',
        ['Invoice', 'Client', 'Service', 'Date', 'Due', 'Billed', 'Paid', 'Still due', 'Status', 'Sales rep'],
        invoices.map((i) => [i.number, i.clientName, serviceLabel(i.service), i.issueDate, i.dueDate, i.amount, i.paid, i.due, i.status, i.assignedTo])
      );
    if (view === 'received')
      exportToCSV(
        'money-received.csv',
        ['Confirmed', 'Client', 'Service', 'For', 'Paid by', 'Reference', 'Confirmed by', 'Amount'],
        receipts.map((r) => [r.date, r.clientName, serviceLabel(r.service), r.label, r.mode, r.reference, r.verifiedBy, r.amount])
      );
    if (view === 'expenses')
      exportToCSV(
        'expenses.csv',
        ['Date', 'Category', 'How often', 'Description', 'Amount', 'In this period', 'Recorded by'],
        (expenseData?.expenses ?? []).map((e) => [
          e.date.slice(0, 10), e.category, e.recurrence ?? 'one-time', e.description ?? '', e.amount, e.periodTotal ?? 0, e.recordedBy,
        ])
      );
    if (view === 'profit')
      exportToCSV(
        'profit-and-loss.csv',
        ['Month', 'Billed', 'Received', 'Expenses', 'Profit on billed', 'Profit on received'],
        (pnl?.months ?? []).map((m) => [m.month, m.billed, m.received, m.expenses, m.profitOnBilled, m.profitOnReceived])
      );
  };

  const error = failed || (view === 'expenses' ? expenseError : '');

  return (
    <div>
      <PageHeader
        title="Finance"
        description="What was billed, what came in and what was spent"
        actions={
          <>
            <Button variant="outline" onClick={exportView}>
              <Download className="mr-2 h-4 w-4" /> Export
            </Button>
            {view === 'expenses' ? (
              <Button onClick={() => { setSelectedExpense(null); setExpenseOpen(true); }}>
                <Plus className="mr-2 h-4 w-4" /> Add expense
              </Button>
            ) : (
              <Button onClick={() => setInvoiceOpen(true)}>
                <Plus className="mr-2 h-4 w-4" /> Create invoice
              </Button>
            )}
          </>
        }
      />

      <Tabs value={view} onValueChange={(v) => setView(v as View)}>
        <div className="tabs-scroll-container">
          <TabsList className="flex w-max min-w-full">
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="received">Money received</TabsTrigger>
            <TabsTrigger value="expenses">Expenses</TabsTrigger>
            <TabsTrigger value="profit">Profit and loss</TabsTrigger>
          </TabsList>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <FilterChips label="Period" options={PERIODS} value={period as Period} onChange={choosePeriod} />
          <Input type="date" aria-label="From" className="h-9 w-40" value={range.startDate} onChange={(e) => chooseDate('startDate', e.target.value)} />
          <span className="text-muted-foreground">to</span>
          <Input type="date" aria-label="To" className="h-9 w-40" value={range.endDate} onChange={(e) => chooseDate('endDate', e.target.value)} />
          {(view === 'invoices' || view === 'received') && (
            <Select value={rep} onValueChange={setRep}>
              <SelectTrigger className="h-9 w-40" aria-label="Sales rep"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All reps</SelectItem>
                {reps.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {view === 'invoices' && (
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-40" aria-label="Invoice status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="partial">Part paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          )}
          {view === 'expenses' && (
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-9 w-44" aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {EXPENSE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>

        {error && (
          <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
            <p>Finance could not load: {error}</p>
            <Button variant="outline" onClick={() => { void load(); void refreshExpenses(); }}>Try again</Button>
          </Card>
        )}

        {!overview && !failed && <Card className="mt-5 h-64 animate-pulse" />}

        {overview && (
          <>
            <TabsContent value="invoices" className="mt-5 space-y-6">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard title="Billed" value={formatINR(sum(live, (i) => i.amount))} />
                <StatCard title="Paid" value={formatINR(sum(live, (i) => i.paid))} description="Verified payments only" />
                <StatCard title="Still due" value={formatINR(sum(live, (i) => i.due))} />
                <StatCard title="Overdue" value={formatINR(sum(live.filter((i) => i.status === 'overdue'), (i) => i.due))} />
              </div>
              <DataTable
                data={invoices}
                columns={invoiceColumns}
                searchKeys={['clientName', 'number', 'service', 'assignedTo', 'clientPhone']}
                searchPlaceholder="Search client, invoice or service"
                emptyMessage="No invoices in this period"
              />
              <p className="text-[13px] text-muted-foreground">
                A payment link counts as billed unless it collects for an invoice created here.
              </p>
            </TabsContent>

            <TabsContent value="received" className="mt-5 space-y-6">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard title="Received" value={formatINR(sum(receipts, (r) => r.amount))} description="Confirmed payments" />
                <StatCard title="Payments" value={receipts.length} />
              </div>
              <DataTable
                data={receipts}
                columns={receiptColumns}
                searchKeys={['clientName', 'service', 'reference', 'verifiedBy']}
                searchPlaceholder="Search client, service or reference"
                emptyMessage="No confirmed payments in this period"
              />
              {receipts.length > 0 && (
                <div className="grid gap-6 lg:grid-cols-2">
                  <Card>
                    <CardHeader><CardTitle>Received, by service</CardTitle></CardHeader>
                    <CardContent><BarList format={formatINR} items={groupBy(receipts, (r) => r.serviceGroup, (r) => r.amount)} /></CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle>Received, by type of sale</CardTitle></CardHeader>
                    <CardContent>
                      <BarList format={formatINR} items={groupBy(receipts, (r) => (r.isRepeat ? 'Repeat sales' : 'New business'), (r) => r.amount)} />
                    </CardContent>
                  </Card>
                </div>
              )}
            </TabsContent>

            <TabsContent value="expenses" className="mt-5 space-y-6">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard title="Spent" value={formatINR(expenseData?.metrics.totalExpense ?? 0)} />
                <StatCard title="Expenses" value={expenseData?.expenses.length ?? 0} />
              </div>
              <DataTable
                data={expenseData?.expenses ?? []}
                columns={expenseColumns}
                searchKeys={['category', 'description', 'recordedBy']}
                searchPlaceholder="Search expenses"
                emptyMessage="No expenses in this period"
              />
            </TabsContent>

            <TabsContent value="profit" className="mt-5 space-y-6">
              {pnl && (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                    <StatCard title="Billed" value={formatINR(pnl.totals.billed)} />
                    <StatCard title="Received" value={formatINR(pnl.totals.received)} />
                    <StatCard title="Expenses" value={formatINR(pnl.totals.expenses)} />
                    <StatCard title="Profit on billed" value={formatINR(pnl.totals.profitOnBilled)} description="Billed minus expenses" />
                    <StatCard title="Profit on received" value={formatINR(pnl.totals.profitOnReceived)} description="Received minus expenses" />
                  </div>
                  <div className="overflow-x-auto rounded-lg border bg-card">
                    <table className="w-full min-w-[640px] text-right tabular-nums">
                      <thead>
                        <tr className="border-b text-[13px] text-muted-foreground">
                          <th scope="col" className="px-4 py-2.5 text-left font-medium">Month</th>
                          {['Billed', 'Received', 'Expenses', 'Profit on billed', 'Profit on received'].map((h) => (
                            <th key={h} scope="col" className="px-4 py-2.5 font-medium">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pnl.months.length === 0 && (
                          <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Nothing recorded in this period</td></tr>
                        )}
                        {pnl.months.map((m) => (
                          <tr key={m.month} className="border-b last:border-0">
                            <th scope="row" className="px-4 py-2.5 text-left font-medium">{monthName(m.month)}</th>
                            {[m.billed, m.received, m.expenses].map((value, i) => (
                              <td key={i} className="px-4 py-2.5">{formatINR(value)}</td>
                            ))}
                            {[m.profitOnBilled, m.profitOnReceived].map((value, i) => (
                              <td key={i} className={cn('px-4 py-2.5 font-medium', value < 0 && 'text-danger')}>{formatINR(value)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {pnl.expensesByCategory.length > 0 && (
                    <Card>
                      <CardHeader><CardTitle>Expenses, by category</CardTitle></CardHeader>
                      <CardContent><BarList format={formatINR} items={pnl.expensesByCategory} /></CardContent>
                    </Card>
                  )}
                </>
              )}
            </TabsContent>
          </>
        )}
      </Tabs>

      <InvoiceDialog open={invoiceOpen} onOpenChange={setInvoiceOpen} onCreated={() => void load()} />
      <ExpenseDialog open={expenseOpen} onOpenChange={setExpenseOpen} expense={selectedExpense} onSave={saveExpense} />
    </div>
  );
}
