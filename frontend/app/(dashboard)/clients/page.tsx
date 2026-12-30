'use client';

import { useEffect, useState, useCallback } from 'react';
import Image from 'next/image';
import { PageHeader } from '@/components/shared/PageHeader';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Loader2, MoreHorizontal, Plus, Download } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FilterChips } from '@/components/shared/FilterChips';
import { PaymentHistory } from '@/components/shared/PaymentHistory';
import { StageTrack } from '@/components/shared/Stages';
import { isClientRecord } from '@/lib/clients';
import { isAccepted } from '@/lib/repeat-sales';
import { StatCard } from '@/components/shared/StatCard';
import { serviceLabel } from '@/components/pipeline/stageDialogShared';
import { clientAccount } from '@/lib/payments';
import { leadStage, repeatSaleStage, SALE_TYPES, type SaleType, type StageId } from '@/lib/stages';
import { parseCost } from '@/components/pipeline/stageDialogShared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { LeadStatusBadge } from '@/components/shared/Badges';
import { formatINR } from '@/lib/formatter';
import { ClientsShimmer } from '@/components/shared/ShimmerLoader';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { toast } from 'sonner';
import { ClientProfileModal } from '@/components/client-profile/ClientProfileModal';
import { saleEpisode, type UpsellCrossSellEntry } from '@/components/clients/UpsellCrossSellPipeline';
import Link from 'next/link';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';

const SERVICE_LABELS: Record<string, string> = {
  podcast: 'Podcast',
  reel: 'Reel',
  brand_film: 'Brand Film',
  product_video: 'Product Video',
  event_coverage: 'Event Coverage',
  social_media: 'Social Media',
};

const CLIENT_STATUSES = [
  'Existing Client',
  'New Lead',
  'Proposal Sent',
  'Proposal Accepted',
  'Awaiting Payment',
  'Shoot Scheduled',
  'Editing',
  'Draft Sent',
  'Revision Requested',
  'Delivered',
  'Closed',
  'On Hold',
];

type ProjectKind = 'present' | SaleType;

/** Everything a client buys, in the order it is shown and added up. */
const PROJECT_KINDS: { kind: ProjectKind; label: string }[] = [
  { kind: 'present', label: 'Present project' },
  ...(Object.keys(SALE_TYPES) as SaleType[]).map((t) => ({ kind: t, label: SALE_TYPES[t].plural })),
];

