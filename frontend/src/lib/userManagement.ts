import type { RoleName, User } from '../types';

export const ROLE_OPTIONS: RoleName[] = [
  'super_admin',
  'admin',
  'manager',
  'client',
  'viewer',
];

export function validatePassword(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter';
  if (!/[0-9]/.test(password)) return 'Password must include a number';
  return null;
}

export function assignableRoles(
  actorRole: string,
  mode: 'create' | 'edit',
  targetRole?: string
): RoleName[] {
  if (actorRole === 'super_admin') {
    if (mode === 'create') {
      return ['admin', 'client', 'manager', 'viewer'];
    }
    return ROLE_OPTIONS;
  }
  if (actorRole === 'admin') {
    if (mode === 'edit' && (targetRole === 'super_admin' || targetRole === 'admin')) {
      return [];
    }
    return ['client', 'manager', 'viewer'];
  }
  return [];
}

export function canManageTarget(actor: User | null, target: User, actorRole: string): boolean {
  if (!actor) return false;
  if (actorRole === 'super_admin') return true;
  if (actorRole === 'admin') {
    return target.role !== 'super_admin' && target.role !== 'admin';
  }
  return false;
}