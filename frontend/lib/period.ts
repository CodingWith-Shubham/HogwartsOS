export type Period = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'cumulative';

export const PERIODS: { value: Period; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'cumulative', label: 'Cumulative' },
];

export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The current day, week (from Monday), month or year, up to today. Cumulative has no limits. */
export function periodRange(period: Period, now = new Date()): { startDate: string; endDate: string } {
  if (period === 'cumulative') return { startDate: '', endDate: '' };
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'weekly') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (period === 'monthly') start.setDate(1);
  if (period === 'yearly') start.setMonth(0, 1);
  return { startDate: isoDay(start), endDate: isoDay(now) };
}

export const rangeQuery = (range: { startDate: string; endDate: string }) =>
  new URLSearchParams(Object.entries(range).filter(([, value]) => value)).toString();
