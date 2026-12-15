import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { getGaps, type RequirementItem } from '../services/rfp.service';
import { DEFAULT_PAGE_SIZE, Pagination, paginateItems } from '../components/Pagination';
import {
  EmptyState,
  KpiGrid,
  KpiStat,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
  type Tone,
} from '../components/forge';

function GapList({ title, items }: { title: string; items: RequirementItem[] }) {
  const [page, setPage] = useState(1);
  const paged = useMemo(() => paginateItems(items, page, DEFAULT_PAGE_SIZE), [items, page]);

  return (
    <TableShell
      title={title}
      hint={`${items.length} item${items.length === 1 ? '' : 's'}`}
      footer={
        items.length > 0 ? (
          <Pagination
            page={paged.page}
            total={paged.total}
            limit={paged.limit}
            totalPages={paged.totalPages}
            onPageChange={setPage}
            dense
          />
        ) : null
      }
    >
      {items.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Nothing here" description="No gaps in this category." />
      ) : (
        <ul className="divide-y divide-line-soft">
          {paged.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={item.complianceStatus} />
                  <span className="text-xs text-mute">{item.category}</span>
                  <span className="font-mono text-xs font-semibold">
                    {item.compliancePercentage}%
                  </span>
                </div>
                <div className="mt-1.5 font-medium">{item.title}</div>
                <div className="mt-1 line-clamp-2 text-sm text-mute">
                  {item.missingElements?.[0] || item.aiAnalysis.slice(0, 160)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </TableShell>
  );
}

export function GapAnalysisPage() {
  const gapsQuery = useQuery({
    queryKey: ['gaps'],
    queryFn: () => getGaps(),
  });

  const data = gapsQuery.data;

  const lists: Array<{ title: string; items: RequirementItem[]; tone: Tone }> = [
    { title: 'Not compliant', items: data?.red || [], tone: 'bad' },
    { title: 'Partially compliant', items: data?.orange || [], tone: 'warn' },
    { title: 'Missing certifications', items: data?.missingCertifications || [], tone: 'signal' },
    { title: 'Missing documentation', items: data?.missingDocumentation || [], tone: 'grey' },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Assessment"
        title="Gap analysis"
        description="Red and orange requirements across RFPs, collected for remediation planning."
      />
      {gapsQuery.isLoading ? (
        <LoadingRows />
      ) : (
        <>
          <KpiGrid>
            {lists.map((l) => (
              <KpiStat key={l.title} label={l.title} value={l.items.length} tone={l.tone} />
            ))}
          </KpiGrid>
          <div className="grid gap-6 xl:grid-cols-2">
            {lists.map((l) => (
              <GapList key={l.title} title={l.title} items={l.items} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
