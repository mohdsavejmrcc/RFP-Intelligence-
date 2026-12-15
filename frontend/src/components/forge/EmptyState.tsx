import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Inbox } from 'lucide-react';
import { cn } from '../../lib/utils';

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'animate-fade flex flex-col items-center justify-center gap-4 px-6 py-14 text-center',
        className
      )}
    >
      <div className="grid h-12 w-12 place-items-center rounded-2xl border border-line bg-gradient-to-b from-panel to-paper text-mute shadow-sm">
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <div className="font-display text-lg font-semibold tracking-tight text-text">
          {title}
        </div>
        {description ? (
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-mute">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 p-4" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="skeleton h-11 rounded-xl"
          style={{ opacity: 1 - i * 0.08 }}
        />
      ))}
    </div>
  );
}
