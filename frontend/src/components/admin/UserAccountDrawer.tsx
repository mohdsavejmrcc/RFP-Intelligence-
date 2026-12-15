import type { FormEvent, ReactNode } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { Button } from '../ui/button';
import { Input, Select } from '../ui/input';
import { Label } from '../ui/label';
import { initials, roleLabels } from '../forge';
import type { RoleName, User } from '../../types';
import { cn } from '../../lib/utils';

type DrawerMode = 'create' | 'edit';

export function UserAccountDrawer({
  open,
  mode,
  user,
  saving,
  deleting,
  createRoleOptions,
  editRoleOptions,
  isSelf,
  form,
  onFormChange,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  mode: DrawerMode;
  user: User | null;
  saving: boolean;
  deleting: boolean;
  createRoleOptions: RoleName[];
  editRoleOptions: RoleName[];
  isSelf: boolean;
  form: {
    name: string;
    email: string;
    password: string;
    role: RoleName;
    isActive: boolean;
  };
  onFormChange: (patch: Partial<typeof form>) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  onDelete?: () => void;
}) {
  if (!open) return null;

  const title = mode === 'create' ? 'New user' : 'Edit user';
  const subtitle =
    mode === 'create'
      ? 'Pre-register for Tenneo SSO.'
      : (user?.email ?? '');

  const usesSso = mode === 'edit' && user?.authProvider !== 'local';

  const roleOptions =
    mode === 'create'
      ? createRoleOptions
      : editRoleOptions.length
        ? editRoleOptions
        : [form.role];

  const displayName = mode === 'edit' && user ? user.name : form.name || 'New account';

  return (
  <>
    <button
      type="button"
      aria-label="Close panel"
      className="fixed inset-0 z-40 bg-ink/35 backdrop-blur-[2px]"
      onClick={onClose}
    />
    <aside
      className={cn(
        'fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col',
        'border-l border-line bg-panel shadow-2xl animate-rise'
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-drawer-title"
    >
      <div className="border-b border-line-soft bg-gradient-to-b from-paper/80 to-panel px-6 py-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-signal-soft font-mono text-sm font-bold text-signal-ink">
              {initials(displayName)}
            </span>
            <div className="min-w-0">
              <h2 id="user-drawer-title" className="font-display text-xl font-semibold tracking-tight text-text">
                {title}
              </h2>
              <p className="mt-0.5 truncate text-sm text-mute">{subtitle}</p>
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
          <FormSection title="Profile">
            <Field label="Full name" htmlFor="drawer-name">
              <Input
                id="drawer-name"
                value={form.name}
                onChange={(e) => onFormChange({ name: e.target.value })}
                placeholder="Jane Smith"
                required
                autoFocus
              />
            </Field>
            <Field label="Email" htmlFor="drawer-email">
              <Input
                id="drawer-email"
                type="email"
                value={form.email}
                onChange={(e) => onFormChange({ email: e.target.value })}
                placeholder="name@company.com"
                required
                disabled={mode === 'edit'}
                readOnly={mode === 'edit'}
                className={mode === 'edit' ? 'bg-grey-soft/60' : undefined}
              />
            </Field>
          </FormSection>

          <FormSection title="Access">
            <Field label="Role" htmlFor="drawer-role">
              <Select
                id="drawer-role"
                className="w-full"
                value={form.role}
                disabled={mode === 'edit' && editRoleOptions.length === 0}
                onChange={(e) => onFormChange({ role: e.target.value as RoleName })}
              >
                {roleOptions.map((role) => (
                  <option key={role} value={role}>
                    {roleLabels[role] ?? role}
                  </option>
                ))}
              </Select>
            </Field>

            {mode === 'edit' ? (
              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-grey-soft/30 px-4 py-3.5">
                <div>
                  <p className="text-sm font-medium text-text">Active account</p>
                  <p className="mt-0.5 text-xs text-mute">
                    {isSelf
                      ? 'You cannot deactivate your own account'
                      : 'Inactive users cannot sign in'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.isActive}
                  disabled={isSelf}
                  onClick={() => onFormChange({ isActive: !form.isActive })}
                  className={cn(
                    'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                    form.isActive ? 'bg-signal' : 'bg-line',
                    isSelf && 'cursor-not-allowed opacity-50'
                  )}
                >
                  <span
                    className={cn(
                      'absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform',
                      form.isActive && 'translate-x-5'
                    )}
                  />
                </button>
              </div>
            ) : null}
          </FormSection>

          {mode === 'create' ? (
            <div className="flex gap-3 rounded-xl border border-signal/20 bg-signal-soft/40 px-4 py-3.5">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-signal-ink" aria-hidden />
              <div className="text-sm leading-relaxed text-text">
                <p className="font-medium">Tenneo SSO sign-in</p>
                <p className="mt-1 text-mute">
                  No password here. After you create this user, they open the app and use{' '}
                  <span className="font-medium text-text">Continue with Tenneo SSO</span> with the
                  same email.
                </p>
              </div>
            </div>
          ) : null}

          {mode === 'edit' && usesSso ? (
            <div className="flex gap-3 rounded-xl border border-line bg-grey-soft/30 px-4 py-3.5">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-mute" aria-hidden />
              <p className="text-sm text-mute">
                This account signs in with <span className="font-medium text-text">Tenneo SSO</span>
                . Password is managed by Trust Fence, not in this app.
              </p>
            </div>
          ) : null}

          {mode === 'edit' && !usesSso ? (
            <FormSection title="Security" hint="Leave blank to keep the current password.">
              <Field label="New password" htmlFor="drawer-password">
                <Input
                  id="drawer-password"
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => onFormChange({ password: e.target.value })}
                  placeholder="Optional"
                />
              </Field>
              {user?.lastLoginAt ? (
                <p className="text-xs text-mute">
                  Last login {new Date(user.lastLoginAt).toLocaleString()}
                </p>
              ) : null}
            </FormSection>
          ) : null}

          {mode === 'edit' && usesSso && user?.lastLoginAt ? (
            <p className="text-xs text-mute">
              Last login {new Date(user.lastLoginAt).toLocaleString()}
            </p>
          ) : null}
        </div>

        <div className="border-t border-line-soft bg-paper/50 px-6 py-4">
          <div className="flex flex-col gap-2">
            <Button type="submit" className="w-full" disabled={saving}>
              {saving
                ? 'Saving…'
                : mode === 'create'
                  ? 'Invite user'
                  : 'Save changes'}
            </Button>
            <Button type="button" variant="outline" className="w-full" onClick={onClose}>
              Cancel
            </Button>
            {mode === 'edit' && onDelete && !isSelf ? (
              <Button
                type="button"
                variant="danger"
                className="w-full"
                disabled={deleting}
                onClick={onDelete}
              >
                {deleting ? 'Deleting…' : 'Delete user'}
              </Button>
            ) : null}
          </div>
        </div>
      </form>
    </aside>
  </>
  );
}

function FormSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
          {title}
        </h3>
        {hint ? <p className="mt-1 text-xs text-mute">{hint}</p> : null}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-medium text-mute">
        {label}
      </Label>
      {children}
    </div>
  );
}