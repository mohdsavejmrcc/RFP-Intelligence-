import { BrandMark } from './BrandMark';

export function SessionLoader() {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center gap-6 bg-paper"
      role="status"
      aria-live="polite"
    >
      <BrandMark />
      <div className="h-1 w-40 overflow-hidden rounded-full bg-line-soft">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-signal" />
      </div>
      <span className="sr-only">Loading session…</span>
    </div>
  );
}
