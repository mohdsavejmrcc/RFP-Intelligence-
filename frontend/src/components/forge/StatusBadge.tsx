import { cn } from '../../lib/utils';

export type Tone = 'ok' | 'warn' | 'bad' | 'grey' | 'signal' | 'ink';

const toneClass: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok ring-ok/25',
  warn: 'bg-warn-soft text-warn ring-warn/25',
  bad: 'bg-bad-soft text-bad ring-bad/25',
  grey: 'bg-grey-soft text-grey ring-grey/25',
  signal: 'bg-signal-soft text-signal-ink ring-signal/25',
  ink: 'bg-ink text-white ring-ink',
};

const dotClass: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  bad: 'bg-bad',
  grey: 'bg-grey',
  signal: 'bg-signal',
  ink: 'bg-white',
};

const complianceLabel: Record<string, string> = {
  GREEN: 'Fully covered',
  ORANGE: 'Partially covered',
  RED: 'Not covered',
  GREY: 'Needs clarification',
};

const statusTone: Record<string, Tone> = {
  GREEN: 'ok',
  ORANGE: 'warn',
  RED: 'bad',
  GREY: 'grey',
  // RFP pipeline
  Uploaded: 'grey',
  Extracting: 'signal',
  ReviewPending: 'warn',
  Decomposing: 'signal',
  Matching: 'signal',
  Analysed: 'ok',
  Failed: 'bad',
  // Action items
  Open: 'signal',
  'In Progress': 'warn',
  'Under Review': 'warn',
  Completed: 'ok',
  Closed: 'grey',
  // Product context
  draft: 'warn',
  published: 'ok',
  archived: 'grey',
  AVAILABLE: 'ok',
  PARTIALLY_AVAILABLE: 'warn',
  NOT_AVAILABLE: 'bad',
  PLANNED: 'signal',
  NEEDS_CLARIFICATION: 'grey',
  // Documents / jobs
  Chunking: 'signal',
  Embedding: 'signal',
  Indexed: 'ok',
  Reprocessing: 'warn',
  pending: 'grey',
  queued: 'grey',
  running: 'signal',
  processing: 'signal',
  complete: 'ok',
  completed: 'ok',
  ready: 'ok',
  indexed: 'ok',
  failed: 'bad',
  stale: 'warn',
  // Priority
  critical: 'bad',
  high: 'warn',
  medium: 'signal',
  low: 'grey',
  // Users
  active: 'ok',
  inactive: 'grey',
  suspended: 'bad',
};

export function toneFor(status?: string | null): Tone {
  if (!status) return 'grey';
  return statusTone[status] ?? statusTone[status.toLowerCase()] ?? 'grey';
}

export function StatusBadge({
  status,
  label,
  tone,
  className,
}: {
  status?: string | null;
  label?: string;
  tone?: Tone;
  className?: string;
}) {
  const t = tone ?? toneFor(status);
  const text =
    label ??
    (status ? complianceLabel[status] ?? status.replace(/_/g, ' ') : '—');
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset',
        toneClass[t],
        className
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', dotClass[t])} />
      {text}
    </span>
  );
}
