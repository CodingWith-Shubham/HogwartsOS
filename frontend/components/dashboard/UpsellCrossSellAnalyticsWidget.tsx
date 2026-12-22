'use client';

import { useEffect, useState } from 'react';
import { StatCard } from '@/components/shared/StatCard';
import { authFetch } from '@/lib/auth-fetch';
import { formatINR } from '@/lib/formatter';

interface MetricsSummary {
  totalUpsells: number;
  totalCrosssells: number;
  upsellConversionRate: number;
  crosssellConversionRate: number;
  revenueFromUpsells: number;
  revenueFromCrosssells: number;
}

/** Conversion and revenue for repeat sales. Stage counts live in the strip above the list. */
export function UpsellCrossSellAnalyticsWidget() {
  const [metrics, setMetrics] = useState<MetricsSummary | null>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/upsell-crosssell/metrics')
      .then((res) => res.json())
      .then((payload) => {
        if (active && payload.success && payload.data) setMetrics(payload.data);
      })
      .catch((err) => console.error('Failed to load repeat-sale metrics', err));
    return () => {
      active = false;
    };
  }, []);

  if (!metrics) return null;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard title="Upsell revenue" value={formatINR(metrics.revenueFromUpsells)} />
      <StatCard title="Upsells won" value={`${metrics.upsellConversionRate}%`} description={`Out of ${metrics.totalUpsells}`} />
      <StatCard title="Cross-sell revenue" value={formatINR(metrics.revenueFromCrosssells)} />
      <StatCard title="Cross-sells won" value={`${metrics.crosssellConversionRate}%`} description={`Out of ${metrics.totalCrosssells}`} />
    </div>
  );
}
