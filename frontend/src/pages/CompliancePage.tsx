import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowLeft, ArrowRight, ClipboardList, Download, SearchX } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import {
  downloadReport,
  getRequirements,
  getRfpSummary,
  listRfps,
  type RequirementItem,
} from '../services/rfp.service';
import { cn } from '../lib/utils';
import { cleanRfpTitle } from '../lib/cleanText';
import {
  cleanCapabilityName,
  cleanRequirementTitle,
  stakeholderAction,
  stakeholderSections,
} from '../lib/stakeholderCopy';
import { DEFAULT_PAGE_SIZE, Pagination, paginateItems } from '../components/Pagination';
import {
  DataTable,
  EmptyState,
  KpiGrid,
  KpiStat,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
  Td,
  Th,
  rowClass,
} from '../components/forge';

const COLORS = {
  GREEN: '#15803d',
  ORANGE: '#c2410c',
  RED: '#b91c1c',
  GREY: '#94a3b8',
};

export function CompliancePage() {
  const { rfpId } = useParams();
  if (!rfpId) return <CompliancePicker />;
  return <ComplianceDetail rfpId={rfpId} />;
}

function CompliancePicker() {
  const [page, setPage] = useState(1);
  const rfpsQuery = useQuery({
    queryKey: ['rfps', 'compliance-picker', page],
    queryFn: () => listRfps({ page, limit: DEFAULT_PAGE_SIZE }),
  });
  const items = rfpsQuery.data?.data || [];
  const meta = rfpsQuery.data?.meta;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Assessment"
        title="Compliance analysis"
        description="Pick an RFP to inspect requirement-level compliance, category scores and recommended actions."
      />
      <TableShell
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
            icon={ClipboardList}
            title="No RFPs to analyse"
            action={
              <Button asChild variant="outline">
                <Link to="/admin/rfps">Go to RFPs</Link>
              </Button>
            }
          />
        ) : (
          <DataTable>
            <thead>
              <tr>
                <Th>RFP</Th>
                <Th>Status</Th>
                <Th className="text-right">Compliance</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {items.map((rfp) => (
                <tr key={rfp.id} className={rowClass}>
                  <Td className="font-medium leading-snug">{cleanRfpTitle(rfp.title)}</Td>
                  <Td>
                    <StatusBadge status={rfp.status} />
                  </Td>
                  <Td className="text-right font-mono font-semibold tabular-nums">
                    {rfp.overallCompliance == null ? '—' : `${rfp.overallCompliance}%`}
                  </Td>
                  <Td className="text-right">
                    <Link
                      to={`/admin/compliance/${rfp.id}`}
                      className="inline-flex items-center gap-1 text-sm font-medium text-signal hover:text-signal-ink"
                    >
                      Inspect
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

function ComplianceDetail({ rfpId }: { rfpId: string }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [mandatory, setMandatory] = useState('');
  const [search, setSearch] = useState('');
  const [listPage, setListPage] = useState(1);

  const summaryQuery = useQuery({
    queryKey: ['rfp-summary', rfpId],
    queryFn: () => getRfpSummary(rfpId),
  });

  const reqQuery = useQuery({
    queryKey: ['rfp-requirements', rfpId, status, category, mandatory, search],
    queryFn: () =>
      getRequirements(rfpId, {
        ...(status ? { status } : {}),
        ...(category ? { category } : {}),
        ...(mandatory ? { mandatory } : {}),
        ...(search ? { search } : {}),
        sort: 'compliance_asc',
      }),
  });

  const requirements = reqQuery.data || [];
  const pagedReqs = useMemo(
    () => paginateItems(requirements, listPage, DEFAULT_PAGE_SIZE),
    [requirements, listPage]
  );
  const selected =
    requirements.find((r) => r.id === selectedId) || pagedReqs.items[0] || requirements[0];

  const donut = useMemo(() => {
    const d = summaryQuery.data?.distribution;
    if (!d) return [];
    return [
      { name: 'Compliant', value: d.green, color: COLORS.GREEN },
      { name: 'Partial', value: d.orange, color: COLORS.ORANGE },
      { name: 'Gap', value: d.red, color: COLORS.RED },
      { name: 'Clarify', value: d.grey || 0, color: COLORS.GREY },
    ].filter((x) => x.value > 0);
  }, [summaryQuery.data]);

  const summary = summaryQuery.data;

  return (
    <div className="space-y-8">
      <Link
        to="/admin/compliance"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-mute hover:text-text"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        All RFPs
      </Link>
      <PageHeader
        className="pt-0"
        eyebrow="Compliance analysis"
        title={summary?.rfp.title || 'Compliance analysis'}
        description={`Overall ${summary?.overallCompliance ?? '—'}% · Weighted ${summary?.weightedCompliance ?? '—'}%`}
        actions={
          <>
            {(['pdf', 'xlsx', 'csv'] as const).map((f) => (
              <Button key={f} variant="outline" size="sm" onClick={() => downloadReport(rfpId, f)}>
                <Download className="h-3.5 w-3.5" />
                {f === 'xlsx' ? 'Excel' : f.toUpperCase()}
              </Button>
            ))}
          </>
        }
      />

      <KpiGrid className="xl:grid-cols-5">
        <KpiStat label="Total" value={summary?.rfp.requirementCount ?? 0} tone="ink" />
        <KpiStat label="Compliant" value={summary?.rfp.fullyCompliant ?? 0} tone="ok" />
        <KpiStat label="Partial" value={summary?.rfp.partiallyCompliant ?? 0} tone="warn" />
        <KpiStat label="Gaps" value={summary?.rfp.notCompliant ?? 0} tone="bad" />
        <KpiStat
          label="Overall"
          value={summary?.overallCompliance == null ? '—' : `${summary.overallCompliance}%`}
          tone="signal"
        />
      </KpiGrid>

      <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
        <TableShell title="Distribution">
          <div className="h-60 p-4">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={donut} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} stroke="none" paddingAngle={2}>
                  {donut.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </TableShell>
        <TableShell title="Category compliance" hint="Average % per requirement category">
          <div className="h-60 p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary?.categoryStats || []}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8ef" />
                <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#5b6b7c' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#5b6b7c' }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: '#e6edff' }} />
                <Bar dataKey="averageCompliance" fill="#1f5eff" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </TableShell>
      </div>

      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        <TableShell
          title="Requirements"
          footer={
            requirements.length > 0 ? (
              <Pagination
                page={pagedReqs.page}
                total={pagedReqs.total}
                limit={pagedReqs.limit}
                totalPages={pagedReqs.totalPages}
                onPageChange={setListPage}
                dense
              />
            ) : null
          }
        >
          <div className="space-y-2 border-b border-line-soft p-4">
            <Input
              placeholder="Search requirements…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setListPage(1);
              }}
            />
            <div className="grid grid-cols-3 gap-2">
              <Select
                className="h-9 px-2 text-xs"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setListPage(1);
                }}
              >
                <option value="">Status</option>
                <option value="GREEN">Fully covered</option>
                <option value="ORANGE">Partially covered</option>
                <option value="RED">Gap</option>
                <option value="GREY">Clarify</option>
              </Select>
              <Select
                className="h-9 px-2 text-xs"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setListPage(1);
                }}
              >
                <option value="">Category</option>
                {(summary?.categoryStats || []).map((c) => (
                  <option key={c.category} value={c.category}>
                    {c.category}
                  </option>
                ))}
              </Select>
              <Select
                className="h-9 px-2 text-xs"
                value={mandatory}
                onChange={(e) => {
                  setMandatory(e.target.value);
                  setListPage(1);
                }}
              >
                <option value="">All</option>
                <option value="true">Mandatory</option>
                <option value="false">Optional</option>
              </Select>
            </div>
          </div>
          {reqQuery.isLoading ? (
            <LoadingRows />
          ) : requirements.length === 0 ? (
            <EmptyState icon={SearchX} title="No requirements match" />
          ) : (
            <ul className="divide-y divide-line-soft">
              {pagedReqs.items.map((req) => (
                <li key={req.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(req.id)}
                    className={cn(
                      'relative w-full px-4 py-3 text-left text-sm transition-colors',
                      selected?.id === req.id
                        ? 'bg-signal-soft before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-signal'
                        : 'hover:bg-paper'
                    )}
                  >
                    <div className="line-clamp-2 font-medium">{req.title}</div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <StatusBadge status={req.complianceStatus} />
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {req.complianceStatus === 'GREY' ? '—' : `${req.compliancePercentage}%`}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </TableShell>

        <RequirementDetail requirement={selected} />
      </div>
    </div>
  );
}

function RequirementDetail({ requirement }: { requirement?: RequirementItem }) {
  if (!requirement) {
    return (
      <div className="rounded-xl border border-line bg-panel shadow-panel">
        <EmptyState title="Select a requirement" description="Pick a requirement to inspect its analysis." />
      </div>
    );
  }

  return (
    <article className="h-fit rounded-xl border border-line bg-panel shadow-panel">
      <header className="border-b border-line-soft p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-mono text-xs text-mute">{requirement.requirementKey}</div>
            <h2 className="mt-1 font-display text-xl font-semibold">
              {cleanRequirementTitle(requirement.title)}
            </h2>
          </div>
          <StatusBadge status={requirement.complianceStatus} />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-grey-soft">
            <div
              className="h-full rounded-full"
              style={{
                width: `${requirement.compliancePercentage}%`,
                backgroundColor: COLORS[requirement.complianceStatus],
              }}
            />
          </div>
          <span className="font-mono text-sm font-semibold tabular-nums">
            {requirement.compliancePercentage}%
          </span>
        </div>
      </header>
      <div className="space-y-6 p-6 text-sm">
        <DetailBlock title="Original RFP clause">
          <blockquote className="rounded-lg border-l-2 border-line bg-paper p-3 leading-relaxed text-text">
            {requirement.originalClause}
          </blockquote>
        </DetailBlock>
        <DetailBlock title="Analysis">
          <ComplianceAnalysisSections req={requirement} />
        </DetailBlock>
        <DetailBlock title="Product 9.0 match">
          {requirement.matchedCapabilityName ? (
            <p>
              <span className="font-medium">
                {cleanCapabilityName(requirement.matchedCapabilityName)}
              </span>
              {requirement.relatedModule ? (
                <span className="text-mute"> · {requirement.relatedModule}</span>
              ) : null}
            </p>
          ) : (
            <p className="text-mute">No direct capability match recorded.</p>
          )}
          {requirement.identifiedGap ? (
            <p className="mt-1">
              <span className="font-medium text-bad">Gap: </span>
              {requirement.identifiedGap}
            </p>
          ) : null}
        </DetailBlock>
        {requirement.missingElements?.length ? (
          <DetailBlock title="Missing information">
            <ul className="list-disc space-y-1 pl-5">
              {requirement.missingElements.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </DetailBlock>
        ) : null}
        {requirement.recommendedActions?.length ? (
          <DetailBlock title="Recommended actions">
            <ul className="list-disc space-y-1 pl-5">
              {requirement.recommendedActions.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </DetailBlock>
        ) : null}
      </div>
    </article>
  );
}

function ComplianceAnalysisSections({ req }: { req: RequirementItem }) {
  const sections = stakeholderSections(req);
  const rows: Array<{ key: string; label: string; value: string }> = [];
  if (sections.Verdict) rows.push({ key: 'Verdict', label: 'Verdict', value: sections.Verdict });
  if (sections.Match) rows.push({ key: 'Match', label: 'Match', value: sections.Match });
  if (sections.Why) rows.push({ key: 'Why', label: 'Why', value: sections.Why });
  if (sections.Gap && req.complianceStatus !== 'GREEN') {
    rows.push({ key: 'Gap', label: 'Gap', value: sections.Gap });
  }
  const next = sections['Next step'] || stakeholderAction(req);
  if (next) rows.push({ key: 'Next step', label: 'Next step', value: next });

  return (
    <dl className="space-y-2 text-[15px] leading-relaxed">
      {rows.map((row) => (
        <div key={row.key} className="grid gap-0.5 sm:grid-cols-[6rem_1fr] sm:gap-3">
          <dt className="font-medium text-text">{row.label}</dt>
          <dd className={row.key === 'Next step' ? 'text-text' : 'text-mute'}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DetailBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
        {title}
      </h3>
      {children}
    </section>
  );
}
