import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Tone } from './StatusBadge';

const accent: Record<Tone, string> = {
  ok: 'before:bg-ok',
  warn: 'before:bg-warn',
  bad: 'before:bg-bad',
  grey: 'before:bg-grey',
  signal: 'before:bg-signal',
  ink: 'before:bg-ink',
};

const iconTone: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
  grey: 'bg-grey-soft text-grey',
  signal: 'bg-signal-soft text-signal-ink',
  ink: 'bg-ink/5 text-ink',
};

export function KpiStat({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'signal',
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'animate-rise group relative overflow-hidden rounded-2xl border border-line bg-panel/90 p-5 shadow-panel backdrop-blur-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-lift before:absolute before:inset-y-0 before:left-0 before:w-1',
        accent[tone],
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
          {label}
        </div>
        {Icon ? (
          <span
            className={cn(
              'grid h-8 w-8 place-items-center rounded-lg transition group-hover:scale-105',
              iconTone[tone]
            )}
          >
            <Icon className="h-4 w-4" />
          </span>
        ) : null}
      </div>
      <div className="mt-3 font-mono text-[1.85rem] font-semibold tabular-nums tracking-tight text-text">
        {value}
      </div>
      {hint ? <div className="mt-1.5 text-xs leading-relaxed text-mute">{hint}</div> : null}
    </div>
  );
}

export function KpiGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4', className)}>
      {children}
    </div>
  );
}

/** Horizontal GREEN/ORANGE/RED/GREY distribution bar. */
export function ComplianceBar({
  green,
  orange,
  red,
  grey = 0,
  className,
}: {
  green: number;
  orange: number;
  red: number;
  grey?: number;
  className?: string;
}) {
  const total = green + orange + red + grey;
  if (!total) {
    return <div className={cn('h-2.5 rounded-full bg-grey-soft', className)} />;
  }
  const seg = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className={cn('flex h-2.5 overflow-hidden rounded-full bg-grey-soft', className)}>
      <span className="bg-ok transition-all" style={{ width: seg(green) }} />
      <span className="bg-warn transition-all" style={{ width: seg(orange) }} />
      <span className="bg-bad transition-all" style={{ width: seg(red) }} />
      <span className="bg-grey/50 transition-all" style={{ width: seg(grey) }} />
    </div>
  );
}
