import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/** Bordered panel with optional toolbar and footer; children is usually a DataTable. */
export function TableShell({
  title,
  hint,
  toolbar,
  footer,
  children,
  className,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'animate-rise overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-panel backdrop-blur-sm',
        className
      )}
    >
      {title || toolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft bg-gradient-to-b from-panel to-paper/40 px-5 py-4">
          {title ? (
            <div>
              <h2 className="font-display text-lg font-semibold tracking-tight text-text">
                {title}
              </h2>
              {hint ? <p className="mt-0.5 text-sm text-mute">{hint}</p> : null}
            </div>
          ) : (
            <span />
          )}
          {toolbar ? (
            <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
          ) : null}
        </div>
      ) : null}
      {children}
      {footer}
    </section>
  );
}

export function DataTable({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full min-w-[640px] text-left text-sm', className)}>
        {children}
      </table>
    </div>
  );
}

export function Th({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <th
      className={cn(
        'border-b border-line bg-paper/80 px-4 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-mute',
        className
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  className,
  colSpan,
}: {
  children?: ReactNode;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn('border-b border-line-soft px-4 py-4 align-middle text-text', className)}
    >
      {children}
    </td>
  );
}

export const rowClass =
  'transition-colors hover:bg-signal-soft/35 [&:last-child>td]:border-b-0';
