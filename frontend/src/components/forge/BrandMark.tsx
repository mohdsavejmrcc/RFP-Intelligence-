import { cn } from '../../lib/utils';

export function BrandMark({
  inverse,
  subtitle,
  className,
}: {
  inverse?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div
        className={cn(
          'relative grid h-9 w-9 place-items-center overflow-hidden rounded-xl font-mono text-[13px] font-semibold tracking-tight shadow-sm',
          inverse
            ? 'bg-gradient-to-br from-signal to-signal-ink text-white'
            : 'bg-gradient-to-br from-ink to-ink-2 text-white'
        )}
        aria-hidden
      >
        <span className="relative z-10">9.0</span>
        <span
          className="pointer-events-none absolute -right-2 -top-2 h-8 w-8 rounded-full bg-white/15"
          aria-hidden
        />
      </div>
      <div className="leading-tight">
        <div
          className={cn(
            'font-display text-[17px] font-semibold tracking-tight',
            inverse ? 'text-white' : 'text-text'
          )}
        >
          RFP Intelligence
        </div>
        <div
          className={cn(
            'font-mono text-[10px] uppercase tracking-[0.18em]',
            inverse ? 'text-white/45' : 'text-mute'
          )}
        >
          {subtitle ?? 'Product 9.0'}
        </div>
      </div>
    </div>
  );
}

export function initials(name?: string) {
  if (!name) return '?';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

export const roleLabels: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  manager: 'Manager',
  client: 'Client',
  analyst: 'Client',
  viewer: 'Viewer',
};
