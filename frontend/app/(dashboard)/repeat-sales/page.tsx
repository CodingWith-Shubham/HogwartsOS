'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { FilterChips } from '@/components/shared/FilterChips';
import { StageStrip } from '@/components/shared/Stages';
import { TableShimmer } from '@/components/shared/ShimmerLoader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UpsellCrossSellModal } from '@/components/clients/UpsellCrossSellModal';
import { UpsellCrossSellPipeline, type UpsellCrossSellEntry } from '@/components/clients/UpsellCrossSellPipeline';
import { UpsellCrossSellAnalyticsWidget } from '@/components/dashboard/UpsellCrossSellAnalyticsWidget';
import { UpsellMetricsWidget } from '@/components/dashboard/UpsellMetricsWidget';
import { useAuth } from '@/lib/auth-context';
import { authFetch } from '@/lib/auth-fetch';
import { isClientRecord } from '@/lib/clients';
import type { Lead } from '@/lib/sheets/types';
import { countByStage, repeatSaleStage, SALE_TYPES, STAGES, type SaleType, type StageId } from '@/lib/stages';

type TypeFilter = SaleType | 'all';

export default function RepeatSalesPage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<UpsellCrossSellEntry[] | null>(null);
  const [payments, setPayments] = useState<Record<string, any[]>>({});
  const [clients, setClients] = useState<Lead[]>([]);
  const [salesMembers, setSalesMembers] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [stage, setStage] = useState<StageId | null>(null);
  const [type, setType] = useState<TypeFilter>('all');
  const [query, setQuery] = useState('');
  const [saleOpen, setSaleOpen] = useState(false);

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
        ((await paymentsRes.json()).payments ?? []).forEach((payment: any) => {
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
    const requested = new URLSearchParams(window.location.search).get('stage');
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

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter(
      (e) =>
        (type === 'all' || e.type === type) &&
        (!q || `${e.clientName} ${e.services.join(' ')} ${e.assignedTo}`.toLowerCase().includes(q))
    );
  }, [entries, type, query]);
  const visible = stage ? matching.filter((e) => repeatSaleStage(e) === stage) : matching;
  const canSell = ['manager', 'admin', 'super_admin', 'sales'].includes(user?.role ?? '');
  const canSeeMetrics = ['manager', 'admin', 'super_admin'].includes(user?.role ?? '');

  return (
    <div>
      <PageHeader
        title="Repeat sales"
        description="Upsells, cross-sells and new projects sold to existing clients"
        actions={
          canSell && (
            <Button onClick={() => setSaleOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              New sale
            </Button>
          )
        }
      />

      <StageStrip counts={countByStage(matching, repeatSaleStage)} value={stage} onSelect={setStage} />

      <div className="my-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterChips<TypeFilter>
          label="Filter by type"
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: 'All types' },
            ...(Object.keys(SALE_TYPES) as SaleType[]).map((t) => ({
              value: t,
              label: SALE_TYPES[t].plural,
              count: (entries ?? []).filter((e) => e.type === t).length,
            })),
          ]}
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search client, service or rep"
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
          canAdvance={canSell}
          canDelete={canSell}
          paymentsByEntryId={payments}
          onRefresh={refresh}
          emptyMessage={
            entries.length === 0
              ? 'No repeat sales yet. Use New sale to offer an existing client something more.'
              : 'Nothing matches these filters.'
          }
        />
      )}

      {canSeeMetrics && (
        <section className="mt-10">
          <h2 className="mb-3 text-[15px] font-semibold">How repeat sales are doing</h2>
          <div className="space-y-4">
            <UpsellCrossSellAnalyticsWidget />
            <UpsellMetricsWidget />
          </div>
        </section>
      )}

      <UpsellCrossSellModal
        open={saleOpen}
        onOpenChange={setSaleOpen}
        client={null}
        clients={clients}
        salesMembers={salesMembers}
        onSuccess={refresh}
      />
    </div>
  );
}
