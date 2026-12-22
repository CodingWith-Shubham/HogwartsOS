'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis, Tooltip, Legend } from 'recharts';
import { formatINR } from '@/lib/formatter';
import { authFetch } from '@/lib/auth-fetch';
import { Loader2 } from 'lucide-react';

interface MonthlyBreakdown {
  month: string;
  leads: number;
  upsells: number;
}

interface UpsellMetrics {
  totalLeads: number;
  totalUpsells: number;
  upsellPercentage: number;
  upsellConversionRate: number;
  revenueFromLeads: number;
  revenueFromUpsells: number;
  upsellRevenuePercentage: number;
  monthlyBreakdown: MonthlyBreakdown[];
}

export function UpsellMetricsWidget() {
  const [metrics, setMetrics] = useState<UpsellMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchMetrics() {
      try {
        const response = await authFetch('/api/upsell');
        if (response.ok) {
          const data = await response.json();
          setMetrics(data.data);
        }
      } catch (error) {
        console.error('Failed to fetch upsell metrics:', error);
      } finally {
        setLoading(false);
      }
    }
    fetchMetrics();
  }, []);

  if (loading) {
    return (
      <Card className="w-full h-[400px] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </Card>
    );
  }

  if (!metrics) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New leads and upsells by month</CardTitle>
        <p className="text-muted-foreground">
          Upsells brought in {formatINR(metrics.revenueFromUpsells)}, {metrics.upsellRevenuePercentage}% of all revenue.
        </p>
      </CardHeader>
      <CardContent>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={metrics.monthlyBreakdown} barGap={2}>
              <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="month" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
              <YAxis width={32} allowDecimals={false} stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderRadius: 8, border: '1px solid hsl(var(--border))', fontSize: 13 }}
                labelStyle={{ color: 'hsl(var(--foreground))' }}
                itemStyle={{ color: 'hsl(var(--foreground))' }}
                cursor={{ fill: 'hsl(var(--accent))' }}
              />
              <Legend formatter={(value) => <span className="text-[13px] text-foreground">{value}</span>} />
              <Bar dataKey="leads" name="New leads" fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="upsells" name="Upsells" fill="hsl(var(--chart-2))" radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
