import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Types } from 'mongoose';
import { ROLE_PERMISSIONS, RoleName } from '../constants/roles';
import { User } from '../models';
import { ApiError } from '../utils/ApiError';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/tokens';
import { writeAuditLog } from './audit.service';
import { ensurePrivateWorkspaceForEndUser } from './workspace-provision.service';
import { Request } from 'express';

const SALT_ROUNDS = 12;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function publicUser(user: {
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

export async function login(
  email: string,
  password: string,
  req?: Request
) {
  const user = await User.findOne({ email: email.toLowerCase() }).select(
    '+passwordHash +refreshTokenHash +refreshTokenFamily'
  );

  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  const tokenFamily = crypto.randomUUID();
  const accessToken = signAccessToken({
    sub: user._id.toString(),
    email: user.email,
    role: user.role,
    workspaceIds: user.workspaceIds.map((id) => id.toString()),
  });
  const refreshToken = signRefreshToken({
    sub: user._id.toString(),
    tokenFamily,
  });

  await ensurePrivateWorkspaceForEndUser(user);

  user.refreshTokenHash = hashToken(refreshToken);
  user.refreshTokenFamily = tokenFamily;
  user.lastLoginAt = new Date();
  await user.save();

  await writeAuditLog({
    action: 'user.login',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorId: user._id.toString(),
    actorEmail: user.email,
    req,
  });

  return {
    user: publicUser(user),
    accessToken,
    refreshToken,
  };
}

export async function refresh(refreshToken: string, req?: Request) {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  const user = await User.findById(payload.sub).select(
    '+refreshTokenHash +refreshTokenFamily +passwordHash'
  );

  if (!user || !user.isActive) {
    throw ApiError.unauthorized('User not found');
  }

  const incomingHash = hashToken(refreshToken);
  if (!user.refreshTokenHash || user.refreshTokenHash !== incomingHash) {
    user.refreshTokenHash = undefined;
    user.refreshTokenFamily = undefined;
    await user.save();
    throw ApiError.unauthorized('Refresh token revoked');
  }

  if (user.refreshTokenFamily !== payload.tokenFamily) {
    throw ApiError.unauthorized('Refresh token family mismatch');
  }

  const accessToken = signAccessToken({
    sub: user._id.toString(),
    email: user.email,
    role: user.role,
    workspaceIds: user.workspaceIds.map((id) => id.toString()),
  });
  const newRefreshToken = signRefreshToken({
    sub: user._id.toString(),
    tokenFamily: payload.tokenFamily,
  });

  user.refreshTokenHash = hashToken(newRefreshToken);
  await user.save();

  await writeAuditLog({
    action: 'user.token_refresh',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorId: user._id.toString(),
    actorEmail: user.email,
    req,
  });

  return {
    user: publicUser(user),
    accessToken,
    refreshToken: newRefreshToken,
  };
}

export async function logout(userId: string, req?: Request) {
  const user = await User.findById(userId).select('+refreshTokenHash +refreshTokenFamily');
  if (user) {
    user.refreshTokenHash = undefined;
    user.refreshTokenFamily = undefined;
    await user.save();
  }

  await writeAuditLog({
    action: 'user.logout',
    resourceType: 'user',
    resourceId: userId,
    actorId: userId,
    req,
  });
}

export async function getMe(userId: string) {
  const user = await User.findById(userId);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('User not found');
  }
  return publicUser(user);
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  req?: Request
) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw ApiError.badRequest('Current password is incorrect');
  }

  user.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  user.mustChangePassword = false;
  user.refreshTokenHash = undefined;
  user.refreshTokenFamily = undefined;
  await user.save();

  await writeAuditLog({
    action: 'user.password_change',
    resourceType: 'user',
    resourceId: userId,
    actorId: userId,
    req,
  });
}

export async function forgotPassword(email: string, req?: Request) {
  const user = await User.findOne({ email: email.toLowerCase() }).select(
    '+passwordResetToken +passwordResetExpires'
  );

  // Always return success to avoid email enumeration
  if (!user) {
    return { resetToken: null as string | null };
  }

  const resetToken = crypto.randomBytes(32).toString('hex');
  user.passwordResetToken = hashToken(resetToken);
  user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
  await user.save();

  await writeAuditLog({
    action: 'user.forgot_password',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorEmail: user.email,
    req,
  });

  // Local deployment: return token for development/testing (no email service)
  return {
    resetToken: process.env.NODE_ENV === 'production' ? null : resetToken,
  };
}

export async function resetPassword(
  token: string,
  newPassword: string,
  req?: Request
) {
  const hashed = hashToken(token);
  const user = await User.findOne({
    passwordResetToken: hashed,
    passwordResetExpires: { $gt: new Date() },
  }).select('+passwordResetToken +passwordResetExpires +passwordHash');

  if (!user) {
    throw ApiError.badRequest('Invalid or expired reset token');
  }

  user.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  user.refreshTokenHash = undefined;
  user.refreshTokenFamily = undefined;
  user.mustChangePassword = false;
  await user.save();

  await writeAuditLog({
    action: 'user.password_reset',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorEmail: user.email,
    req,
  });
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}
