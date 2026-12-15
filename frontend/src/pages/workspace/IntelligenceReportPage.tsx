import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertOctagon,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  ListChecks,
  Loader2,
  RefreshCw,
  SearchX,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage, useAuth } from '../../contexts/AuthContext';
import { Button } from '../../components/ui/button';
import { Input, Select } from '../../components/ui/input';
import {
  EmptyState,
  KpiGrid,
  KpiStat,
  LoadingRows,
  SectionTitle,
  StatusBadge,
} from '../../components/forge';
import {
  downloadGapReview,
  downloadReport,
  getRequirements,
  getRfpSummary,
  importGapReview,
  rematchGaps,
  type RequirementItem,
} from '../../services/rfp.service';
import { cn } from '../../lib/utils';
import { DEFAULT_PAGE_SIZE, Pagination, paginateItems } from '../../components/Pagination';
import {
  COMPLIANCE_LABEL,
  GAP_REVIEW_HELP,
  GAP_REMATCH_DURATION_HINT,
  cleanRequirementTitle,
  stakeholderAction,
  stakeholderGap,
  stakeholderSections,
} from '../../lib/stakeholderCopy';
import { cleanRfpTitle } from '../../lib/cleanText';

const COLORS = {
  GREEN: '#15803d',
  ORANGE: '#c2410c',
  RED: '#b91c1c',
  GREY: '#94a3b8',
};

const STATUS_LABEL = COMPLIANCE_LABEL;

const GAP_REMATCH_DISPLAY_STEPS = [
  { keys: ['gap_rematch'], label: 'Start rematch' },
  { keys: ['temporary_embeddings'], label: 'Embed pointers' },
  {
    keys: ['cross_matrix_matching', 'semantic_matching'],
    label: 'Score vs Product 9.0',
  },
  {
    keys: ['saving_results', 'refreshing_totals', 'summarizing'],
    label: 'Update report',
  },
] as const;

function gapDisplayStepIndex(stage?: string): number {
  if (!stage) return 0;
  const idx = GAP_REMATCH_DISPLAY_STEPS.findIndex((s) =>
    (s.keys as readonly string[]).includes(stage)
  );
  return idx >= 0 ? idx : 0;
}

function formatElapsedMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function gapStageDetail(
  stage?: string,
  meta?: {
    totalRequirements?: number;
    completedRequirements?: number;
    catalogSize?: number;
    crossMatch?: boolean;
    gapCount?: number;
  }
): string {
  const total = meta?.totalRequirements ?? meta?.gapCount;
  switch (stage) {
    case 'gap_rematch':
      return total
        ? `Preparing to rematch ${total} non-green pointer(s)…`
        : 'Preparing gap rematch…';
    case 'temporary_embeddings': {
      const reused = (meta as { reusedEmbeddings?: number })?.reusedEmbeddings;
      const fresh = (meta as { newlyEmbedded?: number })?.newlyEmbedded;
      if (typeof reused === 'number' && typeof fresh === 'number') {
        if (fresh === 0) {
          return `Reused cached embeddings for all ${reused} pointer(s) — scoring next…`;
        }
        return `Re-embedding ${fresh} edited pointer(s); reused cache for ${reused}…`;
      }
      return total
        ? `Preparing embeddings for ${total} pointer(s)…`
        : 'Preparing embeddings…';
    }
    case 'cross_matrix_matching':
      return total && meta?.catalogSize
        ? `Full cross-match: ${total} pointers × ${meta.catalogSize} product capabilities (this step is usually the longest)…`
        : 'Full cross-match against Product 9.0…';
    case 'semantic_matching':
      return total
        ? `Matching ${total} pointer(s) via semantic shortlist…`
        : 'Semantic match against Product 9.0…';
    case 'saving_results':
      if (meta?.completedRequirements && meta?.totalRequirements) {
        return `Saved ${meta.completedRequirements} of ${meta.totalRequirements} assessment(s)…`;
      }
      return 'Saving assessment results…';
    case 'refreshing_totals':
      return 'Recalculating strict compliance and coverage…';
    case 'summarizing':
      return 'Refreshing executive summary…';
    default:
      return GAP_REMATCH_DURATION_HINT;
  }
}

