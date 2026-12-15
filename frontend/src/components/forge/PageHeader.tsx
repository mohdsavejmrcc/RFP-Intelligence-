import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        'animate-rise flex flex-col gap-5 border-b border-line/80 pb-7 md:flex-row md:items-end md:justify-between',
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow ? (
          <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-signal/15 bg-signal-soft/70 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-signal-ink">
            <span className="h-1.5 w-1.5 rounded-full bg-signal" />
            {eyebrow}
          </div>
        ) : null}
        <h1 className="font-display text-[2rem] font-semibold leading-[1.15] tracking-tight text-text md:text-[2.35rem]">
          {title}
        </h1>
        {description ? (
          <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-mute">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}

export function SectionTitle({
  title,
  hint,
  actions,
}: {
  title: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-display text-[1.35rem] font-semibold tracking-tight text-text">
          {title}
        </h2>
        {hint ? <p className="mt-1 text-sm text-mute">{hint}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
