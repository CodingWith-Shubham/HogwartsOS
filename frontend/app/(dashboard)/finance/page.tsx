'use client';

import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { PaymentBadge } from '@/components/shared/Badges';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Download, Plus, Edit, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useFinance, FinanceFilters } from '@/lib/hooks/use-finance';
import { useExpenses, ExpenseFilters, Expense } from '@/lib/hooks/use-expenses';
import { formatINR, formatDate } from '@/lib/formatter';
import { toast } from 'sonner';
import { BarList } from '@/components/shared/Charts';
import { ExpenseDialog } from '@/components/finance/ExpenseDialog';

function exportToCSV(data: any[], filename: string) {
  if (!data || data.length === 0) {
    toast.error('No data to export');
    return;
  }
  const headers = ['Invoice ID', 'Client Name', 'Amount', 'Type', 'Status', 'Due Date', 'Service Type', 'Salesperson', 'Is Upsell'];
  const rows = data.map(i => [
    `"${i.id}"`,
    `"${i.clientName || 'Unknown'}"`,
    i.amount,
    i.type,
    i.status,
    i.dueDate ? formatDate(i.dueDate) : '',
    i.serviceType,
    i.assignedTo,
    i.isUpsell ? 'Yes' : 'No'
  ]);
  const csvContent = "data:text/csv;charset=utf-8," 
    + [headers.join(','), ...rows.map(e => e.join(','))].join("\n");
  
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export default function FinancePage() {
  const [activeTab, setActiveTab] = useState('revenue');
  
  // Finance State
  const [financeFilters, setFinanceFilters] = useState<FinanceFilters>({
    salesperson: 'all',
    serviceType: 'all',
    paymentStatus: 'all',
    startDate: '',
    endDate: ''
  });
  const { data: financeData, loading: financeLoading, error: financeError, refresh: refreshFinance } = useFinance(financeFilters);

  // Expenses State
  const [expenseFilters, setExpenseFilters] = useState<ExpenseFilters>({
    category: 'all',
    startDate: '',
    endDate: ''
  });
  const { data: expenseData, loading: expenseLoading, error: expenseError, refresh: refreshExpenses, createExpense, updateExpense, deleteExpense } = useExpenses(expenseFilters);
  
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);

  // Reps come from the data. Keep every name seen, since filtering narrows the response.
  const [reps, setReps] = useState<string[]>([]);
  useEffect(() => {
    const seen = (financeData?.invoices ?? []).map((i) => i.assignedTo).filter((n) => n && n !== 'Unknown');
    setReps((prev) => Array.from(new Set([...prev, ...seen])).sort());
  }, [financeData]);

  const handleFinanceFilterChange = (key: keyof FinanceFilters, value: string) => {
    setFinanceFilters(prev => ({ ...prev, [key]: value }));
  };

  const handleExpenseFilterChange = (key: keyof ExpenseFilters, value: string) => {
    setExpenseFilters(prev => ({ ...prev, [key]: value }));
  };

  const handleSaveExpense = async (data: Partial<Expense>) => {
    if (selectedExpense) {
      await updateExpense(selectedExpense._id, data);
      toast.success('Expense updated');
    } else {
      await createExpense(data);
      toast.success('Expense added');
    }
  };

  const handleDeleteExpense = async (id: string) => {
    if (confirm('Delete this expense? This cannot be undone.')) {
      await deleteExpense(id);
      toast.success('Expense deleted');
    }
  };

  const revenueColumns: Column<any>[] = [
    {
      key: 'id',
      header: 'Invoice',
      sortable: true,
      sortValue: (i) => i.id,
      cell: (i) => <span className="tabular-nums text-xs text-muted-foreground">{i.id}</span>,
    },
    {
      key: 'client',
      header: 'Client',
      sortable: true,
      sortValue: (i) => i.clientName,
      cell: (i) => (
        <div>
          <div className="font-medium">{i.clientName}</div>
          {i.isUpsell && <span className="text-[13px] text-muted-foreground">Repeat sale</span>}
        </div>
      ),
    },
    {
      key: 'service',
      header: 'Service',
      cell: (i) => (
        <div className="flex flex-col">
          <span className="text-sm font-medium">{i.serviceType}</span>
          <span className="text-[13px] text-muted-foreground">
            {i.assignedTo}
          </span>
        </div>
      ),
      hideOnMobile: true,
    },
    {
      key: 'amount',
      header: 'Amount',
      sortable: true,
      sortValue: (i) => i.amount,
      cell: (i) => <span className="tabular-nums font-medium">{formatINR(i.amount)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (i) => <PaymentBadge status={i.status} />,
    },
    {
      key: 'action',
      header: '',
      cell: (i) =>
        i.status === 'paid' ? null : (
          <Button variant="outline" size="sm" asChild>
            <Link href={i.isUpsell ? '/repeat-sales' : `/sales?open=${encodeURIComponent(i.projectId)}`}>
              {i.isUpsell ? 'Open repeat sales' : 'Open lead'}
            </Link>
          </Button>
        ),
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
      key: 'description',
      header: 'Description',
      cell: (i) => <span className="text-sm text-muted-foreground line-clamp-1">{i.description || '-'}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      sortable: true,
      sortValue: (i) => i.amount,
      cell: (i) => <span className="tabular-nums font-medium">{formatINR(i.amount)}</span>,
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
            onClick={(e) => { e.stopPropagation(); setSelectedExpense(i); setExpenseDialogOpen(true); }}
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

  const failed = activeTab === 'revenue' ? financeError : expenseError;
  const agingLabels = ['Up to 15 days', '16 to 30 days', 'Over 30 days'];

  return (
    <div>
      <PageHeader
        title="Finance"
        description="Money in, money owed and money spent"
        actions={
          activeTab === 'revenue' ? (
            <Button
              variant="outline"
              onClick={() => exportToCSV(financeData?.invoices || [], 'finance_export.csv')}
              disabled={financeLoading}
            >
              <Download className="mr-2 h-4 w-4" /> Export
            </Button>
          ) : (
            <Button onClick={() => { setSelectedExpense(null); setExpenseDialogOpen(true); }}>
              <Plus className="mr-2 h-4 w-4" /> Add expense
            </Button>
          )
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex w-full">
          <TabsTrigger value="revenue">Invoices</TabsTrigger>
          <TabsTrigger value="expenses">Expenses</TabsTrigger>
        </TabsList>

        {failed && (
          <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
            <p>Finance data could not load: {failed}</p>
            <Button variant="outline" onClick={() => { refreshFinance(); refreshExpenses(); }}>
              Try again
            </Button>
          </Card>
        )}

        <TabsContent value="revenue" className="mt-5 space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="h-9 w-40"
              value={financeFilters.startDate || ''}
              onChange={(e) => handleFinanceFilterChange('startDate', e.target.value)}
            />
            <span className="text-muted-foreground">to</span>
            <Input
              type="date"
              aria-label="To"
              className="h-9 w-40"
              value={financeFilters.endDate || ''}
              onChange={(e) => handleFinanceFilterChange('endDate', e.target.value)}
            />
            <Select value={financeFilters.salesperson} onValueChange={(val) => handleFinanceFilterChange('salesperson', val)}>
              <SelectTrigger className="h-9 w-40" aria-label="Sales rep"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All reps</SelectItem>
                {reps.map((r) => (
                  <SelectItem key={r} value={r}>{r}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={financeFilters.paymentStatus} onValueChange={(val) => handleFinanceFilterChange('paymentStatus', val)}>
              <SelectTrigger className="h-9 w-40" aria-label="Payment status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="pending">Pending or part paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {financeLoading ? (
            <div className="space-y-6">
              <Card className="h-24 animate-pulse" />
              <Card className="h-64 animate-pulse" />
            </div>
          ) : financeData ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard title="Collected" value={formatINR(financeData.metrics.totalCollected)} />
                <StatCard title="Pending" value={formatINR(financeData.metrics.pendingAmount)} />
                <StatCard title="Overdue" value={formatINR(financeData.metrics.overdueAmount)} />
                <StatCard title="Invoices" value={financeData.metrics.totalInvoicesCount} />
              </div>

              <DataTable
                data={financeData.invoices}
                columns={revenueColumns}
                searchKeys={['clientName', 'id', 'serviceType', 'assignedTo', 'clientPhone']}
                searchPlaceholder="Search client, invoice or service"
                emptyMessage="No invoices match these filters"
              />

              <div className="grid gap-6 lg:grid-cols-3">
                <Card>
                  <CardHeader><CardTitle>Unpaid, by age</CardTitle></CardHeader>
                  <CardContent>
                    <BarList
                      sort={false}
                      format={formatINR}
                      items={financeData.breakdowns.aging.map((t, i) => ({
                        name: agingLabels[i] ?? t.name,
                        value: t.value,
                        alert: i === 2,
                      }))}
                    />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Collected, by service</CardTitle></CardHeader>
                  <CardContent>
                    <BarList format={formatINR} items={financeData.breakdowns.revenueByService} />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Collected, by type of sale</CardTitle></CardHeader>
                  <CardContent>
                    <BarList
                      format={formatINR}
                      items={financeData.breakdowns.upsellVsNewSale.map((r) => ({
                        ...r,
                        name: /upsell/i.test(r.name) ? 'Repeat sales' : 'New business',
                      }))}
                    />
                  </CardContent>
                </Card>
              </div>
            </>
          ) : null}
        </TabsContent>

        <TabsContent value="expenses" className="mt-5 space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="h-9 w-40"
              value={expenseFilters.startDate || ''}
              onChange={(e) => handleExpenseFilterChange('startDate', e.target.value)}
            />
            <span className="text-muted-foreground">to</span>
            <Input
              type="date"
              aria-label="To"
              className="h-9 w-40"
              value={expenseFilters.endDate || ''}
              onChange={(e) => handleExpenseFilterChange('endDate', e.target.value)}
            />
            <Select value={expenseFilters.category} onValueChange={(val) => handleExpenseFilterChange('category', val)}>
              <SelectTrigger className="h-9 w-44" aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {['Travel', 'Equipment', 'Software', 'Office', 'Marketing', 'Contractors', 'Other'].map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {expenseLoading ? (
            <Card className="h-64 animate-pulse" />
          ) : expenseData ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard title="Spent" value={formatINR(expenseData.metrics.totalExpense || 0)} />
                <StatCard title="Expenses" value={expenseData.expenses.length} />
              </div>
              <DataTable
                data={expenseData.expenses}
                columns={expenseColumns}
                searchKeys={['category', 'description', 'recordedBy']}
                searchPlaceholder="Search expenses"
                emptyMessage="No expenses recorded for these filters"
              />
            </>
          ) : null}
        </TabsContent>
      </Tabs>

      <ExpenseDialog 
        open={expenseDialogOpen}
        onOpenChange={setExpenseDialogOpen}
        expense={selectedExpense}
        onSave={handleSaveExpense}
      />
    </div>
  );
}
