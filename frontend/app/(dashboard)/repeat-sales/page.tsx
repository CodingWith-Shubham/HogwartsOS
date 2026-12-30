'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatCard } from '@/components/shared/StatCard';
import { StageStrip } from '@/components/shared/Stages';
import { TableShimmer } from '@/components/shared/ShimmerLoader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UpsellCrossSellModal } from '@/components/clients/UpsellCrossSellModal';
import { UpsellCrossSellPipeline, type UpsellCrossSellEntry } from '@/components/clients/UpsellCrossSellPipeline';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { isClientRecord } from '@/lib/clients';
import { formatINR } from '@/lib/formatter';
import { saleFigures } from '@/lib/repeat-sales';
import type { Lead } from '@/lib/sheets/types';
import { countByStage, repeatSaleStage, SALE_TYPES, STAGES, type SaleType, type StageId } from '@/lib/stages';

type TypeFilter = SaleType | 'all';

const TYPES = Object.keys(SALE_TYPES) as SaleType[];

export default function RepeatSalesPage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<UpsellCrossSellEntry[] | null>(null);
  const [payments, setPayments] = useState<Record<string, any[]>>({});
  const [openExtras, setOpenExtras] = useState<any[]>([]);
  const [clients, setClients] = useState<Lead[]>([]);
  const [salesMembers, setSalesMembers] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [stage, setStage] = useState<StageId | null>(null);
  const [type, setType] = useState<TypeFilter>('all');
  const [query, setQuery] = useState('');
  const [saleOpen, setSaleOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [listRes, paymentsRes] = await Promise.all([
        authFetch('/api/upsell-crosssell', { cache: 'no-store' }),
        authFetch('/api/payments?upsell=1', { cache: 'no-store' }),
      ]);
      if (!listRes.ok) throw new Error('Could not load repeat sales');
      const list = await listRes.json();
      setEntries(list.data?.entries ?? []);
      setFailed(false);
      if (paymentsRes.ok) {
        const grouped: Record<string, any[]> = {};
        const paid = await paymentsRes.json();
        setOpenExtras(paid.openExtras ?? []);
        (paid.payments ?? []).forEach((payment: any) => {
          const key = String(payment.upsellCrossSellId ?? '').trim();
          if (key) (grouped[key] ??= []).push(payment);
        });
        setPayments(grouped);
      }
    } catch (error) {
      console.error('Error loading repeat sales:', error);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('stage');
    const requestedType = params.get('type');
    if (TYPES.some((t) => t === requestedType)) setType(requestedType as SaleType);
    // Clients links here with ?open=<sale id>. Open it once, then drop it from the address.
    if (params.get('open')) {
      setOpenId(params.get('open'));
      window.history.replaceState(null, '', window.location.pathname);
    }
    if (STAGES.some((s) => s.id === requested)) setStage(requested as StageId);
    void refresh();
    // Clients accept proposals and upload screenshots on their own, so keep the list current.
    const interval = setInterval(() => void refresh(), 30_000);
    Promise.all([fetch('/api/clients', { cache: 'no-store' }), fetch('/api/users', { cache: 'no-store' })])
      .then(async ([c, u]) => {
        if (c.ok) setClients(((await c.json()).leads ?? []).filter(isClientRecord));
        if (u.ok) setSalesMembers(((await u.json()).users ?? []).map((x: any) => x.name));
      })
      .catch((error) => console.error('Error loading clients:', error));
    return () => clearInterval(interval);
  }, [refresh]);

  const inTab = useMemo(() => (entries ?? []).filter((e) => type === 'all' || e.type === type), [entries, type]);
  // The figures cover the whole tab, so searching or picking a stage never changes them.
  const figures = useMemo(() => saleFigures(inTab, payments, openExtras), [inTab, payments, openExtras]);
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inTab.filter(
      (e) =>
        !q || `${e.clientName} ${e.services.join(' ')} ${e.assignedTo} ${e.episodeName ?? ''} ${e.linkedLabel ?? ''}`.toLowerCase().includes(q)
    );
  }, [inTab, query]);
  const visible = stage ? matching.filter((e) => repeatSaleStage(e) === stage) : matching;
  const canSell = ['manager', 'admin', 'super_admin', 'sales'].includes(user?.role ?? '');
  const addLabel = type === 'all' ? 'Add sale' : `Add ${SALE_TYPES[type].label.toLowerCase()}`;

  return (
    <div>
      <PageHeader
        title="Repeat sales"
        description="Everything sold to existing clients after their first project"
        actions={
          canSell && (
            <Button onClick={() => setSaleOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              {addLabel}
            </Button>
          )
        }
      />

      <Tabs
        value={type}
        onValueChange={(value) => {
          setType(value as TypeFilter);
          setStage(null);
        }}
      >
        <div className="tabs-scroll-container">
          <TabsList className="flex w-max min-w-full">
            {(['all', ...TYPES] as TypeFilter[]).map((t) => (
              <TabsTrigger key={t} value={t}>
                {t === 'all' ? 'All' : SALE_TYPES[t].plural}
                <span className="ml-1.5 tabular-nums text-muted-foreground">
                  {(entries ?? []).filter((e) => t === 'all' || e.type === t).length}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>
      {type !== 'all' && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {SALE_TYPES[type].description} For example: {SALE_TYPES[type].example}
        </p>
      )}

      {entries !== null && (
        <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard title="Sold" value={formatINR(figures.sold)} description={`${figures.accepted} accepted`} />
          <StatCard title="Collected" value={formatINR(figures.collected)} description="Verified payments" />
          <StatCard title="Still to collect" value={formatINR(figures.due)} description="On accepted sales" />
          <StatCard title="Not accepted yet" value={formatINR(figures.waitingValue)} description={`${figures.waiting} open`} />
        </div>
      )}

      <StageStrip counts={countByStage(matching, repeatSaleStage)} value={stage} onSelect={setStage} />

      <div className="my-4 flex justify-end">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search client, episode or service"
          aria-label="Search repeat sales"
          className="bg-card sm:max-w-xs"
        />
      </div>

      {entries === null ? (
        failed ? (
          <div className="rounded-lg border bg-card py-12 text-center">
            <p className="font-medium">Repeat sales couldn&apos;t load</p>
            <Button variant="outline" className="mt-3" onClick={() => void refresh()}>
              Try again
            </Button>
          </div>
        ) : (
          <TableShimmer />
        )
      ) : (
        <UpsellCrossSellPipeline
          entries={visible}
          allEntries={entries}
          openId={openId}
          onOpenChange={setOpenId}
          canAdvance={canSell}
          canDelete={canSell}
          paymentsByEntryId={payments}
          openExtras={openExtras}
          onRefresh={refresh}
          emptyMessage={
            entries.length === 0
              ? 'No repeat sales yet. Use Add sale to offer an existing client something more.'
              : inTab.length === 0 && type !== 'all'
              ? `No ${SALE_TYPES[type].plural.toLowerCase()} yet.`
              : 'Nothing matches these filters.'
          }
        />
      )}

      <UpsellCrossSellModal
        open={saleOpen}
        onOpenChange={setSaleOpen}
        initialType={type === 'all' ? 'newsale' : type}
        client={null}
        clients={clients}
        salesMembers={salesMembers}
        onSuccess={async (entry) => {
          await refresh();
          if (!entry) return;
          // Show the tab the new sale landed in.
          setType(entry.type);
          setStage(null);
          setOpenId(entry._id);
        }}
      />
    </div>
  );
}
