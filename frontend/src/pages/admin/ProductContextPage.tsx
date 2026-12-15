import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText, FileUp, History, Loader2, RotateCcw, Search } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { getErrorMessage } from '../../contexts/AuthContext';
import { cn } from '../../lib/utils';
import { DEFAULT_PAGE_SIZE, Pagination, paginateItems } from '../../components/Pagination';
import {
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
import {
  getProductCapabilities,
  listProductSourceDocuments,
  listProductVersions,
  processProductDocument,
  restoreProductVersion,
  type ProductCapability,
  type ProductSourceDocument,
  type ProductVersion,
} from '../../services/product.service';

function formatBytes(size?: number) {
  if (!size || size <= 0) return '—';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatWhen(value?: string) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString();
}

export function ProductContextPage() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(1);
  const [docPage, setDocPage] = useState(1);
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [lastFile, setLastFile] = useState('');
  const [replaceMode, setReplaceMode] = useState(false);
  const [restoringId, setRestoringId] = useState('');

  const snapshotQuery = useQuery({
    queryKey: ['product-capabilities', 'live'],
    queryFn: () => getProductCapabilities(),
  });

  const docsQuery = useQuery({
    queryKey: ['product-source-documents'],
    queryFn: listProductSourceDocuments,
  });

  const versionsQuery = useQuery({
    queryKey: ['product-versions'],
    queryFn: listProductVersions,
  });

  const version = snapshotQuery.data?.version || null;
  const capabilities = snapshotQuery.data?.capabilities || [];
  const sourceDocs = docsQuery.data || [];
  const versions = versionsQuery.data || [];

  const refreshContext = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['product-capabilities'] }),
      queryClient.invalidateQueries({ queryKey: ['product-source-documents'] }),
      queryClient.invalidateQueries({ queryKey: ['product-versions'] }),
    ]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return capabilities;
    return capabilities.filter((c) =>
      [c.name, c.moduleName, c.key, c.description].some((v) =>
        v?.toLowerCase().includes(q)
      )
    );
  }, [capabilities, search]);

  const paged = useMemo(
    () => paginateItems(filtered, page, DEFAULT_PAGE_SIZE),
    [filtered, page]
  );

  const pagedDocs = useMemo(
    () => paginateItems(sourceDocs, docPage, DEFAULT_PAGE_SIZE),
    [sourceDocs, docPage]
  );

  const processFile = async (file: File) => {
    setProcessing(true);
    setLastFile(file.name);
    try {
      const snap = await processProductDocument({
        contextVersionId: version?.id || '',
        file,
        replace: replaceMode,
      });
      const live = snap.version?.versionLabel || 'New version';
      const archived = snap.archivedVersion?.versionLabel;
      const junk = snap.junkRemoved ? ` · ${snap.junkRemoved} junk rows filtered` : '';
      toast.success(
        `${live} is live with ${snap.capabilities.length} capabilities (${snap.importedCapabilities ?? 0} from ${file.name})${junk}` +
          (archived ? `. ${archived} archived.` : '')
      );
      await refreshContext();
      setPage(1);
      setDocPage(1);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setProcessing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const runRestore = async (v: ProductVersion) => {
    setRestoringId(v.id);
    try {
      await restoreProductVersion(v.id);
      toast.success(`${v.versionLabel} restored as live context`);
      await refreshContext();
      setPage(1);
      setDocPage(1);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setRestoringId('');
    }
  };

  const restore = (v: ProductVersion) => {
    toast.message(`Restore ${v.versionLabel} as live context?`, {
      description: `Current live version (${version?.versionLabel || 'none'}) will be archived. Re-run RFP matching afterwards to use it.`,
      duration: 12000,
      action: {
        label: 'Restore',
        onClick: () => {
          void runRestore(v);
        },
      },
      cancel: {
        label: 'Cancel',
        onClick: () => undefined,
      },
    });
  };

  const onFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    void processFile(file);
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Product"
        title="Product 9.0 context"
        description="Manage the live Product 9.0 catalog. Every processed document creates a new context version; the previous one is archived and can be restored."
      />

      <section className="animate-rise rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
        <div className="mb-5">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
            Live context
          </p>
          <p className="mt-1.5 flex flex-wrap items-center gap-2 font-display text-xl font-semibold tracking-tight text-ink">
            {version?.productName || 'Product 9.0'}
            {version?.versionLabel ? (
              <StatusBadge tone="ok" label={version.versionLabel} />
            ) : null}
          </p>
          <p className="mt-1 text-sm text-mute">
            {capabilities.length} capabilities
            {sourceDocs.length ? ` · ${sourceDocs.length} source documents` : ''}
            {lastFile ? ` · last upload: ${lastFile}` : ''}
            {' · '}RFP matching uses this catalog
          </p>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl border border-line bg-paper/80 p-1">
            {[
              { value: false, label: 'Merge' },
              { value: true, label: 'Replace' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={processing}
                onClick={() => setReplaceMode(opt.value)}
                className={cn(
                  'rounded-lg px-3.5 py-1.5 text-sm font-medium transition',
                  replaceMode === opt.value
                    ? 'bg-panel text-ink shadow-sm'
                    : 'text-mute hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-sm text-mute">
            {replaceMode
              ? 'New version contains only this document. Current context is archived.'
              : 'New version = current context + this document. Current context is archived.'}
          </p>
        </div>

        <div
          className={cn(
            'relative flex min-h-52 flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition duration-300',
            dragging
              ? 'border-signal bg-signal-soft/40 shadow-lift'
              : 'border-line bg-paper/70 hover:border-ink/25 hover:bg-paper',
            processing && 'pointer-events-none opacity-70'
          )}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            onFiles(e.dataTransfer.files);
          }}
        >
          {processing ? (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-signal" />
              <p className="mt-3 text-base font-medium text-ink">
                Processing {lastFile || 'document'}…
              </p>
              <p className="mt-1 text-sm text-mute">
                Extracting capabilities and building a new context version
              </p>
            </>
          ) : (
            <>
              <FileUp className="h-8 w-8 text-ink/70" />
              <p className="mt-3 text-base font-medium text-ink">
                Drop PDF, DOCX, PPTX, or TXT
              </p>
              <p className="mt-1 max-w-md text-sm text-mute">
                Each upload creates a new version. Earlier versions stay archived for audit and restore.
              </p>
              <Button
                className="mt-5"
                type="button"
                onClick={() => inputRef.current?.click()}
              >
                Choose document
              </Button>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.docx,.pptx,.txt,application/pdf,text/plain"
            className="sr-only"
            onChange={(e) => onFiles(e.target.files)}
          />
        </div>
      </section>

      <TableShell
        title="Context versions"
        hint="Each processed document creates a new version. Archived versions keep their catalog and can be restored."
      >
        {versionsQuery.isLoading ? (
          <LoadingRows rows={3} />
        ) : !versions.length ? (
          <EmptyState
            icon={History}
            title="No versions yet"
            description="Process a product document to create the first context version."
          />
        ) : (
          <DataTable>
            <thead>
              <tr className="border-b border-line text-left">
                <Th>Version</Th>
                <Th>Status</Th>
                <Th>Source</Th>
                <Th>Capabilities</Th>
                <Th>Created</Th>
                <Th>Archived</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {versions.map((v: ProductVersion) => (
                <tr key={v.id} className={rowClass}>
                  <Td className="font-mono font-medium text-ink">{v.versionLabel}</Td>
                  <Td>
                    <StatusBadge
                      tone={v.status === 'published' ? 'ok' : v.status === 'draft' ? 'warn' : 'grey'}
                      label={v.status === 'published' ? 'Live' : v.status === 'draft' ? 'Draft' : 'Archived'}
                    />
                  </Td>
                  <Td className="max-w-xs text-mute">
                    <span className="break-all">{v.sourceDocumentName || v.notes || '—'}</span>
                  </Td>
                  <Td className="font-mono tabular-nums text-ink">{v.capabilityCount ?? 0}</Td>
                  <Td className="text-mute">{formatWhen(v.createdAt)}</Td>
                  <Td className="text-mute">{v.status === 'archived' ? formatWhen(v.archivedAt) : '—'}</Td>
                  <Td className="text-right">
                    {v.status === 'archived' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={Boolean(restoringId) || processing}
                        onClick={() => void restore(v)}
                      >
                        {restoringId === v.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        Restore
                      </Button>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </TableShell>

      <TableShell
        title="Document history"
        hint="Source files that make up the live context version"
      >
        {docsQuery.isLoading ? (
          <LoadingRows rows={4} />
        ) : !sourceDocs.length ? (
          <EmptyState
            icon={FileText}
            title="No source documents yet"
            description="Upload a product PDF/DOCX above. File name, size, and import counts will appear here."
          />
        ) : (
          <>
            <DataTable>
              <thead>
                <tr className="border-b border-line text-left">
                  <Th>Document</Th>
                  <Th>Type</Th>
                  <Th>Size</Th>
                  <Th>Added</Th>
                  <Th>Capabilities</Th>
                  <Th>Mode</Th>
                </tr>
              </thead>
              <tbody>
                {pagedDocs.items.map((doc: ProductSourceDocument) => (
                  <tr key={doc.id} className={rowClass}>
                    <Td className="font-medium text-ink">
                      <div className="flex items-start gap-2">
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-mute" />
                        <span className="break-all">{doc.originalName}</span>
                      </div>
                    </Td>
                    <Td className="uppercase text-mute">{doc.fileType || '—'}</Td>
                    <Td className="text-mute">{formatBytes(doc.fileSize)}</Td>
                    <Td className="text-mute">{formatWhen(doc.createdAt)}</Td>
                    <Td className="font-mono tabular-nums text-ink">
                      {doc.importedCapabilities}
                    </Td>
                    <Td>
                      <StatusBadge
                        tone={doc.replaceMode ? 'warn' : 'ok'}
                        label={doc.replaceMode ? 'Replace' : 'Merge'}
                      />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <Pagination
              page={pagedDocs.page}
              totalPages={pagedDocs.totalPages}
              total={pagedDocs.total}
              limit={DEFAULT_PAGE_SIZE}
              onPageChange={setDocPage}
            />
          </>
        )}
      </TableShell>

      <TableShell
        title="Capabilities"
        hint="What is currently in the Product 9.0 catalog"
        toolbar={
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <Input
              className="pl-9"
              placeholder="Search capabilities"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        }
      >
        {snapshotQuery.isLoading ? (
          <LoadingRows rows={6} />
        ) : !capabilities.length ? (
          <EmptyState
            title="No capabilities yet"
            description="Upload a product document above to build the live catalog."
          />
        ) : (
          <>
            <DataTable>
              <thead>
                <tr className="border-b border-line text-left">
                  <Th>Capability</Th>
                  <Th>Module</Th>
                  <Th>Status</Th>
                  <Th>Description</Th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((cap: ProductCapability) => (
                  <tr key={cap.id} className={rowClass}>
                    <Td className="font-medium text-ink">{cap.name}</Td>
                    <Td className="text-mute">{cap.moduleName || '—'}</Td>
                    <Td>
                      <StatusBadge status={cap.status} />
                    </Td>
                    <Td className="max-w-md truncate text-mute">
                      {cap.description}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <Pagination
              page={paged.page}
              totalPages={paged.totalPages}
              total={paged.total}
              limit={DEFAULT_PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}
      </TableShell>
    </div>
  );
}
