import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { ArrowRight, FileSearch, RotateCw, Upload } from 'lucide-react';
import { Button } from '../components/ui/button';
import { getErrorMessage, useAuth } from '../contexts/AuthContext';
import { analyzeRfp, listRfps, uploadRfp } from '../services/rfp.service';
import { DEFAULT_PAGE_SIZE, Pagination } from '../components/Pagination';
import { cleanFileName, cleanRfpTitle } from '../lib/cleanText';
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
} from '../components/forge';

export function RfpsPage() {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);

  const rfpsQuery = useQuery({
    queryKey: ['rfps', 'admin-list', page],
    queryFn: () => listRfps({ page, limit: DEFAULT_PAGE_SIZE }),
  });

  useEffect(() => {
    const socket = io('/', { path: '/socket.io' });
    if (user?.activeWorkspaceId) {
      socket.emit('workspace:join', user.activeWorkspaceId);
    }
    socket.on('rfp:status', (payload: { rfpId: string; status: string }) => {
      setStatusMap((prev) => ({ ...prev, [payload.rfpId]: payload.status }));
      void queryClient.invalidateQueries({ queryKey: ['rfps'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    });
    return () => {
      socket.disconnect();
    };
  }, [user?.activeWorkspaceId, queryClient]);

  const uploadMutation = useMutation({
    mutationFn: uploadRfp,
    onSuccess: () => {
      toast.success('RFP uploaded. Analysis started.');
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: ['rfps'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const items = rfpsQuery.data?.data || [];
  const meta = rfpsQuery.data?.meta;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Assessment"
        title="RFPs"
        description="All RFPs in this workspace with their pipeline status and compliance against Product 9.0."
        actions={
          hasPermission('rfps:create') ? (
            <label>
              <input
                type="file"
                className="sr-only"
                accept=".pdf,.docx,.txt,.md,.doc,.xls,.xlsx,.ppt,.pptx"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadMutation.mutate(file);
                  e.target.value = '';
                }}
              />
              <Button asChild disabled={uploadMutation.isPending}>
                <span className="cursor-pointer">
                  <Upload className="h-4 w-4" />
                  {uploadMutation.isPending ? 'Uploading…' : 'Upload RFP'}
                </span>
              </Button>
            </label>
          ) : null
        }
      />

      <TableShell
        title="Workspace RFPs"
        hint={
          <span className="inline-flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-ok" /> Covered
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-warn" /> Partial
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-bad" /> Gap
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-grey/50" /> Clarify
            </span>
          </span>
        }
        footer={
          meta && meta.total > 0 ? (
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
            icon={FileSearch}
            title="No RFPs uploaded yet"
            description="Upload an RFP to extract requirements and score them against Product 9.0."
          />
        ) : (
          <DataTable className="min-w-[920px]">
            <thead>
              <tr>
                <Th className="min-w-[240px]">RFP</Th>
                <Th>Status</Th>
                <Th className="w-48">Distribution</Th>
                <Th className="text-right">Req.</Th>
                <Th className="text-right">Compliance</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((rfp) => {
                const liveStatus = statusMap[rfp.id] || rfp.status;
                const title = cleanRfpTitle(rfp.title);
                const subtitle = cleanFileName(
                  rfp.issuingOrganization || rfp.originalName
                );
                return (
                  <tr key={rfp.id} className={rowClass}>
                    <Td>
                      <div className="max-w-md space-y-1">
                        <div className="line-clamp-2 font-medium leading-snug text-text">
                          {title}
                        </div>
                        {subtitle ? (
                          <div className="truncate text-xs leading-snug text-mute">
                            {subtitle}
                          </div>
                        ) : null}
                      </div>
                    </Td>
                    <Td>
                      <StatusBadge status={liveStatus} />
                    </Td>
                    <Td>
                      <ComplianceBar
                        green={rfp.fullyCompliant || 0}
                        orange={rfp.partiallyCompliant || 0}
                        red={rfp.notCompliant || 0}
                        grey={rfp.needsClarification || 0}
                      />
                    </Td>
                    <Td className="text-right font-mono tabular-nums text-mute">
                      {rfp.requirementCount}
                    </Td>
                    <Td className="text-right font-mono font-semibold tabular-nums">
                      {rfp.overallCompliance == null ? '—' : `${rfp.overallCompliance}%`}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap justify-end gap-2">
                        {hasPermission('rfps:analyze') ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await analyzeRfp(rfp.id);
                                toast.success('Re-extracting pointers for review');
                                navigate(`/app/upload?rfp=${rfp.id}`);
                              } catch (error) {
                                toast.error(getErrorMessage(error));
                              }
                            }}
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Re-extract
                          </Button>
                        ) : null}
                        <Button asChild size="sm" className="gap-1.5 pr-3">
                          <Link to={`/admin/compliance/${rfp.id}`}>
                            Open
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
      </TableShell>
    </div>
  );
}
