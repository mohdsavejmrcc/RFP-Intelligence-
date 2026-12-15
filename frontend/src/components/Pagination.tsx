import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './ui/button';
import { cn } from '../lib/utils';

export const DEFAULT_PAGE_SIZE = 10;

type PaginationProps = {
  page: number;
  total: number;
  limit?: number;
  totalPages?: number;
  onPageChange: (page: number) => void;
  className?: string;
  /** Compact label for dense table footers */
  dense?: boolean;
};

export function Pagination({
  page,
  total,
  limit = DEFAULT_PAGE_SIZE,
  totalPages,
  onPageChange,
  className,
  dense,
}: PaginationProps) {
  const pages =
    totalPages ?? Math.max(1, Math.ceil(total / Math.max(limit, 1)));
  if (total <= 0) return null;

  const from = (page - 1) * limit + 1;
  const to = Math.min(page * limit, total);
  const canPrev = page > 1;
  const canNext = page < pages;

  const pageNumbers = buildPageWindow(page, pages);

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-t border-line-soft bg-paper/60 px-4',
        dense ? 'py-2.5' : 'py-3',
        className
      )}
    >
      <p className="font-mono text-xs text-mute">
        <span className="font-semibold text-text">{from}</span>–
        <span className="font-semibold text-text">{to}</span> of{' '}
        <span className="font-semibold text-text">{total}</span>
      </p>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2"
          disabled={!canPrev}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>

        {pageNumbers.map((item, idx) =>
          item === '…' ? (
            <span
              key={`ellipsis-${idx}`}
              className="px-1 text-xs text-mute"
            >
              …
            </span>
          ) : (
            <Button
              key={item}
              type="button"
              variant={item === page ? 'default' : 'outline'}
              size="sm"
              className={cn(
                'h-8 min-w-8 px-2 font-mono',
                item === page && 'pointer-events-none'
              )}
              onClick={() => onPageChange(item)}
            >
              {item}
            </Button>
          )
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2"
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function buildPageWindow(current: number, totalPages: number): Array<number | '…'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>();
  pages.add(1);
  pages.add(totalPages);
  for (let i = current - 1; i <= current + 1; i += 1) {
    if (i >= 1 && i <= totalPages) pages.add(i);
  }

  const sorted = [...pages].sort((a, b) => a - b);
  const result: Array<number | '…'> = [];
  let prev = 0;
  for (const n of sorted) {
    if (prev && n - prev > 1) result.push('…');
    result.push(n);
    prev = n;
  }
  return result;
}

/** Slice a local array for client-side pagination. */
export function paginateItems<T>(items: T[], page: number, limit = DEFAULT_PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / Math.max(limit, 1)));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    total: items.length,
    page: safePage,
    limit,
    totalPages,
  };
}
