import { FormEvent, useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bell, Globe2, KeyRound } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input, Select } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { LoadingRows, PageHeader } from '../../components/forge';
import { getErrorMessage } from '../../contexts/AuthContext';
import { cn } from '../../lib/utils';
import {
  changeMyPassword,
  getMyPreferences,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  updateMyPreferences,
  type UserPreferences,
} from '../../services/workspace.service';

const tabs = [
  { key: 'General', icon: Globe2 },
  { key: 'Notifications', icon: Bell },
  { key: 'Security', icon: KeyRound },
] as const;

type Tab = (typeof tabs)[number]['key'];

export function WorkspaceSettingsPage() {
  const [tab, setTab] = useState<Tab>('General');
  const queryClient = useQueryClient();

  const prefsQuery = useQuery({
    queryKey: ['my-preferences'],
    queryFn: getMyPreferences,
  });

  const notifQuery = useQuery({
    queryKey: ['my-notifications'],
    queryFn: () => listNotifications(1, 30),
    enabled: tab === 'Notifications',
  });

  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  useEffect(() => {
    if (prefsQuery.data) setPrefs(prefsQuery.data);
  }, [prefsQuery.data]);

  const saveMut = useMutation({
    mutationFn: (payload: Partial<UserPreferences>) => updateMyPreferences(payload),
    onSuccess: (data) => {
      setPrefs(data);
      void queryClient.invalidateQueries({ queryKey: ['my-preferences'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] });
      toast.success('Preferences saved');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const passwordMut = useMutation({
    mutationFn: () => changeMyPassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password changed');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!prefs) {
    return <LoadingRows />;
  }

  function patch<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    setPrefs((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function onSave(e: FormEvent) {
    e.preventDefault();
    if (!prefs) return;
    saveMut.mutate({
      language: prefs.language,
      timezone: prefs.timezone,
      dateFormat: prefs.dateFormat,
      notificationPreferences: prefs.notificationPreferences,
    });
  }

  const notif = prefs.notificationPreferences;
  const setNotif = (key: keyof typeof notif, v: boolean) =>
    patch('notificationPreferences', { ...notif, [key]: v });

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Account"
        title="Settings"
        description="Regional preferences, notifications and account security."
      />

      <div className="grid gap-6 md:grid-cols-[200px_1fr]">
        <nav
          className="flex gap-1 overflow-x-auto rounded-2xl border border-line/70 bg-paper/60 p-1 md:flex-col"
          aria-label="Settings sections"
        >
          {tabs.map(({ key, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-all',
                tab === key
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-mute hover:bg-panel hover:text-text'
              )}
            >
              <Icon className="h-4 w-4" />
              {key}
            </button>
          ))}
        </nav>

        <form
          onSubmit={onSave}
          className="min-w-0 space-y-5 rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm"
        >
          {tab === 'General' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Language">
                <Select
                  className="w-full"
                  value={prefs.language}
                  onChange={(e) => patch('language', e.target.value)}
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                  <option value="hinglish">Hinglish</option>
                </Select>
              </Field>
              <Field label="Time zone">
                <Input value={prefs.timezone} onChange={(e) => patch('timezone', e.target.value)} />
              </Field>
              <Field label="Date format">
                <Input
                  value={prefs.dateFormat}
                  onChange={(e) => patch('dateFormat', e.target.value)}
                />
              </Field>
            </div>
          ) : null}

          {tab === 'Notifications' ? (
            <div className="space-y-5">
              <div className="space-y-2">
                <Toggle
                  label="RFP analysis complete"
                  checked={notif.rfpAnalysis}
                  onChange={(v) => setNotif('rfpAnalysis', v)}
                />
                <Toggle
                  label="Compliance reassessment"
                  checked={notif.complianceReassessment}
                  onChange={(v) => setNotif('complianceReassessment', v)}
                />
                <Toggle
                  label="Document processing"
                  checked={notif.documentProcessing}
                  onChange={(v) => setNotif('documentProcessing', v)}
                />
                <Toggle
                  label="Security events"
                  checked={notif.securityEvents}
                  onChange={(v) => setNotif('securityEvents', v)}
                />
              </div>
              <div className="rounded-lg border border-line-soft">
                <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
                  <h3 className="text-sm font-semibold">In-app notifications</h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await markAllNotificationsRead();
                      void queryClient.invalidateQueries({ queryKey: ['my-notifications'] });
                    }}
                  >
                    Mark all read
                  </Button>
                </div>
                <div className="max-h-64 divide-y divide-line-soft overflow-y-auto">
                  {(notifQuery.data?.items || []).length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-mute">No notifications yet.</p>
                  ) : (
                    notifQuery.data?.items.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className="flex w-full gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-paper"
                        onClick={async () => {
                          await markNotificationRead(n.id);
                          void queryClient.invalidateQueries({ queryKey: ['my-notifications'] });
                        }}
                      >
                        <span
                          className={cn(
                            'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                            n.isRead ? 'bg-line' : 'bg-signal'
                          )}
                        />
                        <span>
                          <span className="block font-medium">{n.title}</span>
                          <span className="block text-mute">{n.body}</span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {tab === 'Security' ? (
            <div className="max-w-md space-y-4">
              <Field label="Current password">
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </Field>
              <Field label="New password">
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
              <Field label="Confirm new password">
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>
              <p className="text-xs text-mute">
                At least 8 characters with upper-case, lower-case and numeric characters.
              </p>
              <Button
                type="button"
                disabled={
                  passwordMut.isPending ||
                  !currentPassword ||
                  newPassword.length < 10 ||
                  newPassword !== confirmPassword
                }
                onClick={() => passwordMut.mutate()}
              >
                {passwordMut.isPending ? 'Updating…' : 'Change password'}
              </Button>
            </div>
          ) : (
            <div className="border-t border-line-soft pt-5">
              <Button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? 'Saving…' : 'Save settings'}
              </Button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line-soft bg-paper/40 px-4 py-3 text-sm transition-colors hover:bg-paper">
      <span className="font-medium text-text">{label}</span>
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden
        className="relative h-5 w-9 shrink-0 rounded-full bg-line transition-colors peer-checked:bg-signal peer-focus-visible:ring-2 peer-focus-visible:ring-signal/40 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-4"
      />
    </label>
  );
}
