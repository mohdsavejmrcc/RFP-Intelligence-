import { FormEvent, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Lock, MoreHorizontal, Pencil, Search, Trash2, UserPlus, Users } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import { ConfirmDialog } from '../components/admin/ConfirmDialog';
import { UserAccountDrawer } from '../components/admin/UserAccountDrawer';
import { getErrorMessage, useAuth } from '../contexts/AuthContext';
import {
  createUser,
  deleteUser,
  fetchUsers,
  updateUser,
} from '../services/admin.service';
import { DEFAULT_PAGE_SIZE, Pagination } from '../components/Pagination';
import type { RoleName, User } from '../types';
import {
  assignableRoles,
  canManageTarget,
  ROLE_OPTIONS,
  validatePassword,
} from '../lib/userManagement';
import { cn } from '../lib/utils';
import {
  DataTable,
  EmptyState,
  LoadingRows,
  PageHeader,
  StatusBadge,
  TableShell,
  Td,
  Th,
  initials,
  roleLabels,
} from '../components/forge';

type DrawerState =
  | { mode: 'create' }
  | { mode: 'edit'; user: User }
  | null;

const emptyForm = () => ({
  name: '',
  email: '',
  password: '',
  role: 'client' as RoleName,
  isActive: true,
});

export function UsersPage() {
  const { user: currentUser, hasPermission, hasRole } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [form, setForm] = useState(emptyForm());
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);

  const usersQuery = useQuery({
    queryKey: ['users', search, page, roleFilter, statusFilter],
    queryFn: () =>
      fetchUsers({
        page,
        limit: DEFAULT_PAGE_SIZE,
        search: search || undefined,
        role: roleFilter || undefined,
        isActive: statusFilter || undefined,
      }),
    enabled: hasPermission('users:read'),
  });

  const createMutation = useMutation({
    mutationFn: createUser,
    onSuccess: () => {
      toast.success('User invited', {
        description: 'They can sign in with Tenneo SSO using this email.',
      });
      setDrawer(null);
      setForm(emptyForm());
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Parameters<typeof updateUser>[1] }) =>
      updateUser(id, payload),
    onSuccess: (updated) => {
      toast.success('User updated');
      setDrawer({ mode: 'edit', user: updated });
      setForm({
        name: updated.name,
        email: updated.email,
        password: '',
        role: updated.role,
        isActive: updated.isActive,
      });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteUser,
    onSuccess: () => {
      toast.success('User deleted');
      setDeleteTarget(null);
      setDrawer(null);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const createRoleOptions = useMemo(
    () => assignableRoles(currentUser?.role ?? '', 'create'),
    [currentUser?.role]
  );

  const editUser = drawer?.mode === 'edit' ? drawer.user : null;
  const editRoleOptions = useMemo(
    () =>
      editUser ? assignableRoles(currentUser?.role ?? '', 'edit', editUser.role) : [],
    [currentUser?.role, editUser]
  );

  function openCreate() {
    setDrawer({ mode: 'create' });
    setForm(emptyForm());
  }

  function openEdit(user: User) {
    if (!canManageTarget(currentUser ?? null, user, currentUser?.role ?? '')) {
      toast.error('You cannot edit this account');
      return;
    }
    setDrawer({ mode: 'edit', user });
    setForm({
      name: user.name,
      email: user.email,
      password: '',
      role: user.role,
      isActive: user.isActive,
    });
  }

  function closeDrawer() {
    setDrawer(null);
    setForm(emptyForm());
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!drawer) return;

    if (!form.name.trim() || form.name.trim().length < 2) {
      toast.error('Name must be at least 2 characters');
      return;
    }

    if (drawer.mode === 'create') {
      if (!form.email.trim() || !form.email.includes('@')) {
        toast.error('Enter a valid email');
        return;
      }
      createMutation.mutate({
        name: form.name.trim(),
        email: form.email.trim(),
        role: form.role,
      });
      return;
    }

    const payload: Parameters<typeof updateUser>[1] = {
      name: form.name.trim(),
      role: form.role,
      isActive: form.isActive,
    };
    const nextPassword = form.password.trim();
    if (nextPassword) {
      const passwordError = validatePassword(nextPassword);
      if (passwordError) {
        toast.error(passwordError);
        return;
      }
      payload.password = nextPassword;
    }
    updateMutation.mutate({ id: drawer.user.id, payload });
  }

  function requestDelete(user: User) {
    if (user.id === currentUser?.id) {
      toast.error('You cannot delete your own account');
      return;
    }
    setDeleteTarget(user);
  }

  if (!hasPermission('users:read')) {
    return <EmptyState icon={Lock} title="Access denied" description="You cannot view users." />;
  }

  const canManage = hasPermission('users:manage');
  const users = usersQuery.data?.data || [];
  const meta = usersQuery.data?.meta;
  const selectedId = editUser?.id;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Users"
        description="Manage platform accounts, roles, and access."
        actions={
          canManage ? (
            <Button type="button" onClick={openCreate}>
              <UserPlus className="h-4 w-4" />
              New user
            </Button>
          ) : undefined
        }
      />

      <TableShell
        title="Team directory"
        hint={
          meta
            ? `${meta.total} account${meta.total === 1 ? '' : 's'}`
            : 'Accounts on this platform'
        }
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
              <Input
                placeholder="Search name or email…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="w-56 pl-9"
              />
            </div>
            <Select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="w-[9.5rem]"
              aria-label="Filter by role"
            >
              <option value="">All roles</option>
              {ROLE_OPTIONS.map((role) => (
                <option key={role} value={role}>
                  {roleLabels[role] ?? role}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as '' | 'true' | 'false');
                setPage(1);
              }}
              className="w-[8.5rem]"
              aria-label="Filter by status"
            >
              <option value="">All status</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </Select>
          </div>
        }
        footer={
          meta ? (
            <Pagination
              page={meta.page || page}
              total={meta.total}
              limit={meta.limit || DEFAULT_PAGE_SIZE}
              totalPages={meta.totalPages}
              onPageChange={setPage}
              dense
            />
          ) : null
        }
      >
        {usersQuery.isLoading ? (
          <LoadingRows />
        ) : usersQuery.isError ? (
          <p className="px-5 py-8 text-center text-sm text-bad">Failed to load users.</p>
        ) : users.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No users found"
            description="Try another search or filter, or add a new user."
          />
        ) : (
          <DataTable>
            <thead>
              <tr>
                <Th>Member</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                {canManage ? <Th className="w-28 text-right"> </Th> : null}
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const manageable =
                  canManage &&
                  canManageTarget(currentUser ?? null, user, currentUser?.role ?? '');
                const isSelf = user.id === currentUser?.id;
                const selected = selectedId === user.id;

                return (
                  <tr
                    key={user.id}
                    className={cn(
                      'transition-colors',
                      '[&:last-child>td]:border-b-0',
                      selected
                        ? 'bg-signal-soft/50'
                        : manageable
                          ? 'cursor-pointer hover:bg-signal-soft/30'
                          : 'hover:bg-grey-soft/40'
                    )}
                    onClick={() => {
                      if (manageable) openEdit(user);
                    }}
                  >
                    <Td>
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            'grid h-9 w-9 shrink-0 place-items-center rounded-lg font-mono text-xs font-semibold',
                            selected
                              ? 'bg-signal text-white'
                              : 'bg-grey-soft text-ink'
                          )}
                        >
                          {initials(user.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="truncate font-medium text-text">{user.name}</span>
                            {isSelf ? (
                              <span className="rounded-md bg-signal-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-signal-ink">
                                You
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate text-xs text-mute">{user.email}</p>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      <span className="inline-flex rounded-lg border border-line bg-paper/80 px-2.5 py-1 text-xs font-medium text-text">
                        {roleLabels[user.role] ?? user.role}
                      </span>
                    </Td>
                    <Td>
                      <StatusBadge
                        label={user.isActive ? 'Active' : 'Inactive'}
                        tone={user.isActive ? 'ok' : 'grey'}
                      />
                    </Td>
                    {canManage ? (
                      <Td className="text-right">
                        <div
                          className="inline-flex items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={!manageable}
                            aria-label={`Edit ${user.name}`}
                            onClick={() => openEdit(user)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={!manageable || isSelf}
                            aria-label={`Delete ${user.name}`}
                            className="text-bad hover:bg-bad/10 hover:text-bad"
                            onClick={() => requestDelete(user)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                          {!manageable ? (
                            <MoreHorizontal className="ml-1 h-4 w-4 text-mute/40" aria-hidden />
                          ) : null}
                        </div>
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
      </TableShell>

      {canManage && drawer ? (
        <UserAccountDrawer
          open
          mode={drawer.mode}
          user={drawer.mode === 'edit' ? drawer.user : null}
          saving={createMutation.isPending || updateMutation.isPending}
          deleting={deleteMutation.isPending}
          createRoleOptions={createRoleOptions}
          editRoleOptions={editRoleOptions}
          isSelf={drawer.mode === 'edit' && drawer.user.id === currentUser?.id}
          form={form}
          onFormChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
          onClose={closeDrawer}
          onSubmit={onSubmit}
          onDelete={
            drawer.mode === 'edit' && drawer.user.id !== currentUser?.id
              ? () => requestDelete(drawer.user)
              : undefined
          }
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete user?"
        description={
          deleteTarget ? (
            <>
              <span className="font-medium text-text">{deleteTarget.name}</span> (
              {deleteTarget.email}) will be permanently removed. This cannot be undone.
            </>
          ) : null
        }
        confirmLabel="Delete"
        destructive
        loading={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />

      {canManage && !hasRole('super_admin') ? (
        <p className="text-center text-xs text-mute">
          As Admin, you can manage Client, Manager, and Viewer accounts only.
        </p>
      ) : null}
    </div>
  );
}