export function IntelligenceReportPage() {
  const { rfpId } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const gapFileRef = useRef<HTMLInputElement>(null);
  const [liveStatus, setLiveStatus] = useState<string>();
  const [matchProgress, setMatchProgress] = useState<number>();
  const [matchStage, setMatchStage] = useState<string>();
  const [matchMeta, setMatchMeta] = useState<{
    completedRequirements?: number;
    totalRequirements?: number;
    gapCount?: number;
    catalogSize?: number;
    crossMatch?: boolean;
    newlyEmbedded?: number;
    reusedEmbeddings?: number;
    rematchScope?: 'edited' | 'all_non_green';
  }>();
  const [matchStartedAt, setMatchStartedAt] = useState<number>();
  const [elapsedMs, setElapsedMs] = useState(0);
  const [gapMessage, setGapMessage] = useState<string>();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [mandatoryOnly, setMandatoryOnly] = useState(false);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [reqPage, setReqPage] = useState(1);
  const [gapPage, setGapPage] = useState(1);
  const [actionPage, setActionPage] = useState(1);

  const summaryQuery = useQuery({
    queryKey: ['rfp-summary', rfpId],
    queryFn: () => getRfpSummary(rfpId!),
    enabled: Boolean(rfpId),
    refetchInterval: (q) => {
      const st = liveStatus || q.state.data?.rfp?.status;
      return st === 'Matching' ? 3000 : false;
    },
  });

  const importGapMutation = useMutation({
    mutationFn: (file: File) => importGapReview(rfpId!, file),
    onSuccess: (result) => {
      const errNote =
        result.errors?.length ? ` (${result.errors.length} row warnings)` : '';
      setGapMessage(`Updated ${result.updated} pointers${errNote}.`);
      toast.success(`Gap workbook imported — ${result.updated} row(s) updated`);
      void queryClient.invalidateQueries({ queryKey: ['rfp-summary', rfpId] });
      void queryClient.invalidateQueries({ queryKey: ['rfp-requirements', rfpId] });
      if (result.rematched) {
        setLiveStatus('Matching');
      }
    },
    onError: (err: Error) => toast.error(err.message || 'Import failed'),
  });

  const rematchMutation = useMutation({
    mutationFn: (scope: 'edited' | 'all_non_green') => rematchGaps(rfpId!, scope),
    onError: (err: unknown) => {
      const msg = getErrorMessage(err);
      toast.error(msg || 'Rematch failed — try again or check you are signed in.');
      setLiveStatus(undefined);
      setMatchStage(undefined);
      setMatchStartedAt(undefined);
    },
  });

  const beginGapRematch = (
    scope: 'edited' | 'all_non_green',
    count: number
  ) => {
    setLiveStatus('Matching');
    setMatchProgress(5);
    setMatchStage('gap_rematch');
    setMatchStartedAt(Date.now());
    setElapsedMs(0);
    setMatchMeta({ gapCount: count, rematchScope: scope });
    toast.message(
      scope === 'edited'
        ? `Rematch started — scoring ${count} edited pointer(s). Keep this tab open.`
        : `Rematch started — scoring ${count} non-green pointers. This may take several minutes.`,
      { duration: 6000 }
    );
    rematchMutation.mutate(scope);
  };

  useEffect(() => {
    if (!user?.activeWorkspaceId || !rfpId) return;
    const socket = io('/', { path: '/socket.io' });
    socket.emit('workspace:join', user.activeWorkspaceId);
    socket.on(
      'rfp:status',
      (payload: {
        rfpId: string;
        status: string;
        progress?: number;
        gapRematched?: number;
        stage?: string;
        completedRequirements?: number;
        totalRequirements?: number;
        gapCount?: number;
        catalogSize?: number;
        crossMatch?: boolean;
        newlyEmbedded?: number;
        reusedEmbeddings?: number;
        rematchScope?: 'edited' | 'all_non_green';
      }) => {
        if (payload.rfpId !== rfpId) return;
        setLiveStatus(payload.status);
        if (typeof payload.progress === 'number') setMatchProgress(payload.progress);
        if (payload.stage) setMatchStage(payload.stage);
        setMatchMeta((prev) => ({
          ...prev,
          completedRequirements: payload.completedRequirements ?? prev?.completedRequirements,
          totalRequirements: payload.totalRequirements ?? prev?.totalRequirements,
          gapCount: payload.gapCount ?? prev?.gapCount,
          catalogSize: payload.catalogSize ?? prev?.catalogSize,
          crossMatch: payload.crossMatch ?? prev?.crossMatch,
          newlyEmbedded: payload.newlyEmbedded ?? prev?.newlyEmbedded,
          reusedEmbeddings: payload.reusedEmbeddings ?? prev?.reusedEmbeddings,
          rematchScope: payload.rematchScope ?? prev?.rematchScope,
        }));
        setMatchStartedAt((t) => t ?? Date.now());
        void queryClient.invalidateQueries({ queryKey: ['rfp-summary', rfpId] });
        void queryClient.invalidateQueries({ queryKey: ['rfp-requirements', rfpId] });
        if (payload.status === 'Analysed') {
          setLiveStatus('Analysed');
          setMatchProgress(100);
          setMatchStage(undefined);
          setMatchStartedAt(undefined);
          setElapsedMs(0);
          toast.success(
            payload.gapRematched
              ? `Rematch complete — ${payload.gapRematched} pointer(s) updated.`
              : 'Report updated.',
            { duration: 5000 }
          );
        }
        if (payload.status === 'Failed') {
          setLiveStatus(undefined);
          setMatchStage(undefined);
          setMatchStartedAt(undefined);
          toast.error('Gap rematch failed');
        }
      }
    );
    return () => {
      socket.disconnect();
    };
  }, [user?.activeWorkspaceId, rfpId, queryClient]);

  const reqQuery = useQuery({
    queryKey: ['rfp-requirements', rfpId, status, search, mandatoryOnly],
    queryFn: () =>
      getRequirements(rfpId!, {
        ...(status ? { status } : {}),
        ...(search ? { search } : {}),
        ...(mandatoryOnly ? { mandatory: 'true' } : {}),
        sort: 'compliance_asc',
      }),
    enabled: Boolean(rfpId),
  });

  const requirements = useMemo(() => {
    let list = reqQuery.data || [];
    if (criticalOnly) {
      list = list.filter((r) => r.importance === 'critical');
    }
    return list;
  }, [reqQuery.data, criticalOnly]);

  const pagedRequirements = useMemo(
    () => paginateItems(requirements, reqPage, DEFAULT_PAGE_SIZE),
    [requirements, reqPage]
  );

  const dist = summaryQuery.data?.distribution;
  const donut = useMemo(() => {
    if (!dist) return [];
    return [
      { name: 'Fully covered', value: dist.green || 0, color: COLORS.GREEN },
      { name: 'Partially covered', value: dist.orange || 0, color: COLORS.ORANGE },
      { name: 'Not covered', value: dist.red || 0, color: COLORS.RED },
      { name: 'Needs clarification', value: dist.grey || 0, color: COLORS.GREY },
    ].filter((d) => d.value > 0);
  }, [dist]);

  const statusBars = useMemo(() => {
    if (!dist) return [];
    return [
      { name: 'Fully covered', value: dist.green || 0, fill: COLORS.GREEN },
      { name: 'Partial', value: dist.orange || 0, fill: COLORS.ORANGE },
      { name: 'Not covered', value: dist.red || 0, fill: COLORS.RED },
      { name: 'Clarify', value: dist.grey || 0, fill: COLORS.GREY },
    ];
  }, [dist]);

  const mixTotal =
    (dist?.green || 0) + (dist?.orange || 0) + (dist?.red || 0) + (dist?.grey || 0) || 1;

  const isBidResponse = (r: RequirementItem) =>
    r.recommendationType === 'Bid Response' ||
    (r.aiAnalysis || '').toLowerCase().includes('not a product requirement');

  const missing = useMemo(
    () =>
      (reqQuery.data || []).filter(
        (r) => r.complianceStatus === 'RED' && !isBidResponse(r)
      ),
    [reqQuery.data]
  );

  const recommendations = useMemo(() => {
    const list = (reqQuery.data || []).filter(
      (r) =>
        !isBidResponse(r) &&
        (r.complianceStatus === 'RED' || r.complianceStatus === 'ORANGE') &&
        (r.recommendedActions?.length || r.identifiedGap)
    );
    const priorityRank = (r: RequirementItem) => {
      if (r.importance === 'critical' || r.mandatory) return 0;
      if (r.importance === 'high') return 1;
      if (r.importance === 'medium') return 2;
      return 3;
    };
    return [...list].sort((a, b) => priorityRank(a) - priorityRank(b));
  }, [reqQuery.data]);

  const mandatoryFailures = useMemo(
    () =>
      (reqQuery.data || []).filter(
        (r) =>
          r.mandatory &&
          !isBidResponse(r) &&
          (r.complianceStatus === 'RED' || r.complianceStatus === 'ORANGE')
      ),
    [reqQuery.data]
  );

  const missingByModule = useMemo(
    () =>
      Object.entries(
        missing.reduce<Record<string, RequirementItem[]>>((acc, r) => {
          const key = r.relatedModule || r.category || 'Other';
          (acc[key] ||= []).push(r);
          return acc;
        }, {})
      ),
    [missing]
  );

  const pagedGaps = useMemo(
    () => paginateItems(missing, gapPage, DEFAULT_PAGE_SIZE),
    [missing, gapPage]
  );

  const pagedActions = useMemo(
    () => paginateItems(recommendations, actionPage, DEFAULT_PAGE_SIZE),
    [recommendations, actionPage]
  );

  const summary = summaryQuery.data;
  const rfp = summary?.rfp;
  const effectiveStatus = liveStatus || rfp?.status;
  const gapRematchActive =
    rematchMutation.isPending || effectiveStatus === 'Matching';
  const gapMatching = gapRematchActive;

  useEffect(() => {
    if (!gapMatching || !matchStartedAt) return;
    const tick = () => setElapsedMs(Date.now() - matchStartedAt);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [gapMatching, matchStartedAt]);

  useEffect(() => {
    if (rfp?.status !== 'Matching') return;
    if (matchStartedAt) return;
    if (liveStatus === 'Analysed' || liveStatus === 'Failed') return;
    setMatchStartedAt(Date.now());
    setLiveStatus('Matching');
  }, [rfp?.status, matchStartedAt, liveStatus]);

  useEffect(() => {
    if (!gapMatching || !rfpId) return;
    const poll = window.setInterval(() => {
      void queryClient
        .fetchQuery({
          queryKey: ['rfp-summary', rfpId],
          queryFn: () => getRfpSummary(rfpId),
        })
        .then((data) => {
          if (data?.rfp?.status === 'Analysed') {
            setLiveStatus('Analysed');
            setMatchProgress(100);
            setMatchStage(undefined);
            setMatchStartedAt(undefined);
            setElapsedMs(0);
            void queryClient.invalidateQueries({ queryKey: ['rfp-summary', rfpId] });
            void queryClient.invalidateQueries({ queryKey: ['rfp-requirements', rfpId] });
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(poll);
  }, [gapMatching, rfpId, queryClient]);

  if (!rfpId) {
    return (
      <EmptyState
        title="No report selected"
        action={
          <Button asChild variant="outline">
            <Link to="/app/assessments">Go to assessments</Link>
          </Button>
        }
      />
    );
  }

  const gapPointerCount =
    (dist?.orange || 0) + (dist?.red || 0) + (dist?.grey || 0);
  const gapPendingRematchCount = summaryQuery.data?.gapPendingRematchCount ?? 0;
  const effectiveMatchStage = matchStage || (gapMatching ? 'gap_rematch' : undefined);
  const gapStepIndex = gapMatching ? gapDisplayStepIndex(effectiveMatchStage) : -1;
  const barProgress =
    effectiveStatus === 'Analysed'
      ? 100
      : Math.min(Math.max(matchProgress ?? 6, 6), 99);
  const activeRematchScope =
    matchMeta?.rematchScope ?? rematchMutation.variables;
  const rematchScopeLabel =
    activeRematchScope === 'all_non_green'
      ? 'all non-green pointers'
      : 'edited pointers';

  return (
    <div className="space-y-10">
      {/* Cover */}
      <section className="animate-rise relative overflow-hidden rounded-2xl bg-ink text-white shadow-lift">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 70% 80% at 100% 0%, rgba(31,94,255,0.35), transparent 55%), radial-gradient(ellipse 50% 40% at 0% 100%, rgba(31,94,255,0.12), transparent 50%)',
          }}
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4 px-6 pt-6 sm:px-8">
          <Link
            to="/app/assessments"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All assessments
          </Link>
          <div className="flex gap-2">
            <Button variant="inverse" size="sm" onClick={() => downloadReport(rfpId, 'pdf')}>
              <Download className="h-3.5 w-3.5" />
              PDF
            </Button>
            <Button variant="inverse" size="sm" onClick={() => downloadReport(rfpId, 'xlsx')}>
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel
            </Button>
          </div>
        </div>
        <div className="relative grid gap-8 px-6 pb-9 pt-6 sm:px-8 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-signal">
              <span className="h-1.5 w-1.5 rounded-full bg-signal" />
              Intelligence report · Product 9.0
            </div>
            <h1 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight text-white md:text-4xl">
              {cleanRfpTitle(rfp?.title) || 'Intelligence report'}
            </h1>
            <p className="mt-2.5 font-mono text-xs text-white/45">
              {rfp?.analysedAt
                ? `Assessed ${new Date(rfp.analysedAt).toLocaleString()}`
                : rfp?.status ?? 'Loading…'}
            </p>
          </div>
          <div className="text-left lg:text-right">
            <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-white/45">
              Strict compliance
            </div>
            <div className="mt-1 font-mono text-6xl font-semibold tabular-nums tracking-tight">
              {summary?.overallCompliance == null ? '—' : `${summary.overallCompliance}%`}
            </div>
          </div>
        </div>
      </section>

      {(rfp?.pointersAdded || rfp?.pointersEdited || rfp?.requirementCount) ? (
        <section className="rounded-2xl border border-line bg-panel/95 px-5 py-4 shadow-panel backdrop-blur-sm">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Pointer review
          </div>
          <p className="mt-1 text-sm text-text">
            {rfp?.requirementCount ?? 0} pointers matched
            {typeof rfp?.pointersAdded === 'number' && rfp.pointersAdded > 0
              ? ` · ${rfp.pointersAdded} added during review`
              : ''}
            {typeof rfp?.pointersEdited === 'number' && rfp.pointersEdited > 0
              ? ` · ${rfp.pointersEdited} edited`
              : ''}
          </p>
        </section>
      ) : null}

      {((gapPointerCount > 0 && effectiveStatus === 'Analysed') || gapMatching) ? (
        <section className="rounded-2xl border border-line bg-panel/95 px-5 py-5 shadow-panel backdrop-blur-sm">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Gap review
          </div>
          <p className="mt-1 max-w-3xl text-sm text-text">{GAP_REVIEW_HELP}</p>
          {gapMessage ? (
            <p className="mt-2 text-sm text-mute">{gapMessage}</p>
          ) : null}
          {gapMatching ? (
            <div
              className="mt-5 rounded-xl border border-signal/20 bg-signal-soft/40 p-4"
              role="status"
              aria-live="polite"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Loader2 className="mt-0.5 h-5 w-5 animate-spin text-signal" />
                  <div>
                    <p className="text-sm font-medium text-text">
                      {rematchMutation.isPending && effectiveStatus !== 'Matching'
                        ? 'Queuing rematch on server…'
                        : `Rematching ${rematchScopeLabel}`}
                      {typeof matchProgress === 'number'
                        ? ` · ${barProgress}%`
                        : ''}
                    </p>
                    <p className="mt-1 text-sm text-mute">
                      {rematchMutation.isPending && !matchStage
                        ? 'Request sent — live progress appears in a moment. Do not close this tab.'
                        : gapStageDetail(effectiveMatchStage, {
                            ...matchMeta,
                            gapCount: matchMeta?.gapCount ?? gapPointerCount,
                          })}
                    </p>
                  </div>
                </div>
                {matchStartedAt ? (
                  <span className="font-mono text-xs tabular-nums text-mute">
                    Elapsed {formatElapsedMs(elapsedMs)}
                  </span>
                ) : null}
              </div>

              <div className="mt-4 h-2 overflow-hidden rounded-full bg-grey-soft">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-signal to-signal-ink transition-all duration-500"
                  style={{
                    width: `${barProgress}%`,
                  }}
                />
              </div>

              <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {GAP_REMATCH_DISPLAY_STEPS.map((step, idx) => {
                  const done = gapStepIndex > idx;
                  const current = gapStepIndex === idx;
                  return (
                    <li
                      key={step.label}
                      className={cn(
                        'flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                        done && 'border-ok/30 bg-ok-soft text-ok',
                        current &&
                          'border-signal/40 bg-white font-medium text-signal-ink shadow-sm',
                        !done && !current && 'border-line-soft bg-paper/50 text-mute'
                      )}
                    >
                      <span
                        className={cn(
                          'grid h-7 w-7 shrink-0 place-items-center rounded-lg font-mono text-[11px] font-semibold',
                          done && 'bg-ok text-white',
                          current && 'bg-signal text-white',
                          !done && !current && 'bg-grey-soft text-mute'
                        )}
                      >
                        {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                      </span>
                      {step.label}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-3 text-xs text-mute">{GAP_REMATCH_DURATION_HINT}</p>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadGapReview(rfpId!)}
                disabled={gapPointerCount === 0}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Download gap workbook
              </Button>
              <input
                ref={gapFileRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importGapMutation.mutate(file);
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={importGapMutation.isPending}
                onClick={() => gapFileRef.current?.click()}
              >
                {importGapMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                Upload reviewed workbook
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={gapRematchActive || gapPendingRematchCount === 0}
                onClick={() => beginGapRematch('edited', gapPendingRematchCount)}
              >
                {rematchMutation.isPending &&
                rematchMutation.variables === 'edited' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Rematch edited pointers
                {gapPendingRematchCount > 0 ? ` (${gapPendingRematchCount})` : ''}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={gapRematchActive || gapPointerCount === 0}
                onClick={() => {
                  const ok = window.confirm(
                    `Rematch all ${gapPointerCount} non-green pointer(s) against Product 9.0?\n\nThis can take several minutes. You will see a progress timeline below.`
                  );
                  if (ok) beginGapRematch('all_non_green', gapPointerCount);
                }}
              >
                {rematchMutation.isPending &&
                rematchMutation.variables === 'all_non_green' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : null}
                Rematch all non-green
                {gapPointerCount > 0 ? ` (${gapPointerCount})` : ''}
              </Button>
            </div>
          )}
        </section>
      ) : null}

      {/* Executive summary */}
      <section className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
          <SectionTitle title="Executive summary" />
          <p className="mt-3 max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-text">
            {summary?.executiveSummary ||
              rfp?.executiveSummary ||
              'Assessment summary will appear when analysis completes.'}
          </p>
          {mandatoryFailures.length > 0 ? (
            <div className="mt-5 flex items-start gap-3 rounded-lg border border-bad/25 bg-bad-soft px-4 py-3 text-sm text-bad">
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>{mandatoryFailures.length}</strong> mandatory requirement
                {mandatoryFailures.length === 1 ? '' : 's'} not fully met — review before
                pursuit commitment.
              </span>
            </div>
          ) : null}
        </div>
        <div className="rounded-2xl border border-line bg-panel/95 p-5 shadow-panel backdrop-blur-sm">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Distribution
          </div>
          <div className="relative h-44">
            {donut.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={donut}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={74}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {donut.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-mute">No data</div>
            )}
            {summary?.overallCompliance != null ? (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div className="text-center">
                  <div className="font-mono text-xl font-semibold tabular-nums text-ink">
                    {summary.overallCompliance}%
                  </div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-mute">
                    strict
                  </div>
                </div>
              </div>
            ) : null}
          </div>
          <ul className="space-y-1.5 text-sm">
            {(
              [
                ['GREEN', dist?.green],
                ['ORANGE', dist?.orange],
                ['RED', dist?.red],
                ['GREY', dist?.grey],
              ] as const
            ).map(([k, v]) => (
              <li key={k} className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-mute">
                  <span className="h-2 w-2 rounded-full" style={{ background: COLORS[k] }} />
                  {STATUS_LABEL[k]}
                </span>
                <span className="font-mono font-semibold tabular-nums">{v ?? 0}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* BI coverage mix + bars */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Coverage mix
          </div>
          <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-line-soft">
            {(
              [
                ['GREEN', dist?.green],
                ['ORANGE', dist?.orange],
                ['RED', dist?.red],
                ['GREY', dist?.grey],
              ] as const
            ).map(([k, v]) =>
              v ? (
                <div
                  key={k}
                  className="h-full transition-all"
                  style={{
                    width: `${((v || 0) / mixTotal) * 100}%`,
                    background: COLORS[k],
                  }}
                  title={`${STATUS_LABEL[k]}: ${v}`}
                />
              ) : null
            )}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['GREEN', dist?.green],
                ['ORANGE', dist?.orange],
                ['RED', dist?.red],
                ['GREY', dist?.grey],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line-soft bg-paper/70 px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-xs text-mute">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: COLORS[k] }} />
                  {STATUS_LABEL[k].split(' ')[0]}
                </div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink">
                  {v ?? 0}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-panel/95 p-5 shadow-panel backdrop-blur-sm">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Status breakdown
          </div>
          <div className="mt-2 h-48">
            {statusBars.some((d) => d.value > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={statusBars}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                >
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={88}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(15,23,42,0.04)' }}
                    contentStyle={{
                      borderRadius: 8,
                      border: '1px solid #e2e8f0',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} barSize={16}>
                    {statusBars.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-mute">No data</div>
            )}
          </div>
        </div>
      </section>

      <KpiGrid>
        <KpiStat
          label="Strict compliance"
          value={summary?.overallCompliance == null ? '—' : `${summary.overallCompliance}%`}
          hint="Green = full, orange = half — grey excluded"
          tone="ok"
        />
        <KpiStat
          label="Pointer coverage (linked)"
          value={
            summary?.pointerLinkCoverage == null
              ? '—'
              : `${summary.pointerLinkCoverage}%`
          }
          hint="Requirements linked to a product capability (green + orange)"
          tone="signal"
        />
        <KpiStat
          label="Assessed (scored)"
          value={summary?.assessmentCoverage == null ? '—' : `${summary.assessmentCoverage}%`}
          hint="Share with green / orange / red verdict"
          tone="signal"
        />
        <KpiStat label="Requirements" value={rfp?.requirementCount ?? '—'} tone="ink" />
        <KpiStat
          label="Needs clarification"
          value={dist?.grey ?? rfp?.needsClarification ?? 0}
          hint="Not enough product detail yet"
          tone="grey"
        />
      </KpiGrid>

      {/* Checklist */}
      <section className="space-y-4">
        <SectionTitle
          title="Requirement checklist"
          hint="Lowest coverage first — plain language for stakeholders"
          actions={
            <>
              <Input
                placeholder="Search requirements…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setReqPage(1);
                }}
                className="w-52"
              />
              <Select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setReqPage(1);
                }}
              >
                <option value="">All statuses</option>
                <option value="GREEN">Fully covered</option>
                <option value="ORANGE">Partially covered</option>
                <option value="RED">Not covered</option>
                <option value="GREY">Needs clarification</option>
              </Select>
              <FilterChip
                active={mandatoryOnly}
                onClick={() => {
                  setMandatoryOnly((v) => !v);
                  setReqPage(1);
                }}
              >
                Mandatory
              </FilterChip>
              <FilterChip
                active={criticalOnly}
                onClick={() => {
                  setCriticalOnly((v) => !v);
                  setReqPage(1);
                }}
              >
                Critical
              </FilterChip>
            </>
          }
        />

        <div className="overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-panel backdrop-blur-sm">
          {reqQuery.isLoading ? (
            <LoadingRows />
          ) : requirements.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No requirements match"
              description="Adjust the search or filters above."
            />
          ) : (
            <ul className="divide-y divide-line-soft">
              {pagedRequirements.items.map((req) => (
                <RequirementRow key={req.id} req={req} />
              ))}
            </ul>
          )}
          {requirements.length > 0 ? (
            <Pagination
              page={pagedRequirements.page}
              total={pagedRequirements.total}
              limit={pagedRequirements.limit}
              totalPages={pagedRequirements.totalPages}
              onPageChange={setReqPage}
            />
          ) : null}
        </div>
      </section>

      {/* Missing capabilities */}
      <section className="space-y-4">
        <SectionTitle
          title="Gaps to close"
          hint="Requirements Product 9.0 does not cover yet"
        />
        {missing.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-ok/25 bg-ok-soft px-5 py-4 text-sm text-ok">
            <CheckCircle2 className="h-4 w-4" />
            No uncovered requirements in this assessment.
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-panel backdrop-blur-sm">
            {missingByModule.length > 0 ? (
              <div className="flex flex-wrap gap-2 border-b border-line-soft px-5 py-3">
                {missingByModule.map(([module, items]) => (
                  <span
                    key={module}
                    className="inline-flex items-center gap-1.5 rounded-md bg-bad-soft px-2 py-1 font-mono text-[11px] font-semibold text-bad"
                  >
                    {module}
                    <span className="tabular-nums">{items.length}</span>
                  </span>
                ))}
              </div>
            ) : null}
            <ul className="divide-y divide-line-soft">
              {pagedGaps.items.map((item) => (
                <li key={item.id} className="px-5 py-3.5">
                  <div className="font-medium text-text">
                    {cleanRequirementTitle(item.title)}
                  </div>
                  <div className="mt-0.5 text-xs text-mute">
                    {item.requirementKey}
                    {item.mandatory ? ' · Mandatory' : ''}
                    {' · '}
                    {item.relatedModule || item.category || 'Other'}
                  </div>
                </li>
              ))}
            </ul>
            <Pagination
              page={pagedGaps.page}
              total={pagedGaps.total}
              limit={pagedGaps.limit}
              totalPages={pagedGaps.totalPages}
              onPageChange={setGapPage}
            />
          </div>
        )}
      </section>

      {/* Recommendations */}
      <section className="space-y-4">
        <SectionTitle title="Next actions" hint="What to fix first" />
        {recommendations.length === 0 ? (
          <div className="rounded-xl border border-line bg-panel shadow-panel">
            <EmptyState
              icon={ListChecks}
              title="No actions required"
              description="Nothing urgent for stakeholders right now."
            />
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-panel backdrop-blur-sm">
            <ol className="divide-y divide-line-soft">
              {pagedActions.items.map((req, i) => {
                const index =
                  (pagedActions.page - 1) * pagedActions.limit + i + 1;
                return (
                  <li
                    key={req.id}
                    className="grid gap-4 px-5 py-5 sm:grid-cols-[40px_1fr]"
                  >
                    <span className="font-mono text-sm font-semibold text-mute">
                      {String(index).padStart(2, '0')}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <PriorityBadge
                          importance={req.importance}
                          mandatory={req.mandatory}
                        />
                        <StatusBadge status={req.complianceStatus} />
                        {req.relatedModule ? (
                          <span className="text-xs text-mute">{req.relatedModule}</span>
                        ) : null}
                      </div>
                      <h3 className="mt-2 font-medium">
                        {cleanRequirementTitle(req.title)}
                      </h3>
                      <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[64px_1fr]">
                        <dt className="font-mono text-xs uppercase tracking-wide text-mute">
                          Gap
                        </dt>
                        <dd className="text-text">{stakeholderGap(req)}</dd>
                        <dt className="font-mono text-xs uppercase tracking-wide text-mute">
                          Action
                        </dt>
                        <dd className="text-text">
                          {stakeholderAction(req) ||
                            'Review with product and engineering owners'}
                        </dd>
                      </dl>
                    </div>
                  </li>
                );
              })}
            </ol>
            <Pagination
              page={pagedActions.page}
              total={pagedActions.total}
              limit={pagedActions.limit}
              totalPages={pagedActions.totalPages}
              onPageChange={setActionPage}
            />
          </div>
        )}
      </section>

      {/* Final assessment */}
      <section className="rounded-2xl border border-line border-l-4 border-l-signal bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-signal">
          Final assessment
        </div>
        <p className="mt-3 max-w-4xl whitespace-pre-line font-display text-lg leading-relaxed tracking-tight text-text">
          {summary?.finalAssessment ||
            rfp?.finalAssessment ||
            'Final readiness conclusion will appear after analysis.'}
        </p>
      </section>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-10 rounded-lg border px-3 text-sm font-medium transition-colors',
        active
          ? 'border-ink bg-ink text-white'
          : 'border-line bg-panel text-mute hover:text-text'
      )}
    >
      {children}
    </button>
  );
}

const edge: Record<string, string> = {
  GREEN: 'before:bg-ok',
  ORANGE: 'before:bg-warn',
  RED: 'before:bg-bad',
  GREY: 'before:bg-grey',
};

function AnalysisSectionList({ req }: { req: RequirementItem }) {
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
    <dl className="mt-2 space-y-1.5 text-sm leading-relaxed">
      {rows.map((row) => (
        <div key={row.key} className="grid gap-0.5 sm:grid-cols-[5.5rem_1fr] sm:gap-3">
          <dt className="font-medium text-text">{row.label}</dt>
          <dd className={row.key === 'Next step' ? 'text-text' : 'text-mute'}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RequirementRow({ req }: { req: RequirementItem }) {
  return (
    <li
      className={cn(
        'relative grid gap-3 px-5 py-4 before:absolute before:inset-y-0 before:left-0 before:w-1 sm:grid-cols-[1fr_auto]',
        edge[req.complianceStatus]
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-mute">{req.requirementKey}</span>
          <StatusBadge status={req.complianceStatus} />
          {req.mandatory ? <StatusBadge tone="ink" label="Mandatory" /> : null}
        </div>
        <h3 className="mt-2 font-medium">{cleanRequirementTitle(req.title)}</h3>
        {req.interpretation ? (
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">{req.interpretation}</p>
        ) : null}
        <AnalysisSectionList req={req} />
      </div>
      <div className="font-mono text-2xl font-semibold tabular-nums sm:text-right">
        {req.complianceStatus === 'GREY' ? '—' : `${req.compliancePercentage}%`}
      </div>
    </li>
  );
}

function PriorityBadge({ importance, mandatory }: { importance: string; mandatory: boolean }) {
  const label = mandatory || importance === 'critical' ? 'critical' : importance;
  return <StatusBadge status={label} />;
}
