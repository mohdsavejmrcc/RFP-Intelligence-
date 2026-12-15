import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, FileSearch, Gauge, Layers, Upload } from 'lucide-react';
import { Button } from '../../components/ui/button';
import {
  ComplianceBar,
  EmptyState,
  KpiGrid,
  KpiStat,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
} from '../../components/forge';
import {
  DEFAULT_PAGE_SIZE,
  Pagination,
  paginateItems,
} from '../../components/Pagination';
import { listRfps } from '../../services/rfp.service';
import { useAuth } from '../../contexts/AuthContext';
import { cleanRfpTitle } from '../../lib/cleanText';

export function UserDashboardPage() {
  const { user, hasPermission } = useAuth();
  const canUpload = hasPermission('rfps:create');
  const [page, setPage] = useState(1);
  const rfpsQuery = useQuery({
    queryKey: ['rfps', 'dashboard', page],
    queryFn: () => listRfps({ page, limit: DEFAULT_PAGE_SIZE }),
  });

  const items = rfpsQuery.data?.data || [];
  const meta = rfpsQuery.data?.meta;
  const analysed = items.filter((r) => r.status === 'Analysed');
  const attention = analysed.filter(
    (r) =>
      (r.overallCompliance != null && r.overallCompliance < 70) ||
      (r.notCompliant || 0) > 0
  );
  const avgCompliance =
    analysed.length === 0
      ? null
      : Math.round(
          analysed.reduce((s, r) => s + (r.overallCompliance || 0), 0) /
            analysed.length
        );

  // Prefer server meta; fall back to client slice if API omits paging
  const paged = useMemo(() => {
    if (meta) {
      return {
        items,
        total: meta.total,
        page: meta.page,
        limit: meta.limit || DEFAULT_PAGE_SIZE,
        totalPages: meta.totalPages,
      };
    }
    return paginateItems(items, page, DEFAULT_PAGE_SIZE);
  }, [items, meta, page]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={user?.name ? `Welcome back, ${user.name}` : 'Overview'}
        title="Your RFP intelligence"
        description="Upload an RFP and the engine extracts every requirement, matches it to Product 9.0 capabilities, and returns a compliance intelligence report."
        actions={
          canUpload ? (
            <Button asChild size="lg">
              <Link to="/app/upload">
                <Upload className="h-4 w-4" />
                Upload RFP
              </Link>
            </Button>
          ) : null
        }
      />

      <KpiGrid className="md:grid-cols-3 xl:grid-cols-3">
        <KpiStat
          label="RFPs analysed"
          value={meta?.total ?? analysed.length}
          icon={Layers}
          tone="ink"
        />
        <KpiStat
          label="Avg. confirmed compliance"
          value={avgCompliance == null ? '—' : `${avgCompliance}%`}
          icon={Gauge}
          tone="ok"
        />
        <KpiStat
          label="Needs attention"
          value={attention.length}
          hint="Below 70% or with confirmed gaps (this page)"
          icon={AlertTriangle}
          tone={attention.length > 0 ? 'warn' : 'grey'}
        />
      </KpiGrid>

      <TableShell
        title="Recent assessments"
        hint="RFPs in this workspace"
        toolbar={
          <Button asChild variant="outline" size="sm">
            <Link to="/app/assessments">
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        }
        footer={
          paged.total > 0 ? (
            <Pagination
              page={paged.page}
              total={paged.total}
              limit={paged.limit}
              totalPages={paged.totalPages}
              onPageChange={setPage}
            />
          ) : null
        }
      >
        {rfpsQuery.isLoading ? (
          <LoadingRows rows={3} />
        ) : paged.items.length === 0 ? (
          <EmptyState
            icon={FileSearch}
            title="No RFPs yet"
            description={
              canUpload
                ? 'Upload your first RFP to generate a Product 9.0 compliance report.'
                : 'Your role cannot upload RFPs. Ask an administrator to grant upload access.'
            }
            action={
              canUpload ? (
                <Button asChild>
                  <Link to="/app/upload">
                    <Upload className="h-4 w-4" />
                    Upload RFP
                  </Link>
                </Button>
              ) : null
            }
          />
        ) : (
          <ul className="divide-y divide-line-soft">
            {paged.items.map((rfp) => (
              <li key={rfp.id}>
                <Link
                  to={
                    rfp.status === 'Analysed'
                      ? `/app/reports/${rfp.id}`
                      : `/app/upload?rfp=${rfp.id}`
                  }
                  className="grid gap-3 px-5 py-4 transition-colors hover:bg-signal-soft/40 sm:grid-cols-[1fr_180px_80px] sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-text">
                      {cleanRfpTitle(rfp.title)}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-mute">
                      <StatusBadge status={rfp.status} />
                      {rfp.requirementCount ? (
                        <span className="font-mono">{rfp.requirementCount} req.</span>
                      ) : null}
                    </div>
                  </div>
                  <ComplianceBar
                    green={rfp.fullyCompliant || 0}
                    orange={rfp.partiallyCompliant || 0}
                    red={rfp.notCompliant || 0}
                    grey={rfp.needsClarification || 0}
                  />
                  <div className="text-right font-mono text-lg font-semibold tabular-nums">
                    {rfp.overallCompliance == null ? '—' : `${rfp.overallCompliance}%`}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </TableShell>
    </div>
  );
}
