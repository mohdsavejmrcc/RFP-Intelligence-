import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FileBarChart2, Upload } from 'lucide-react';
import { listRfps } from '../../services/rfp.service';
import { DEFAULT_PAGE_SIZE, Pagination } from '../../components/Pagination';
import { Button } from '../../components/ui/button';
import {
  ComplianceBar,
  DataTable,
  EmptyState,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
  Td,
  Th,
  rowClass,
} from '../../components/forge';
import { useAuth } from '../../contexts/AuthContext';
import { cleanRfpTitle } from '../../lib/cleanText';

export function AssessmentsPage() {
  const { hasPermission } = useAuth();
  const [page, setPage] = useState(1);

  const rfpsQuery = useQuery({
    queryKey: ['rfps', 'assessments', page],
    queryFn: () => listRfps({ page, limit: DEFAULT_PAGE_SIZE }),
  });

  const items = rfpsQuery.data?.data || [];
  const meta = rfpsQuery.data?.meta;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Assessments"
        title="Assessment history"
        description="Every RFP intelligence report, bound to the Product 9.0 context version it was scored against."
        actions={
          hasPermission('rfps:create') ? (
            <Button asChild>
              <Link to="/app/upload">
                <Upload className="h-4 w-4" />
                New assessment
              </Link>
            </Button>
          ) : null
        }
      />

      <TableShell
        footer={
          meta ? (
            <Pagination
              page={meta.page || page}
              total={meta.total}
              limit={meta.limit || DEFAULT_PAGE_SIZE}
              totalPages={meta.totalPages}
              onPageChange={setPage}
            />
          ) : null
        }
      >
        {rfpsQuery.isLoading ? (
          <LoadingRows />
        ) : items.length === 0 ? (
          <EmptyState
            icon={FileBarChart2}
            title="No assessments yet"
            description="Reports appear here once an uploaded RFP finishes analysis."
          />
        ) : (
          <DataTable>
            <thead>
              <tr>
                <Th>RFP</Th>
                <Th>Status</Th>
                <Th className="w-48">Distribution</Th>
                <Th className="text-right">Compliance</Th>
                <Th className="text-right">Coverage</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {items.map((rfp) => (
                <tr key={rfp.id} className={rowClass}>
                  <Td>
                    <div className="max-w-md space-y-1">
                      <div className="line-clamp-2 font-medium leading-snug">
                        {cleanRfpTitle(rfp.title)}
                      </div>
                      <div className="font-mono text-xs text-mute">
                        {rfp.requirementCount} requirements
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <StatusBadge status={rfp.status} />
                  </Td>
                  <Td>
                    <ComplianceBar
                      green={rfp.fullyCompliant || 0}
                      orange={rfp.partiallyCompliant || 0}
                      red={rfp.notCompliant || 0}
                      grey={rfp.needsClarification || 0}
                    />
                  </Td>
                  <Td className="text-right font-mono font-semibold tabular-nums">
                    {rfp.overallCompliance == null ? '—' : `${rfp.overallCompliance}%`}
                  </Td>
                  <Td className="text-right font-mono tabular-nums text-mute">
                    {rfp.assessmentCoverage == null ? '—' : `${rfp.assessmentCoverage}%`}
                  </Td>
                  <Td className="text-right">
                    <Link
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium text-signal transition-colors hover:bg-signal-soft hover:text-signal-ink"
                      to={
                        rfp.status === 'Analysed'
                          ? `/app/reports/${rfp.id}`
                          : `/app/upload?rfp=${rfp.id}`
                      }
                    >
                      {rfp.status === 'Analysed'
                        ? 'Open report'
                        : rfp.status === 'ReviewPending'
                          ? 'Review pointers'
                          : 'Track'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </TableShell>
    </div>
  );
}
