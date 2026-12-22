import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string | number;
  description?: string;
  /** Accepted for existing callers; figures read better without an icon box. */
  icon?: LucideIcon;
  className?: string;
  onClick?: () => void;
}

export function StatCard({ title, value, description, className, onClick }: StatCardProps) {
  const body = (
    <>
      <span className="block text-[13px] text-muted-foreground">{title}</span>
      <span className="mt-1 block text-2xl font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]">{value}</span>
      {description && <span className="mt-1 block text-xs text-muted-foreground">{description}</span>}
    </>
  );
  const box = 'block w-full rounded-lg border bg-card px-4 py-3.5 text-left';

  if (!onClick) return <div className={cn(box, className)}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        box,
        'transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
    >
      {body}
    </button>
  );
}