export default function ClientsPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [leads, setLeads] = useState<any[]>([]);
  const [shoots, setShoots] = useState<any[]>([]);
  const [editing, setEditing] = useState<any[]>([]);
  const [usersList, setUsersList] = useState<any[]>([]);

  // Form states
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<any | null>(null);
  const [clientName, setClientName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [service, setService] = useState('podcast');
  const [clientEmail, setClientEmail] = useState('');
  const [cost, setCost] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [status, setStatus] = useState('Existing Client');
  const [submitting, setSubmitting] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [selectedProfileClient, setSelectedProfileClient] = useState<any>(null);

  // Delete confirmation dialog
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [clientToDelete, setClientToDelete] = useState<any | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Repeat sales, shown here only as part of the client's record
  const [ucxEntries, setUcxEntries] = useState<UpsellCrossSellEntry[]>([]);
  const [salesLoaded, setSalesLoaded] = useState(false);
  const [filter, setFilter] = useState<'all' | 'active' | 'finished'>('all');

  // Payment history dialog state
  const [paymentHistoryClient, setPaymentHistoryClient] = useState<any | null>(null);
  const [payments, setPayments] = useState<any[]>([]);
  const [openExtras, setOpenExtras] = useState<any[]>([]);

  const fetchUpsells = useCallback(async () => {
    try {
      const listRes = await authFetch('/api/upsell-crosssell', { cache: 'no-store' });
      const listPayload = await listRes.json().catch(() => ({}));
      if (listRes.ok) setUcxEntries(listPayload.data?.entries ?? []);
    } catch (error) {
      console.error('Error fetching upsell/cross-sell data:', error);
    } finally {
      setSalesLoaded(true);
    }
  }, []);

  const triggerFetch = useCallback(async () => {
    try {
      const [clientsRes, paymentsRes, shootsRes, editingRes, usersRes] = await Promise.all([
        fetch('/api/clients', { cache: 'no-store' }),
        fetch('/api/payments', { cache: 'no-store' }),
        fetch('/api/shoots', { cache: 'no-store' }),
        fetch('/api/editing', { cache: 'no-store' }),
        fetch('/api/users', { cache: 'no-store' }),
      ]);

      const [clientsJson, paymentsJson, shootsJson, editingJson, usersJson] = await Promise.all([
        clientsRes.json(),
        paymentsRes.json(),
        shootsRes.json(),
        editingRes.json(),
        usersRes.json(),
      ]);

      if (clientsRes.ok) setLeads(clientsJson.leads ?? []);
      if (paymentsRes.ok) {
        setPayments(paymentsJson.payments ?? []);
        setOpenExtras(paymentsJson.openExtras ?? []);
      }
      if (shootsRes.ok) setShoots(shootsJson.shoots ?? []);
      if (editingRes.ok) setEditing(editingJson.tasks ?? []);
      if (usersRes.ok) {
        const list = usersJson.users ?? [];
        setUsersList(list);
        if (list.length > 0 && !assignedTo) {
          setAssignedTo(list[0].name);
        }
      }
      setLoading(false);
    } catch (error) {
      console.error('Error fetching clients page data:', error);
      setLoadFailed(true);
    }
  }, [assignedTo]);

  useEffect(() => {
    let mounted = true;
    if (mounted) {
      triggerFetch();
    }
    return () => {
      mounted = false;
    };
  }, [triggerFetch]);

  useEffect(() => {
    fetchUpsells();
  }, [fetchUpsells]);

  // Poll the upsell/cross-sell pipeline so client-side events (proposal
  // accepted/revoked, screenshot uploads) appear without a manual refresh —
  // same 30s cadence as the sales dashboard.
  useEffect(() => {
    const interval = setInterval(() => {
      void fetchUpsells();
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchUpsells]);

  const handleAddClient = () => {
    setEditingClient(null);
    setClientName('');
    setContactNumber('');
    setWhatsapp('');
    setService('podcast');
    setClientEmail('');
    setCost('');
    if (usersList.length > 0) {
      setAssignedTo(usersList[0].name);
    } else {
      setAssignedTo('');
    }
    setStatus('Existing Client');
    setSheetOpen(true);
  };

  const handleEditClient = (c: any) => {
    const lead = leads.find((l) => l.leadId === c.id);
    if (!lead) return;

    setEditingClient(lead);
    setClientName(lead.name || '');
    setContactNumber(lead.phoneNumber || '');
    setWhatsapp(lead.whatsapp || '');

    const serviceKey = Object.keys(SERVICE_LABELS).find((key) => SERVICE_LABELS[key] === lead.servicePitched) || lead.servicePitched || 'podcast';
    setService(serviceKey);

    setClientEmail(lead.clientEmail || '');
    setCost(lead.cost || '');
    setAssignedTo(lead.assignedTo || '');
    setStatus(lead.status || (lead.isExistingClient ? 'Existing Client' : 'New Lead'));
    setSheetOpen(true);
  };

  const openProfile = (c: any) => {
    setSelectedProfileClient({
      name: c.name,
      email: c.email || undefined,
      phone: c.contact || undefined,
    });
    setProfileModalOpen(true);
  };

  const openClient = setPaymentHistoryClient;

  // Search links here with ?open=<leadId>. Handle it once, then drop it from the address.
  useEffect(() => {
    if (loading) return;
    const id = new URLSearchParams(window.location.search).get('open');
    const lead = id && leads.find((l) => l.leadId === id);
    if (!lead) return;
    window.history.replaceState(null, '', window.location.pathname);
    openClient(lead);
  });

  const handleDeleteClient = (c: any) => {
    const lead = leads.find((l) => l.leadId === c.id);
    if (!lead) return;
    setClientToDelete(lead);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!clientToDelete) return;
    setDeleting(true);
    try {
      const response = await fetch('/api/clients', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId: clientToDelete.leadId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? 'Failed to delete client');
      }
      toast.success('Client deleted', {
        description: `${clientToDelete.name} has been removed.`,
      });
      setDeleteDialogOpen(false);
      setClientToDelete(null);
      setPaymentHistoryClient(null);
      await triggerFetch();
    } catch (err) {
      toast.error('Error deleting client', {
        description: err instanceof Error ? err.message : 'Unknown error occurred',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const url = '/api/clients';
      const method = editingClient ? 'PUT' : 'POST';
      const payload: any = {
        name: clientName,
        phoneNumber: contactNumber,
        whatsapp,
        service,
        assignedTo,
        clientEmail,
        cost,
      };

      if (editingClient) {
        payload.leadId = editingClient.leadId;
        payload.status = status;
      } else {
        // Clients added directly from the Clients tab are EXISTING clients —
        // they must not appear in the Sales dashboard as new leads.
        payload.isExistingClient = true;
        payload.status = 'Existing Client';
      }

      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          toast.warning('This contact already exists', {
            description: data.error ?? 'A lead with this phone number or email already exists.',
          });
          return;
        }
        throw new Error(data.error ?? 'Failed to save client');
      }

      toast.success(editingClient ? 'Client updated' : 'Client added', {
        description: clientName,
      });

      setSheetOpen(false);
      await triggerFetch();
    } catch (err) {
      toast.error('Error saving client', {
        description: err instanceof Error ? err.message : 'Unknown error occurred',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    if (!loadFailed) return <ClientsShimmer />;
    return (
      <div className="py-20 text-center">
        <h1 className="text-lg font-semibold">Clients couldn&apos;t load</h1>
        <p className="mb-4 mt-1 text-muted-foreground">The server didn&apos;t respond. Check your connection, then try again.</p>
        <Button
          onClick={() => {
            setLoadFailed(false);
            void triggerFetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  const isEditable = ['manager', 'admin', 'super_admin', 'sales'].includes(user?.role ?? '');

  const paymentsByLead = new Map<string, any[]>();
  payments.forEach((p) => paymentsByLead.set(p.leadId, [...(paymentsByLead.get(p.leadId) ?? []), p]));

  const clientsData = leads.filter(isClientRecord).map((lead) => {
    const shootCount = shoots.filter((x) => x.leadId === lead.leadId).length;
    const editCount = editing.filter((x) => x.leadId === lead.leadId).length;
    // Clients added by hand have no first project to track.
    const stage: StageId | null =
      lead.isExistingClient && ['', 'New Lead', 'Existing Client'].includes(lead.status || '') ? null : leadStage(lead);
    return {
      id: lead.leadId,
      name: lead.name || 'Unnamed client',
      person: lead.whatsapp || '',
      contact: lead.phoneNumber || '',
      email: lead.clientEmail || '',
      service: lead.servicePitched || '',
      profileImage: lead.profileImage || '',
      projects: Math.max(shootCount, editCount),
      account: clientAccount(paymentsByLead.get(lead.leadId) ?? [], [
        // The original project comes first, then every repeat order, open or finished.
        {
          id: '',
          title: lead.servicePitched || 'Present project',
          detail: stage ? 'Present project' : 'Present project, before this CRM',
          href: lead.isExistingClient ? '' : `/sales?open=${encodeURIComponent(lead.leadId)}`,
          stage,
          cost: parseCost(lead.cost),
          status: lead.status as string | undefined,
          kind: 'present' as ProjectKind,
          declined: false,
          accepted: true,
        },
        ...ucxEntries
          .filter((e) => e.clientLeadId === lead.leadId)
          .map((e) => ({
            id: e._id,
            title: serviceLabel(e.services.join(', ')) || 'Service not chosen yet',
            detail: [SALE_TYPES[e.type].label, saleEpisode(e)].filter(Boolean).join(', '),
            href: `/repeat-sales?open=${e._id}`,
            stage: repeatSaleStage(e) as StageId | null,
            cost: e.cost,
            status: undefined,
            kind: e.type as ProjectKind,
            declined: Boolean(e.proposalRevoked) && !isAccepted(e),
            accepted: isAccepted(e),
          })),
      ], openExtras.filter((x) => x.leadId === lead.leadId)),
      sales: ucxEntries.filter((e) => e.clientLeadId === lead.leadId && e.status !== 'delivered'),
      stage,
    };
  });
  type ClientRow = (typeof clientsData)[number];
  const isActive = (c: ClientRow) => (c.stage !== null && c.stage !== 'delivered') || c.sales.length > 0;
  const activeCount = clientsData.filter(isActive).length;
  const visibleClients = clientsData.filter((c) => filter === 'all' || isActive(c) === (filter === 'active'));

  const clientMenu = (c: ClientRow) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`More for ${c.name}`}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={() => openProfile(c)}>Creative profile</DropdownMenuItem>
        {isEditable && (
          <>
            <DropdownMenuItem onSelect={() => handleEditClient(c)}>Edit details</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => handleDeleteClient(c)}>
              Delete client
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const columns: Column<ClientRow>[] = [
    {
      key: 'name',
      header: 'Client',
      sortable: true,
      sortValue: (c) => c.name.toLowerCase(),
      mobilePrimary: true,
      cell: (c) => (
        <div className="flex items-center gap-3">
          <Avatar className="h-8 w-8">
            {c.profileImage ? (
              <Image src={c.profileImage} alt="" fill sizes="32px" className="h-full w-full object-cover" />
            ) : (
              <AvatarFallback className="bg-secondary text-xs">
                {c.name.split(' ').filter((w: string) => /^\w/.test(w)).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}
              </AvatarFallback>
            )}
          </Avatar>
          <div className="min-w-0">
            <p className="font-medium">{c.name}</p>
            <p className="text-[13px] text-muted-foreground">{c.person || c.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Phone',
      cell: (c) => <span className="tabular-nums">{c.contact || 'Not set'}</span>,
      hideOnMobile: true,
    },
    {
      key: 'stage',
      header: 'Present project',
      cell: (c) =>
        c.stage ? <StageTrack stage={c.stage} /> : <span className="text-muted-foreground">Added directly</span>,
    },
    {
      key: 'sales',
      header: 'Open repeat sales',
      sortable: true,
      sortValue: (c) => c.sales.length,
      cell: (c) =>
        c.sales.length ? (
          <span>
            {(Object.keys(SALE_TYPES) as SaleType[])
              .map((type) => ({ type, count: c.sales.filter((e) => e.type === type).length }))
              .filter(({ count }) => count > 0)
              .map(({ type, count }) => `${count} ${SALE_TYPES[type][count === 1 ? 'label' : 'plural'].toLowerCase()}`)
              .join(', ')}
          </span>
        ) : (
          <span className="text-muted-foreground">{salesLoaded ? 'None' : 'Loading'}</span>
        ),
    },
    {
      key: 'total',
      header: 'Total',
      sortable: true,
      sortValue: (c) => c.account.total,
      className: 'md:text-right',
      cell: (c) => <span className="tabular-nums">{formatINR(c.account.total)}</span>,
    },
    {
      key: 'collected',
      header: 'Collected',
      sortable: true,
      sortValue: (c) => c.account.collected,
      className: 'md:text-right',
      cell: (c) => <span className="tabular-nums">{formatINR(c.account.collected)}</span>,
    },
    {
      key: 'outstanding',
      header: 'Remaining',
      sortable: true,
      sortValue: (c) => c.account.outstanding,
      className: 'md:text-right',
      cell: (c) => <span className="font-medium tabular-nums">{formatINR(c.account.outstanding)}</span>,
    },
    {
      key: 'actions',
      header: '',
      mobileFooter: true,
      cell: (c) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {clientMenu(c)}
        </div>
      ),
    },
  ];

  const openRow = paymentHistoryClient ? clientsData.find((c) => c.id === paymentHistoryClient.leadId) : undefined;

  return (
    <div>
      <PageHeader
        title="Clients"
        description="Everyone who has paid for work, or was added as an existing client"
        actions={
          <>
            {user?.role === 'super_admin' && (
              <Button
                variant="outline"
                onClick={() => {
                  import('@/lib/export').then(({ exportToExcel }) => exportToExcel(leads, 'clients_data'));
                }}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Export
              </Button>
            )}
            {isEditable && (
              <Button onClick={handleAddClient}>
                <Plus className="mr-1.5 h-4 w-4" />
                Add client
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          ['Total amount', 'total', 'Projects, new sales, upsells, cross-sells and add-ons'],
          ['Total collected', 'collected', 'Verified payments'],
          ['Total remaining', 'outstanding', 'Still to be paid'],
        ].map(([title, key, description]) => (
          <StatCard
            key={key}
            title={title}
            value={
              salesLoaded
                ? formatINR(visibleClients.reduce((sum, c) => sum + c.account[key as 'total' | 'collected' | 'outstanding'], 0))
                : '…'
            }
            description={description}
          />
        ))}
      </div>

      <DataTable
        data={visibleClients}
        columns={columns}
        searchKeys={['name', 'person', 'email', 'contact']}
        searchPlaceholder="Search name, email or phone"
        emptyMessage={clientsData.length === 0 ? 'No clients yet. A lead becomes a client after its first payment.' : 'No clients match.'}
        toolbar={
          <FilterChips
            label="Filter clients"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All', count: clientsData.length },
              { value: 'active', label: 'Work in progress', count: activeCount },
              { value: 'finished', label: 'Nothing open', count: clientsData.length - activeCount },
            ]}
          />
        }
        onRowClick={(c) => openClient(leads.find((l) => l.leadId === c.id))}
      />

      <Sheet
        open={Boolean(paymentHistoryClient)}
        onOpenChange={(open) => {
          if (!open) {
            setPaymentHistoryClient(null);
          }
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {paymentHistoryClient && openRow && (
            <>
              <SheetHeader>
                <SheetTitle>{openRow.name}</SheetTitle>
                <SheetDescription>{[openRow.person, openRow.service].filter(Boolean).join(', ') || 'Client'}</SheetDescription>
              </SheetHeader>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => openProfile(openRow)}>
                  Creative profile
                </Button>
                {isEditable && clientMenu(openRow)}
              </div>
              <dl className="mt-6 grid grid-cols-3 gap-3 rounded-lg bg-muted px-4 py-3">
                {[
                  ['Total', openRow.account.total],
                  ['Collected', openRow.account.collected],
                  ['Remaining', openRow.account.outstanding],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{formatINR(value as number)}</dd>
                  </div>
                ))}
              </dl>
              <table className="mt-4 w-full text-right tabular-nums">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 text-left font-normal">Type</th>
                    <th scope="col" className="py-2 font-normal">Total</th>
                    <th scope="col" className="py-2 font-normal">Collected</th>
                    <th scope="col" className="py-2 font-normal">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {PROJECT_KINDS.map(({ kind, label }) => {
                    const rows = openRow.account.rows.filter((r) => r.kind === kind);
                    const add = (value: (r: (typeof rows)[number]) => number) => formatINR(rows.reduce((sum, r) => sum + value(r), 0));
                    return (
                      <tr key={kind} className={rows.length === 0 ? 'text-muted-foreground' : ''}>
                        <th scope="row" className="py-2 text-left font-medium">
                          {label}
                          {kind !== 'present' && <span className="ml-1.5 font-normal text-muted-foreground">{rows.length}</span>}
                        </th>
                        <td className="py-2">{add((r) => r.total)}</td>
                        <td className="py-2">{add((r) => r.collected + r.extras)}</td>
                        <td className="py-2">{add((r) => r.remaining)}</td>
                      </tr>
                    );
                  })}
                  {openRow.account.orphaned > 0 && (
                    <tr>
                      <th scope="row" className="py-2 text-left font-medium">Other orders</th>
                      <td className="py-2">{formatINR(openRow.account.orphaned)}</td>
                      <td className="py-2">{formatINR(openRow.account.orphaned)}</td>
                      <td className="py-2">{formatINR(0)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {openRow.account.rows.some((r) => !r.accepted && !r.declined && r.cost > 0) && (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  Includes{' '}
                  {formatINR(openRow.account.rows.reduce((sum, r) => sum + (!r.accepted && !r.declined ? r.cost : 0), 0))} the client
                  has not accepted yet.
                </p>
              )}
              {openRow.account.rows.some((r) => r.extras + r.extrasDue > 0) && (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  Total includes extras charged on top of the price, such as shoot add-ons and extra revisions.
                </p>
              )}

              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Projects and orders</h3>
              <ul className="divide-y border-y">
                {openRow.account.rows.map((row) => (
                  <li key={row.id || 'original'} className="py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        {row.href ? (
                          <Link href={row.href} className="font-medium underline underline-offset-4">
                            {row.title}
                          </Link>
                        ) : (
                          <p className="font-medium">{row.title}</p>
                        )}
                        <p className="text-[13px] text-muted-foreground">{row.detail}</p>
                      </div>
                      {row.stage && <StageTrack stage={row.stage} />}
                    </div>
                    <p className="mt-2 text-[13px] tabular-nums text-muted-foreground">
                      {row.cost > 0 ? formatINR(row.cost) : 'Not priced'}, {formatINR(row.collected)} collected
                      {row.extras > 0 && `, ${formatINR(row.extras)} extras paid`}
                      {row.extrasDue > 0 && `, ${formatINR(row.extrasDue)} extras not paid`},{' '}
                      <span className={row.remaining > 0 ? 'font-medium text-foreground' : ''}>
                        {row.declined
                          ? 'declined, not counted'
                          : row.total > 0 && row.remaining === 0
                          ? 'fully paid'
                          : `${formatINR(row.remaining)} remaining`}
                        {!row.accepted && !row.declined && ', not accepted yet'}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
              {openRow.account.orphaned > 0 && (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  Other orders: {formatINR(openRow.account.orphaned)} received for an order that was deleted or that another rep
                  looks after.
                </p>
              )}
              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Contact</h3>
              <dl className="grid grid-cols-[7rem_1fr] gap-y-2">
                <dt className="text-muted-foreground">Phone</dt>
                <dd>{openRow.contact || 'Not set'}</dd>
                <dt className="text-muted-foreground">Email</dt>
                <dd className="break-all">{openRow.email || 'Not set'}</dd>
                <dt className="text-muted-foreground">Sales rep</dt>
                <dd>{paymentHistoryClient.assignedTo || 'Not set'}</dd>
              </dl>
              <h3 className="mb-3 mt-8 text-[15px] font-semibold">Payments</h3>
              <PaymentHistory
                payments={paymentsByLead.get(openRow.id) ?? []}
                saleTypeById={new Map(ucxEntries.map((e) => [String(e._id), e.type]))}
              />
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete client?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-medium text-foreground">{clientToDelete?.name}</span> and everything linked to it will be
              removed permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {deleting ? 'Deleting' : 'Delete client'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editingClient ? 'Edit client' : 'Add client'}</SheetTitle>
            <SheetDescription>
              {editingClient ? 'Changes apply everywhere this client appears.' : 'For clients who worked with you before this CRM. New enquiries go in Leads.'}
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-6">
            <div className="space-y-2">
              <Label htmlFor="clientName">Company or show name</Label>
              <Input
                id="clientName"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contactNumber">Phone</Label>
              <Input
                id="contactNumber"
                placeholder="+91 ..."
                value={contactNumber}
                onChange={(e) => setContactNumber(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="whatsapp">Contact person</Label>
              <Input
                id="whatsapp"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="service">Service</Label>
              <Select value={service} onValueChange={setService}>
                <SelectTrigger id="service">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="podcast">Podcast</SelectItem>
                  <SelectItem value="reel">Reel</SelectItem>
                  <SelectItem value="brand_film">Brand Film</SelectItem>
                  <SelectItem value="product_video">Product Video</SelectItem>
                  <SelectItem value="event_coverage">Event Coverage</SelectItem>
                  <SelectItem value="social_media">Social Media</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="clientEmail">Email</Label>
              <Input
                id="clientEmail"
                type="email"
                placeholder="client@example.com"
                value={clientEmail}
                onChange={(e) => setClientEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cost">Project price in ₹</Label>
              <Input
                id="cost"
                type="number"
                min="0"
                step="0.01"
                placeholder="0"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="assignTo">Sales rep</Label>
              <Select value={assignedTo} onValueChange={setAssignedTo}>
                <SelectTrigger id="assignTo">
                  <SelectValue placeholder="Choose a person" />
                </SelectTrigger>
                <SelectContent>
                  {usersList.map((u) => (
                    <SelectItem key={u.id} value={u.name}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {editingClient && (
              <div className="space-y-2">
                <Label htmlFor="status">Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger id="status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CLIENT_STATUSES.map((st) => (
                      <SelectItem key={st} value={st}>
                        {st}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <Button type="submit" disabled={submitting} className="w-full mt-4">
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving
                </>
              ) : (
                editingClient ? 'Save changes' : 'Add client'
              )}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      <ClientProfileModal
        open={profileModalOpen}
        onOpenChange={setProfileModalOpen}
        clientInfo={selectedProfileClient}
        onSuccess={() => triggerFetch()}
      />

    </div>
  );
}
