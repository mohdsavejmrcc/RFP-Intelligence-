import { FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ScrollText } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { getErrorMessage, useAuth } from '../contexts/AuthContext';
import * as authService from '../services/auth.service';
import { fetchAiConfig, fetchAuditLogs, updateAiConfig } from '../services/admin.service';
import { DEFAULT_PAGE_SIZE, Pagination } from '../components/Pagination';
import { EmptyState, LoadingRows, PageHeader, TableShell } from '../components/forge';

export function SettingsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [auditPage, setAuditPage] = useState(1);
  const [passwords, setPasswords] = useState({
    currentPassword: '',
    newPassword: '',
  });

  const aiQuery = useQuery({
    queryKey: ['ai-config'],
    queryFn: fetchAiConfig,
    enabled: hasPermission('ai_config:manage'),
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs', auditPage],
    queryFn: () => fetchAuditLogs(auditPage, DEFAULT_PAGE_SIZE),
    enabled: hasPermission('audit:read'),
  });

  const [aiForm, setAiForm] = useState({
    ollamaBaseUrl: '',
    llmModel: '',
    embeddingModel: '',
    chunkSize: 800,
    chunkOverlap: 120,
    topK: 8,
    similarityThreshold: 0.55,
    temperature: 0.1,
    maxTokens: 2048,
    contextWindow: 8192,
  });

  useEffect(() => {
    if (aiQuery.data) {
      setAiForm({
        ollamaBaseUrl: aiQuery.data.ollamaBaseUrl,
        llmModel: aiQuery.data.llmModel,
        embeddingModel: aiQuery.data.embeddingModel,
        chunkSize: aiQuery.data.chunkSize,
        chunkOverlap: aiQuery.data.chunkOverlap,
        topK: aiQuery.data.topK,
        similarityThreshold: aiQuery.data.similarityThreshold,
        temperature: aiQuery.data.temperature,
        maxTokens: aiQuery.data.maxTokens,
        contextWindow: aiQuery.data.contextWindow,
      });
    }
  }, [aiQuery.data]);

  const aiMutation = useMutation({
    mutationFn: updateAiConfig,
    onSuccess: () => {
      toast.success('AI configuration saved');
      void queryClient.invalidateQueries({ queryKey: ['ai-config'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  async function onChangePassword(e: FormEvent) {
    e.preventDefault();
    try {
      await authService.changePassword(passwords.currentPassword, passwords.newPassword);
      toast.success('Password changed. Please sign in again.');
      setPasswords({ currentPassword: '', newPassword: '' });
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  }

  const auditMeta = auditQuery.data?.meta;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Settings"
        description="Account security, local AI model configuration and the audit trail."
      />

      <div className="grid gap-6 xl:grid-cols-[360px_1fr]">
        <TableShell title="Change password" hint="Updates your credentials" className="h-fit">
          <form className="space-y-4 p-5" onSubmit={onChangePassword}>
            <div className="space-y-2">
              <Label htmlFor="currentPassword">Current password</Label>
              <Input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                value={passwords.currentPassword}
                onChange={(e) => setPasswords((p) => ({ ...p, currentPassword: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="newPassword">New password</Label>
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                value={passwords.newPassword}
                onChange={(e) => setPasswords((p) => ({ ...p, newPassword: e.target.value }))}
                required
              />
            </div>
            <Button type="submit">Update password</Button>
          </form>
        </TableShell>

        <TableShell
          title="AI model configuration"
          hint={
            hasPermission('ai_config:manage')
              ? 'Local Ollama endpoint and retrieval parameters'
              : 'Only Super Admin can modify model settings'
          }
        >
          {!hasPermission('ai_config:manage') ? (
            <p className="px-5 py-6 text-sm text-mute">
              Ask a Super Admin if endpoints or models need updating.
            </p>
          ) : aiQuery.isLoading ? (
            <LoadingRows rows={3} />
          ) : (
            <form
              className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                aiMutation.mutate(aiForm);
              }}
            >
              {(
                [
                  ['ollamaBaseUrl', 'Ollama URL'],
                  ['llmModel', 'LLM model'],
                  ['embeddingModel', 'Embedding model'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="space-y-2 sm:col-span-2 lg:col-span-3">
                  <Label htmlFor={key}>{label}</Label>
                  <Input
                    id={key}
                    className="font-mono text-xs"
                    value={aiForm[key]}
                    onChange={(e) => setAiForm((f) => ({ ...f, [key]: e.target.value }))}
                  />
                </div>
              ))}
              {(
                [
                  ['chunkSize', 'Chunk size'],
                  ['chunkOverlap', 'Chunk overlap'],
                  ['topK', 'Top K'],
                  ['similarityThreshold', 'Similarity threshold'],
                  ['temperature', 'Temperature'],
                  ['maxTokens', 'Max tokens'],
                  ['contextWindow', 'Context window'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="space-y-2">
                  <Label htmlFor={key}>{label}</Label>
                  <Input
                    id={key}
                    type="number"
                    step="any"
                    className="font-mono"
                    value={aiForm[key]}
                    onChange={(e) => setAiForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
                  />
                </div>
              ))}
              <div className="sm:col-span-2 lg:col-span-3">
                <Button disabled={aiMutation.isPending} type="submit">
                  {aiMutation.isPending ? 'Saving…' : 'Save AI settings'}
                </Button>
              </div>
            </form>
          )}
        </TableShell>
      </div>

      {hasPermission('audit:read') ? (
        <TableShell
          title="Audit log"
          hint="Security and admin events"
          footer={
            auditMeta ? (
              <Pagination
                page={auditMeta.page || auditPage}
                total={auditMeta.total}
                limit={auditMeta.limit || DEFAULT_PAGE_SIZE}
                totalPages={auditMeta.totalPages}
                onPageChange={setAuditPage}
                dense
              />
            ) : null
          }
        >
          {auditQuery.isLoading ? (
            <LoadingRows />
          ) : (auditQuery.data?.items || []).length === 0 ? (
            <EmptyState icon={ScrollText} title="No audit events yet" />
          ) : (
            <ul className="divide-y divide-line-soft">
              {auditQuery.data?.items.map((log) => (
                <li key={log.id} className="flex items-start justify-between gap-4 px-5 py-3">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold">{log.action}</div>
                    <div className="truncate text-xs text-mute">
                      {log.actorEmail || 'system'} · {log.resourceType}
                    </div>
                  </div>
                  <time className="whitespace-nowrap font-mono text-[11px] text-mute">
                    {new Date(log.createdAt).toLocaleString()}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </TableShell>
      ) : null}
    </div>
  );
}
