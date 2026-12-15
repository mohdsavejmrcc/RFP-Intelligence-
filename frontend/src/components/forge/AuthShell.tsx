import type { ReactNode } from 'react';
import { BrandMark } from './BrandMark';

const pipeline = [
  ['01', 'Upload RFP', 'PDF, Word, Excel or PowerPoint'],
  ['02', 'Extract requirements', 'Every clause decomposed automatically'],
  ['03', 'Match Product 9.0', 'Scored against the published context'],
  ['04', 'Intelligence report', 'Compliance, gaps and actions — exportable'],
] as const;

export function AuthShell({
  title,
  description,
  children,
  footer,
  compact,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Tighter card for SSO-only sign-in */
  compact?: boolean;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.15fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 80% 50% at 20% 0%, rgba(31,94,255,0.35), transparent 55%), radial-gradient(ellipse 60% 40% at 100% 100%, rgba(31,94,255,0.18), transparent 50%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)',
            backgroundSize: '56px 56px',
          }}
        />

        <BrandMark inverse className="relative" />

        <div className="relative max-w-lg">
          <p className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-signal">
            Pre-bid intelligence
          </p>
          <h1 className="font-display text-[2.75rem] font-semibold leading-[1.08] tracking-tight text-white">
            Know your compliance position before you bid.
          </h1>
          <ol className="mt-12 space-y-5">
            {pipeline.map(([n, t, d], i) => (
              <li
                key={n}
                className="animate-rise flex gap-4"
                style={{ animationDelay: `${0.08 + i * 0.06}s` }}
              >
                <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/5 font-mono text-[11px] font-semibold text-signal ring-1 ring-white/10">
                  {n}
                </span>
                <div>
                  <div className="text-sm font-medium text-white">{t}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-white/45">{d}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="relative font-mono text-[11px] uppercase tracking-[0.18em] text-white/35">
          Runs entirely on local infrastructure
        </div>
      </aside>

      <main className="relative flex items-center justify-center px-4 py-14">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              'radial-gradient(600px 320px at 80% 10%, rgba(31,94,255,0.08), transparent 60%)',
          }}
        />
        <div
          className={`relative w-full max-w-[24rem] animate-rise rounded-2xl border border-line bg-panel/95 shadow-lift backdrop-blur-sm ${
            compact ? 'p-6 sm:p-7' : 'p-7 sm:p-8'
          }`}
        >
          <BrandMark className={compact ? 'mb-6 lg:hidden' : 'mb-8 lg:hidden'} />
          <h2
            className={`font-display font-semibold tracking-tight ${
              compact ? 'text-[1.65rem]' : 'text-[1.85rem]'
            }`}
          >
            {title}
          </h2>
          {description ? (
            <p className="mt-2 text-sm leading-relaxed text-mute">{description}</p>
          ) : null}
          <div className={compact ? 'mt-6' : 'mt-8'}>{children}</div>
          {footer ? (
            <div className={`border-t border-line-soft text-sm text-mute ${compact ? 'mt-6 pt-5' : 'mt-6'}`}>
              {footer}
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
