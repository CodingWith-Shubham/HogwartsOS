'use client';

import { cn } from '@/lib/utils';
import { STAGES, stageIndex, type StageId } from '@/lib/stages';

interface StageStripProps {
  counts: Record<StageId, number>;
  /** Selected stage, or null for all. */
  value?: StageId | null;
  onSelect: (stage: StageId | null) => void;
  className?: string;
}

/** The pipeline as one continuous strip. Each frame is a filter. */
export function StageStrip({ counts, value = null, onSelect, className }: StageStripProps) {
  return (
    <div className={cn('overflow-x-auto rounded-lg border bg-card', className)}>
      <div className="grid min-w-[600px] grid-cols-6 divide-x" role="group" aria-label="Filter by stage">
        {STAGES.map((stage) => {
          const active = value === stage.id;
          const count = counts[stage.id];
          return (
            <button
              key={stage.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(active ? null : stage.id)}
              className={cn(
                'px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">{stage.label}</span>
                <span
                  className={cn(
                    'text-xl font-semibold leading-none tabular-nums',
                    !active && count === 0 && 'text-muted-foreground'
                  )}
                >
                  {count}
                </span>
              </span>
              <span className={cn('mt-1 block text-xs', active ? 'opacity-75' : 'text-muted-foreground')}>
                {stage.hint}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Where one record sits in the pipeline. */
export function StageTrack({
  stage,
  labels = false,
  className,
}: {
  stage: StageId;
  labels?: boolean;
  className?: string;
}) {
  const current = stageIndex(stage);
  return (
    <div className={cn(labels ? 'w-full' : 'w-28', className)}>
      <div className="flex gap-0.5" role="img" aria-label={`Stage ${current + 1} of 6: ${STAGES[current].label}`}>
        {STAGES.map((s, i) => (
          <span
            key={s.id}
            className={cn('h-1.5 flex-1 rounded-[1px]', i <= current ? 'bg-foreground' : 'bg-input')}
          />
        ))}
      </div>
      {labels ? (
        <div className="mt-1.5 flex gap-0.5" aria-hidden>
          {STAGES.map((s, i) => (
            <span
              key={s.id}
              className={cn(
                'flex-1 truncate text-xs',
                i === current ? 'font-semibold text-foreground' : 'text-muted-foreground'
              )}
            >
              {s.label}
            </span>
          ))}
        </div>
      ) : (
        <span className="mt-1 block text-xs text-muted-foreground">{STAGES[current].label}</span>
      )}
    </div>
  );
}
