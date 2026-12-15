import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  Check,
  FileText,
  FileUp,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { EmptyState, PageHeader, StatusBadge } from '../../components/forge';
import { getErrorMessage, useAuth } from '../../contexts/AuthContext';
import {
  confirmRfpMatch,
  createRfpPointer,
  deleteRfpPointer,
  getRfp,
  listRfpPointers,
  reprocessRfpPointers,
  updateRfpPointer,
  uploadRfp,
  type RfpPointerItem,
} from '../../services/rfp.service';
import { cn } from '../../lib/utils';
import {
  DEFAULT_PAGE_SIZE,
  Pagination,
  paginateItems,
} from '../../components/Pagination';

const STAGES = [
  { key: 'Uploaded', label: 'Upload RFP' },
  { key: 'Extracting', label: 'Extract document' },
  { key: 'Decomposing', label: 'Normalize requirements' },
  { key: 'ReviewPending', label: 'Review requirements' },
  { key: 'Matching', label: 'Match product knowledge' },
  { key: 'Analysed', label: 'Intelligence report' },
] as const;

const ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,application/pdf';

const FORMATS = ['PDF', 'DOCX', 'XLSX', 'PPTX', 'TXT'];

type PointerDraft = {
  title: string;
  description: string;
  originalClause: string;
};

const emptyDraft = (): PointerDraft => ({
  title: '',
  description: '',
  originalClause: '',
});

