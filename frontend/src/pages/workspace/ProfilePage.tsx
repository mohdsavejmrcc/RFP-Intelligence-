import { FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { getErrorMessage } from '../../contexts/AuthContext';
import { EmptyState, LoadingRows, PageHeader, initials } from '../../components/forge';
import {
  deleteAvatar,
  getMyProfile,
  updateMyProfile,
  uploadAvatar,
} from '../../services/workspace.service';

export function ProfilePage() {
  const queryClient = useQueryClient();
  const profileQuery = useQuery({
    queryKey: ['my-profile'],
    queryFn: getMyProfile,
  });

  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!profileQuery.data) return;
    setName(profileQuery.data.name);
    setDisplayName(profileQuery.data.displayName);
    setJobTitle(profileQuery.data.jobTitle || '');
    setDepartment(profileQuery.data.department || '');
    setDirty(false);
  }, [profileQuery.data]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const saveMut = useMutation({
    mutationFn: () =>
      updateMyProfile({ name, displayName, jobTitle, department }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] });
      setDirty(false);
      toast.success('Profile updated');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const avatarMut = useMutation({
    mutationFn: (file: File) => uploadAvatar(file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
      toast.success('Avatar updated');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (profileQuery.isLoading) {
    return <LoadingRows />;
  }

  if (!profileQuery.data) {
    return (
      <EmptyState
        title="Profile unavailable"
        description="You do not have permission to access this resource."
      />
    );
  }

  const profile = profileQuery.data;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    saveMut.mutate();
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Account"
        title="Profile"
        description="Personal information for your workspace account."
      />

      <div className="stagger grid gap-6 lg:grid-cols-[280px_1fr]">
      <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
        <div className="flex flex-col items-center text-center">
          <div className="grid h-20 w-20 place-items-center rounded-2xl bg-gradient-to-br from-ink to-ink-2 font-mono text-2xl font-semibold text-white shadow-sm">
            {initials(displayName || name)}
          </div>
          <div className="mt-3 font-display text-lg font-semibold tracking-tight">{displayName || name}</div>
          <div className="text-sm text-mute">{profile.email}</div>
          <div className="mt-4 flex gap-2">
            <label className="inline-flex cursor-pointer">
              <span className="inline-flex h-8 items-center rounded-xl bg-signal px-3 text-xs font-medium text-white shadow-sm shadow-signal/25 hover:bg-signal-ink">
                Upload photo
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) avatarMut.mutate(file);
                }}
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await deleteAvatar();
                void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
                toast.success('Avatar removed');
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
          Account
        </h2>
        <dl className="mt-4 space-y-3 text-sm">
          {[
            ['Role', profile.roleLabel],
            ['Workspace', profile.workspace?.name || '—'],
            ['Status', profile.isActive ? 'Active' : 'Inactive'],
            ['Last login', profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : '—'],
            ['Created', new Date(profile.createdAt).toLocaleDateString()],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-mute">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      </div>

      <form
        onSubmit={onSubmit}
        className="h-fit space-y-5 rounded-2xl border border-line bg-panel/95 p-6 shadow-panel backdrop-blur-sm"
      >
        <h2 className="font-display text-lg font-semibold tracking-tight">Personal information</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="name">Full name</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDirty(true);
              }}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="displayName">Display name</Label>
            <Input
              id="displayName"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setDirty(true);
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="jobTitle">Job title</Label>
            <Input
              id="jobTitle"
              value={jobTitle}
              onChange={(e) => {
                setJobTitle(e.target.value);
                setDirty(true);
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="department">Department</Label>
            <Input
              id="department"
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setDirty(true);
              }}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Email</Label>
            <Input value={profile.email} disabled />
            <p className="text-xs text-mute">
              Email changes require administrator verification.
            </p>
          </div>
        </div>
        <div className="flex gap-2 border-t border-line-soft pt-5">
          <Button type="submit" disabled={!dirty || saveMut.isPending}>
            {saveMut.isPending ? 'Saving…' : 'Save changes'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!dirty}
            onClick={() => {
              setName(profile.name);
              setDisplayName(profile.displayName);
              setJobTitle(profile.jobTitle || '');
              setDepartment(profile.department || '');
              setDirty(false);
            }}
          >
            Cancel
          </Button>
        </div>
      </form>
      </div>
    </div>
  );
}
