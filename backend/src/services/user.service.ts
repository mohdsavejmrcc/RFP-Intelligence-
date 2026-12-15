import crypto from 'crypto';
import { Types } from 'mongoose';
import {
  ROLE_PERMISSIONS,
  ROLE_NAMES,
  RoleName,
} from '../constants/roles';
import { User, Workspace } from '../models';
import { ApiError } from '../utils/ApiError';
import { hashPassword } from './auth.service';
import {
  createPersonalWorkspace,
  provisionWorkspacesForNewUser,
} from './workspace-provision.service';
import { writeAuditLog } from './audit.service';
import { Request } from 'express';
import { AuthUser } from '../types/express';

function toPublic(user: {
  _id: Types.ObjectId;
  email: string;
  name: string;
  role: RoleName;
  workspaceIds: Types.ObjectId[];
  activeWorkspaceId?: Types.ObjectId;
  isActive: boolean;
  mustChangePassword: boolean;
  authProvider?: 'local' | 'tenneo';
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    permissions: ROLE_PERMISSIONS[user.role],
    workspaceIds: user.workspaceIds.map((id) => id.toString()),
    activeWorkspaceId: user.activeWorkspaceId?.toString(),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    authProvider: user.authProvider ?? 'local',
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function assertCanManageRole(actor: AuthUser, targetRole: RoleName) {
  if (actor.role === 'super_admin') return;

  if (actor.role === 'admin') {
    if (targetRole === 'super_admin' || targetRole === 'admin') {
      throw ApiError.forbidden('Admins cannot manage admin or super admin users');
    }
    return;
  }

  throw ApiError.forbidden('Insufficient permissions to manage users');
}

export async function listUsers(query: {
  page?: number;
  limit?: number;
  search?: string;
  role?: string;
  isActive?: string;
}) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {};

  if (query.search) {
    filter.$or = [
      { name: { $regex: query.search, $options: 'i' } },
      { email: { $regex: query.search, $options: 'i' } },
    ];
  }
  if (query.role && ROLE_NAMES.includes(query.role as RoleName)) {
    filter.role = query.role;
  }
  if (query.isActive === 'true' || query.isActive === 'false') {
    filter.isActive = query.isActive === 'true';
  }

  const [items, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  return {
    items: items.map(toPublic),
    page,
    limit,
    total,
  };
}

export async function getUserById(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw ApiError.badRequest('Invalid user id');
  }
  const user = await User.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  return toPublic(user);
}

export async function createUser(
  actor: AuthUser,
  input: {
    email: string;
    name: string;
    password?: string;
    role: RoleName;
    workspaceIds?: string[];
  },
  req?: Request
) {
  assertCanManageRole(actor, input.role);

  const existing = await User.findOne({ email: input.email.toLowerCase() });
  if (existing) {
    throw ApiError.conflict('Email already in use');
  }

  const passwordTrimmed = input.password?.trim();
  const ssoInvite = !passwordTrimmed;
  const passwordPlain = passwordTrimmed || crypto.randomBytes(32).toString('hex');

  let workspaceIds: Types.ObjectId[] = [];
  let activeWorkspaceId: Types.ObjectId | undefined;
  if (input.workspaceIds?.length) {
    const workspaces = await Workspace.find({
      _id: { $in: input.workspaceIds },
    });
    if (workspaces.length !== input.workspaceIds.length) {
      throw ApiError.badRequest('One or more workspaces are invalid');
    }
    workspaceIds = workspaces.map((w) => w._id);
    activeWorkspaceId = workspaceIds[0];
  } else if (input.role === 'client' || input.role === 'viewer') {
    const personal = await createPersonalWorkspace(input.name, input.email, actor.id);
    workspaceIds = [personal._id];
    activeWorkspaceId = personal._id;
  } else {
    const provisioned = await provisionWorkspacesForNewUser(
      input.role,
      input.name,
      input.email,
      actor.id
    );
    workspaceIds = provisioned.workspaceIds;
    activeWorkspaceId = provisioned.activeWorkspaceId;
  }

  const user = await User.create({
    email: input.email.toLowerCase(),
    name: input.name,
    passwordHash: await hashPassword(passwordPlain),
    role: input.role,
    workspaceIds,
    activeWorkspaceId: activeWorkspaceId ?? workspaceIds[0],
    mustChangePassword: !ssoInvite,
    authProvider: ssoInvite ? 'tenneo' : 'local',
    createdBy: new Types.ObjectId(actor.id),
  });

  await writeAuditLog({
    action: 'user.create',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorId: actor.id,
    metadata: { email: user.email, role: user.role, authProvider: user.authProvider },
    req,
  });

  return toPublic(user);
}

export async function updateUser(
  actor: AuthUser,
  id: string,
  input: {
    name?: string;
    role?: RoleName;
    isActive?: boolean;
    workspaceIds?: string[];
    password?: string;
  },
  req?: Request
) {
  if (!Types.ObjectId.isValid(id)) {
    throw ApiError.badRequest('Invalid user id');
  }

  const user = await User.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  assertCanManageRole(actor, user.role);
  if (input.role) {
    assertCanManageRole(actor, input.role);
  }

  if (input.name !== undefined) user.name = input.name;
  if (input.role !== undefined) user.role = input.role;
  if (input.isActive !== undefined) {
    if (user._id.toString() === actor.id && input.isActive === false) {
      throw ApiError.badRequest('You cannot deactivate your own account');
    }
    user.isActive = input.isActive;
  }
  if (input.workspaceIds) {
    const workspaces = await Workspace.find({
      _id: { $in: input.workspaceIds },
    });
    if (workspaces.length !== input.workspaceIds.length) {
      throw ApiError.badRequest('One or more workspaces are invalid');
    }
    user.workspaceIds = workspaces.map((w) => w._id);
    if (
      !user.activeWorkspaceId ||
      !user.workspaceIds.some((w) => w.equals(user.activeWorkspaceId!))
    ) {
      user.activeWorkspaceId = user.workspaceIds[0];
    }
  }
  if (input.password) {
    user.passwordHash = await hashPassword(input.password);
    user.mustChangePassword = true;
  }

  await user.save();

  await writeAuditLog({
    action: 'user.update',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorId: actor.id,
    metadata: input,
    req,
  });

  return toPublic(user);
}

export async function deleteUser(actor: AuthUser, id: string, req?: Request) {
  if (!Types.ObjectId.isValid(id)) {
    throw ApiError.badRequest('Invalid user id');
  }
  if (actor.id === id) {
    throw ApiError.badRequest('You cannot delete your own account');
  }

  const user = await User.findById(id);
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  assertCanManageRole(actor, user.role);

  await user.deleteOne();

  await writeAuditLog({
    action: 'user.delete',
    resourceType: 'user',
    resourceId: id,
    actorId: actor.id,
    metadata: { email: user.email, role: user.role },
    req,
  });
}
