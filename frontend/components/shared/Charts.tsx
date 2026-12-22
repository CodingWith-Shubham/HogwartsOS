'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatINR, formatNumber } from '@/lib/formatter';

/** Ranked amounts. Every value is printed, so length is the only encoding. */
export function BarList({
  items,
  format = (v) => String(v),
  emptyMessage = 'Nothing to show yet.',
  sort = true,
}: {
  items: { name: string; value: number; alert?: boolean }[];
  format?: (value: number) => string;
  emptyMessage?: string;
  sort?: boolean;
}) {
  const rows = (sort ? [...items].sort((a, b) => b.value - a.value) : items).filter((r) => !sort || r.value > 0);
  if (rows.length === 0) return <p className="text-muted-foreground">{emptyMessage}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);

  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 truncate">{r.name}</span>
            <span className={r.alert && r.value > 0 ? 'font-medium tabular-nums text-danger' : 'font-medium tabular-nums'}>
              {format(r.value)}
            </span>
          </div>
          <div className="mt-1.5 h-1.5">
            {r.value > 0 && (
              <div
                className="h-full rounded-r-[4px] bg-[hsl(var(--chart-1))]"
                style={{ width: `${Math.max((r.value / max) * 100, 1)}%` }}
              />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}

/** Columns over time or category, one shared axis. */
export function Columns({
  data,
  x,
  series,
  money = false,
  className = 'h-56',
}: {
  data: object[];
  x: string;
  series: ChartSeries[];
  money?: boolean;
  className?: string;
}) {
  const names = Object.fromEntries(series.map((s) => [s.key, s.label]));
  return (
    <div>
      {series.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-4 text-[13px] text-muted-foreground">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div className={className}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis
              dataKey={x}
              stroke="hsl(var(--muted-foreground))"
              fontSize={12}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => (String(v).length > 14 ? `${String(v).slice(0, 13)}…` : v)}
            />
            <YAxis
              width={52}
              stroke="hsl(var(--muted-foreground))"
              fontSize={12}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tickFormatter={(v) => formatNumber(v)}
            />
            <Tooltip
              cursor={{ fill: 'hsl(var(--accent))' }}
              contentStyle={{
                background: 'hsl(var(--popover))',
                border: '1px solid hsl(var(--border))',
                borderRadius: 8,
                fontSize: 13,
              }}
              labelStyle={{ color: 'hsl(var(--foreground))' }}
              itemStyle={{ color: 'hsl(var(--foreground))' }}
              formatter={(v: number, key: string) => [money ? formatINR(v) : v, names[key] ?? key]}
            />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={32} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
