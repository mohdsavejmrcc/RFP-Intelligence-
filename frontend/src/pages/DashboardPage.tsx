import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, FileStack, Gauge, ShieldAlert } from 'lucide-react';
import { fetchAuditLogs, fetchDashboard, fetchSystemHealth } from '../services/admin.service';
import { useAuth } from '../contexts/AuthContext';
import { DEFAULT_PAGE_SIZE, Pagination } from '../components/Pagination';
import {
  EmptyState,
  KpiGrid,
  KpiStat,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
} from '../components/forge';

export function DashboardPage() {
  const { user, hasPermission, hasRole } = useAuth();
  const [activityPage, setActivityPage] = useState(1);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboard,
    enabled: hasPermission('analytics:read') || hasRole('super_admin', 'admin', 'manager', 'viewer'),
  });

  const healthQuery = useQuery({
    queryKey: ['system-health'],
    queryFn: fetchSystemHealth,
    enabled: hasRole('super_admin', 'admin'),
    refetchInterval: 30000,
  });

  const activityQuery = useQuery({
    queryKey: ['dashboard-activity', activityPage],
    queryFn: () => fetchAuditLogs(activityPage, DEFAULT_PAGE_SIZE),
    enabled: hasPermission('audit:read') || hasRole('super_admin', 'admin'),
  });

  const data = dashboardQuery.data;
  const activityItems = activityQuery.data?.items || data?.recentActivity || [];
  const activityMeta = activityQuery.data?.meta;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Operations"
        title="Platform overview"
        description={`Signed in as ${user?.name ?? 'admin'}. Live counters for RFP assessments, gaps and platform health.`}
      />

      {dashboardQuery.isLoading ? (
        <LoadingRows rows={4} />
      ) : dashboardQuery.isError ? (
        <div className="rounded-xl border border-bad/25 bg-bad-soft p-4 text-sm text-bad">
          Failed to load dashboard data.
        </div>
      ) : data ? (
        <>
          <KpiGrid>
            <KpiStat
              label="RFPs uploaded"
              value={data.rfps.total}
              hint={`${data.rfps.analysed} analysed`}
              icon={FileStack}
              tone="ink"
            />
            <KpiStat
              label="RFPs analysed"
              value={data.rfps.analysed}
              hint={`${data.rfps.total} total`}
              icon={Activity}
              tone="signal"
            />
            <KpiStat
              label="Overall compliance"
              value={data.rfps.overallCompliance === null ? '—' : `${data.rfps.overallCompliance}%`}
              hint="Across analysed RFPs"
              icon={Gauge}
              tone="ok"
            />
            <KpiStat
              label="Pending gaps"
              value={data.gaps.pending}
              hint="Open in gap analysis"
              icon={ShieldAlert}
              tone={data.gaps.pending > 0 ? 'warn' : 'grey'}
            />
          </KpiGrid>

          <div className="grid gap-6 xl:grid-cols-3">
            <TableShell title="Users by role" hint="Directory composition" className="xl:col-span-2">
              <div className="h-72 p-5">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.users.byRole}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8ef" />
                    <XAxis dataKey="role" tick={{ fontSize: 12, fill: '#5b6b7c' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#5b6b7c' }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: '#e6edff' }} />
                    <Bar dataKey="count" fill="#1f5eff" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </TableShell>

            <TableShell title="Platform" hint="Users, workspaces, AI config">
              <dl className="divide-y divide-line-soft text-sm">
                {[
                  ['Active users', `${data.users.active}/${data.users.total}`],
                  ['Workspaces', data.workspaces.total],
                  ['LLM', data.ai.llmModel],
                  ['Embeddings', data.ai.embeddingModel],
                  ['Processing queue', data.processing.queueDepth],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex justify-between gap-3 px-5 py-3">
                    <dt className="text-mute">{k}</dt>
                    <dd className="truncate font-mono text-xs font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
            </TableShell>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
            <TableShell
              title="Recent activity"
              hint="Audit trail"
              footer={
                activityMeta ? (
                  <Pagination
                    page={activityMeta.page || activityPage}
                    total={activityMeta.total}
                    limit={activityMeta.limit || DEFAULT_PAGE_SIZE}
                    totalPages={activityMeta.totalPages}
                    onPageChange={setActivityPage}
                    dense
                  />
                ) : null
              }
            >
              {activityQuery.isLoading && activityItems.length === 0 ? (
                <LoadingRows rows={3} />
              ) : activityItems.length === 0 ? (
                <EmptyState icon={Activity} title="No activity yet" />
              ) : (
                <ul className="divide-y divide-line-soft">
                  {activityItems.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-4 px-5 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs font-semibold text-text">
                          {item.action}
                        </div>
                        <div className="truncate text-xs text-mute">
                          {item.actorEmail || 'system'} · {item.resourceType}
                        </div>
                      </div>
                      <time className="whitespace-nowrap font-mono text-[11px] text-mute">
                        {new Date(item.createdAt).toLocaleString()}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </TableShell>

            <TableShell
              title="System health"
              hint={
                healthQuery.data
                  ? `Checked ${new Date(healthQuery.data.timestamp).toLocaleTimeString()}`
                  : 'Admin and Super Admin only'
              }
            >
              {healthQuery.data ? (
                <ul className="divide-y divide-line-soft">
                  {Object.entries(healthQuery.data.services).map(([name, service]) => (
                    <li key={name} className="flex items-center justify-between px-5 py-3 text-sm">
                      <span className="capitalize">{name}</span>
                      <StatusBadge
                        label={service.status.replace(/_/g, ' ')}
                        tone={
                          service.status === 'healthy'
                            ? 'ok'
                            : service.status === 'unavailable' || service.status === 'not_started'
                              ? 'warn'
                              : 'bad'
                        }
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-6 text-sm text-mute">
                  MongoDB, Postgres (pgvector) and Ollama checks appear here.
                </p>
              )}
            </TableShell>
          </div>
        </>
      ) : null}
    </div>
  );
}