export function UploadRfpPage() {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const existingId = params.get('rfp') || undefined;

  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [activeRfpId, setActiveRfpId] = useState<string | undefined>(existingId);
  const [liveStatus, setLiveStatus] = useState<string | undefined>();
  const [progress, setProgress] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PointerDraft>(emptyDraft());
  const [adding, setAdding] = useState(false);
  const [pointerPage, setPointerPage] = useState(1);

  const rfpQuery = useQuery({
    queryKey: ['rfp', activeRfpId],
    queryFn: () => getRfp(activeRfpId!),
    enabled: Boolean(activeRfpId),
    refetchInterval: (q) => {
      const status = liveStatus || q.state.data?.status;
      if (
        !status ||
        status === 'Analysed' ||
        status === 'Failed' ||
        status === 'ReviewPending'
      ) {
        return false;
      }
      return 2500;
    },
  });

  const status = liveStatus || rfpQuery.data?.status;
  const reviewMode = status === 'ReviewPending';

  const pointersQuery = useQuery({
    queryKey: ['rfp-pointers', activeRfpId],
    queryFn: () => listRfpPointers(activeRfpId!),
    enabled: Boolean(activeRfpId) && reviewMode,
  });

  useEffect(() => {
    if (!user?.activeWorkspaceId) return;
    const socket = io('/', { path: '/socket.io' });
    socket.emit('workspace:join', user.activeWorkspaceId);
    socket.on(
      'rfp:status',
      (payload: {
        rfpId: string;
        status: string;
        progress?: number;
      }) => {
        if (payload.rfpId !== activeRfpId) return;
        setLiveStatus(payload.status);
        if (typeof payload.progress === 'number') setProgress(payload.progress);
        void queryClient.invalidateQueries({ queryKey: ['rfp', activeRfpId] });
        void queryClient.invalidateQueries({ queryKey: ['rfps'] });
        void queryClient.invalidateQueries({
          queryKey: ['rfp-pointers', activeRfpId],
        });
        if (payload.status === 'Analysed') {
          navigate(`/app/reports/${payload.rfpId}`);
        }
      }
    );
    return () => {
      socket.disconnect();
    };
  }, [user?.activeWorkspaceId, activeRfpId, navigate, queryClient]);

  useEffect(() => {
    const s = liveStatus || rfpQuery.data?.status;
    if (s === 'Analysed' && activeRfpId) {
      navigate(`/app/reports/${activeRfpId}`);
    }
  }, [liveStatus, rfpQuery.data?.status, activeRfpId, navigate]);

  const uploadMutation = useMutation({
    mutationFn: uploadRfp,
    onSuccess: (rfp) => {
      toast.success('Extraction started — review pointers next');
      setActiveRfpId(rfp.id);
      setLiveStatus(rfp.status);
      setProgress(5);
      void queryClient.invalidateQueries({ queryKey: ['rfps'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeRfpId) throw new Error('No RFP');
      if (adding) {
        return createRfpPointer(activeRfpId, draft);
      }
      if (!editingId) throw new Error('Nothing to save');
      return updateRfpPointer(activeRfpId, editingId, draft);
    },
    onSuccess: () => {
      toast.success(adding ? 'Pointer added' : 'Pointer updated');
      setAdding(false);
      setEditingId(null);
      setDraft(emptyDraft());
      void queryClient.invalidateQueries({ queryKey: ['rfp-pointers', activeRfpId] });
      void queryClient.invalidateQueries({ queryKey: ['rfp', activeRfpId] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (pointerId: string) => deleteRfpPointer(activeRfpId!, pointerId),
    onSuccess: () => {
      toast.success('Pointer removed');
      void queryClient.invalidateQueries({ queryKey: ['rfp-pointers', activeRfpId] });
      void queryClient.invalidateQueries({ queryKey: ['rfp', activeRfpId] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const reprocessMutation = useMutation({
    mutationFn: () => reprocessRfpPointers(activeRfpId!),
    onSuccess: () => {
      toast.success('Reprocessing PDF…');
      setLiveStatus('Extracting');
      setProgress(10);
      setAdding(false);
      setEditingId(null);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const confirmMutation = useMutation({
    mutationFn: () => confirmRfpMatch(activeRfpId!),
    onSuccess: () => {
      toast.success('Matching Product 9.0…');
      setLiveStatus('Matching');
      setProgress(50);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const next = e.dataTransfer.files?.[0];
    if (next) setFile(next);
  }, []);

  const startEdit = (p: RfpPointerItem) => {
    setAdding(false);
    setEditingId(p.id);
    setDraft({
      title: p.title,
      description: p.description || '',
      originalClause: p.originalClause || '',
    });
  };

  const startAdd = () => {
    setEditingId(null);
    setAdding(true);
    setDraft(emptyDraft());
  };

  const cancelEdit = () => {
    setAdding(false);
    setEditingId(null);
    setDraft(emptyDraft());
  };

  const stageIndex = useMemo(() => {
    if (!status || status === 'Failed') return -1;
    const idx = STAGES.findIndex((s) => s.key === status);
    return idx >= 0 ? idx : status === 'Decomposing' ? 1 : 2;
  }, [status]);

  if (!hasPermission('rfps:create') && !activeRfpId) {
    return (
      <div className="rounded-xl border border-line bg-panel shadow-panel">
        <EmptyState
          icon={Lock}
          title="Upload not available for your role"
          description="Ask an administrator to grant RFP upload access. You can still review existing assessments."
          action={
            <Button asChild variant="outline">
              <Link to="/app/assessments">View assessments</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const failed = status === 'Failed';
  const matching = status === 'Matching' || status === 'Extracting';
  const pointers = pointersQuery.data || [];
  const pagedPointers = useMemo(
    () => paginateItems(pointers, pointerPage, DEFAULT_PAGE_SIZE),
    [pointers, pointerPage]
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={
          reviewMode
            ? 'Step 2 · Review pointers'
            : matching
              ? 'Step 3 · Match'
              : 'Step 1 · Upload'
        }
        title={
          reviewMode
            ? 'Review extracted pointers'
            : matching
              ? 'Matching Product 9.0'
              : 'Analyse a new RFP'
        }
        description={
          reviewMode
            ? 'Edit, add, or remove requirements before matching against the live Product 9.0 context.'
            : 'Upload extracts requirement pointers for review, then confirm to run matching and the cumulative report.'
        }
      />

      {!activeRfpId ? (
        <div className="stagger grid gap-6 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={cn(
                'group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed bg-panel/95 px-6 py-16 text-center shadow-panel backdrop-blur-sm transition duration-300',
                dragOver
                  ? 'border-signal bg-signal-soft/50 shadow-lift'
                  : 'border-line hover:-translate-y-0.5 hover:border-signal/50 hover:shadow-lift'
              )}
            >
              <input
                type="file"
                className="sr-only"
                accept={ACCEPT}
                onChange={(e) => {
                  const next = e.target.files?.[0];
                  if (next) setFile(next);
                  e.target.value = '';
                }}
              />
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-ink to-ink-2 text-white shadow-sm transition-transform group-hover:-translate-y-0.5">
                <FileUp className="h-6 w-6" />
              </span>
              <span className="mt-5 font-display text-xl font-semibold tracking-tight text-text">
                Drop the RFP here, or click to browse
              </span>
              <span className="mt-2 max-w-sm text-sm text-mute">
                We extract requirement pointers first so you can review before matching.
              </span>
              <span className="mt-4 flex flex-wrap justify-center gap-1.5">
                {FORMATS.map((f) => (
                  <span
                    key={f}
                    className="rounded-md border border-line bg-paper/80 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-mute"
                  >
                    {f}
                  </span>
                ))}
              </span>
            </label>

            {file ? (
              <div className="animate-rise flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-panel/95 px-5 py-4 shadow-panel backdrop-blur-sm">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-signal-soft text-signal-ink">
                  <FileText className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-text">{file.name}</div>
                  <div className="font-mono text-xs text-mute">
                    {(file.size / 1024).toFixed(1)} KB
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setFile(null)}
                  aria-label="Remove file"
                  disabled={uploadMutation.isPending}
                >
                  <X className="h-4 w-4" />
                </Button>
                <Button
                  disabled={uploadMutation.isPending}
                  onClick={() => uploadMutation.mutate(file)}
                >
                  {uploadMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Starting…
                    </>
                  ) : (
                    'Extract pointers'
                  )}
                </Button>
              </div>
            ) : null}
          </div>

          <aside className="h-fit rounded-2xl border border-line bg-panel/95 p-5 shadow-panel backdrop-blur-sm">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
              What happens next
            </div>
            <ol className="mt-4 space-y-3.5 text-sm">
              {[
                'Pointers extracted from the RFP',
                'You review / edit / add pointers',
                'Confirm → match Product 9.0',
                'Cumulative intelligence report',
              ].map((t, i) => (
                <li key={t} className="flex gap-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-signal-soft font-mono text-[11px] font-semibold text-signal-ink">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 leading-snug text-text">{t}</span>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      ) : reviewMode ? (
        <section className="space-y-4">
          <div className="animate-rise flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-panel/95 p-5 shadow-panel backdrop-blur-sm">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-xl font-semibold tracking-tight">
                  {rfpQuery.data?.title || 'RFP pointers'}
                </h2>
                <StatusBadge status="ReviewPending" />
              </div>
              <p className="mt-1.5 text-sm text-mute">
                {pointers.length} pointer{pointers.length === 1 ? '' : 's'} ready for review
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={reprocessMutation.isPending}
                onClick={() => reprocessMutation.mutate()}
              >
                {reprocessMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Reprocess PDF
              </Button>
              <Button variant="outline" onClick={startAdd} disabled={adding}>
                <Plus className="h-4 w-4" />
                Add pointer
              </Button>
              <Button
                disabled={
                  confirmMutation.isPending ||
                  pointers.length === 0 ||
                  adding ||
                  Boolean(editingId)
                }
                onClick={() => confirmMutation.mutate()}
              >
                {confirmMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Confirm & match
              </Button>
            </div>
          </div>

          {(adding || editingId) && (
            <div className="animate-rise rounded-2xl border border-signal/35 bg-panel/95 p-5 shadow-panel backdrop-blur-sm">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
                {adding ? 'New pointer' : 'Edit pointer'}
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <label className="block text-sm md:col-span-2">
                  <span className="font-medium text-mute">Title</span>
                  <input
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-panel px-3.5 text-sm shadow-sm outline-none transition hover:border-ink/20 focus:border-signal focus:ring-2 focus:ring-signal/20"
                    value={draft.title}
                    onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                  />
                </label>
                <label className="block text-sm md:col-span-2">
                  <span className="font-medium text-mute">About / description</span>
                  <textarea
                    className="mt-1.5 min-h-[88px] w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-sm shadow-sm outline-none transition hover:border-ink/20 focus:border-signal focus:ring-2 focus:ring-signal/20"
                    value={draft.description}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, description: e.target.value }))
                    }
                  />
                </label>
                <label className="block text-sm md:col-span-2">
                  <span className="font-medium text-mute">Original clause (optional)</span>
                  <textarea
                    className="mt-1.5 min-h-[64px] w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-sm shadow-sm outline-none transition hover:border-ink/20 focus:border-signal focus:ring-2 focus:ring-signal/20"
                    value={draft.originalClause}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, originalClause: e.target.value }))
                    }
                  />
                </label>
              </div>
              <div className="mt-4 flex gap-2">
                <Button
                  disabled={!draft.title.trim() || saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  {saveMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : null}
                  Save
                </Button>
                <Button variant="outline" onClick={cancelEdit}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <div className="animate-rise overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-panel backdrop-blur-sm">
            {pointersQuery.isLoading ? (
              <div className="p-10 text-center text-mute">
                <Loader2 className="mx-auto h-5 w-5 animate-spin text-signal" />
                <p className="mt-3 text-sm">Loading pointers…</p>
              </div>
            ) : pointers.length === 0 ? (
              <div className="p-10 text-center">
                <p className="font-display text-lg font-semibold text-text">No pointers yet</p>
                <p className="mt-1 text-sm text-mute">Add one manually or reprocess the PDF.</p>
              </div>
            ) : (
              <>
                <div className="divide-y divide-line-soft">
                  {pagedPointers.items.map((p) => (
                    <article key={p.id} className="px-5 py-4 transition-colors hover:bg-signal-soft/25">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-mute">
                            {p.pointerKey}
                          </div>
                          <h3 className="mt-1 font-medium text-text">{p.title}</h3>
                          {p.description &&
                          p.description.trim().toLowerCase() !==
                            p.title.trim().toLowerCase() &&
                          !p.description
                            .trim()
                            .toLowerCase()
                            .startsWith(p.title.trim().toLowerCase().replace(/…$/, '')) ? (
                            <p className="mt-1 whitespace-pre-wrap text-sm text-mute">
                              {p.description}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Edit"
                            onClick={() => startEdit(p)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Delete"
                            disabled={deleteMutation.isPending}
                            onClick={() => deleteMutation.mutate(p.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                <Pagination
                  page={pagedPointers.page}
                  total={pagedPointers.total}
                  limit={pagedPointers.limit}
                  totalPages={pagedPointers.totalPages}
                  onPageChange={setPointerPage}
                />
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="animate-rise rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              {!failed && status !== 'Analysed' ? (
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-signal-soft">
                  <Loader2 className="h-5 w-5 animate-spin text-signal" />
                </span>
              ) : null}
              <div>
                <h2 className="font-display text-xl font-semibold tracking-tight">
                  {rfpQuery.data?.title || 'Processing RFP'}
                </h2>
                <p className={cn('mt-1 text-sm', failed ? 'text-bad' : 'text-mute')}>
                  {failed
                    ? rfpQuery.data?.processingError || 'Processing failed'
                    : status === 'Matching'
                      ? 'Matching reviewed pointers to Product 9.0'
                      : 'Extracting requirement pointers from the document'}
                </p>
              </div>
            </div>
            {status ? <StatusBadge status={status} /> : null}
          </div>

          <div className="mt-6 h-2 overflow-hidden rounded-full bg-grey-soft">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-500',
                failed ? 'bg-bad' : 'bg-gradient-to-r from-signal to-signal-ink'
              )}
              style={{ width: `${Math.max(progress, status === 'Analysed' ? 100 : 8)}%` }}
            />
          </div>

          <ol className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {STAGES.map((stage, idx) => {
              const done = stageIndex > idx || status === 'Analysed';
              const current = stageIndex === idx && status !== 'Analysed';
              return (
                <li
                  key={stage.key}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border px-3 py-3 text-sm transition-colors',
                    done && 'border-ok/30 bg-ok-soft text-ok',
                    current && 'border-signal/40 bg-signal-soft font-medium text-signal-ink shadow-sm',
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
                  {stage.label}
                </li>
              );
            })}
          </ol>

          {failed ? (
            <div className="mt-6 flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setActiveRfpId(undefined);
                  setLiveStatus(undefined);
                  setProgress(0);
                  setFile(null);
                  navigate('/app/upload', { replace: true });
                }}
              >
                Upload another file
              </Button>
              <Button asChild variant="outline">
                <Link to="/app/assessments">Back to assessments</Link>
              </Button>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
