import crypto from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { ROLE_NAMES, RoleName } from '../constants/roles';
import { User, Workspace } from '../models';
import { ApiError } from '../utils/ApiError';
import { signAccessToken, signRefreshToken } from '../utils/tokens';
import { writeAuditLog } from './audit.service';
import { hashPassword, publicUser } from './auth.service';
import {
  ensurePrivateWorkspaceForEndUser,
  provisionWorkspacesForNewUser,
} from './workspace-provision.service';
import { Request } from 'express';

type TenneoClaims = {
  sub: string;
  email: string;
  name?: string;
};

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'utf8'
    );
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function pickClaims(raw: Record<string, unknown>): TenneoClaims | null {
  const sub = typeof raw.sub === 'string' ? raw.sub : '';
  const emailRaw =
    (typeof raw.email === 'string' && raw.email) ||
    (typeof raw.preferred_username === 'string' && raw.preferred_username.includes('@')
      ? raw.preferred_username
      : '') ||
    (typeof raw.upn === 'string' ? raw.upn : '');
  const email = emailRaw.trim().toLowerCase();
  if (!sub || !email || !email.includes('@')) return null;

  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    [raw.given_name, raw.family_name]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ')
      .trim() ||
    (typeof raw.preferred_username === 'string' ? raw.preferred_username : email.split('@')[0]);

  return { sub, email, name };
}

async function fetchUserInfo(accessToken: string): Promise<Record<string, unknown> | null> {
  const urls: string[] = [];
  if (env.tenneoUserinfoUrl) urls.push(env.tenneoUserinfoUrl);
  if (env.tenneoAuthServerUrl) {
    const base = env.tenneoAuthServerUrl.replace(/\/$/, '');
    urls.push(`${base}/userinfo`, `${base}/oauth/userinfo`, `${base}/oidc/userinfo`);
  }

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      if (data && typeof data === 'object') return data;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function resolveClaims(accessToken: string): Promise<TenneoClaims> {
  const fromUserInfo = await fetchUserInfo(accessToken);
  if (fromUserInfo) {
    const claims = pickClaims(fromUserInfo);
    if (claims) return claims;
  }

  if (env.tenneoTrustJwtDecode) {
    const decoded = decodeJwtPayload(accessToken);
    if (decoded) {
      const claims = pickClaims(decoded);
      if (claims) return claims;
    }
  }

  throw ApiError.unauthorized('Unable to validate Tenneo access token');
}

function resolveDefaultRole(): RoleName {
  return ROLE_NAMES.includes(env.tenneoDefaultRole as RoleName)
    ? (env.tenneoDefaultRole as RoleName)
    : 'client';
}

/** Exchange a Tenneo OAuth access token for a local API session. */
export async function loginWithTenneo(accessToken: string, req?: Request) {
  if (!accessToken?.trim()) {
    throw ApiError.unauthorized('Tenneo access token required');
  }

  const claims = await resolveClaims(accessToken.trim());

  let user = await User.findOne({
    $or: [{ tenneoSub: claims.sub }, { email: claims.email }],
  }).select('+passwordHash +refreshTokenHash +refreshTokenFamily');

  if (!user) {
    if (!env.tenneoAutoProvision) {
      throw ApiError.forbidden(
        'No local account linked to this Tenneo identity. Ask an admin to provision access.'
      );
    }

    const role = resolveDefaultRole();
    const displayName = claims.name || claims.email.split('@')[0];
    const workspaces = await provisionWorkspacesForNewUser(role, displayName, claims.email);
    const randomPassword = crypto.randomBytes(32).toString('hex');
    user = await User.create({
      email: claims.email,
      name: displayName,
      passwordHash: await hashPassword(randomPassword),
      role,
      workspaceIds: workspaces.workspaceIds,
      activeWorkspaceId: workspaces.activeWorkspaceId,
      isActive: true,
      mustChangePassword: false,
      tenneoSub: claims.sub,
      authProvider: 'tenneo',
    });
    await Workspace.updateOne(
      { _id: workspaces.activeWorkspaceId },
      { createdBy: user._id }
    );
  } else {
    if (!user.isActive) {
      throw ApiError.unauthorized('User account is inactive');
    }
    if (!user.tenneoSub) {
      user.tenneoSub = claims.sub;
    }
    if (user.authProvider !== 'local') {
      user.authProvider = 'tenneo';
    }
    if (claims.name && (!user.name || user.name === user.email.split('@')[0])) {
      user.name = claims.name;
    }
  }

  await ensurePrivateWorkspaceForEndUser(user);

  const tokenFamily = crypto.randomUUID();
  const localAccessToken = signAccessToken({
    sub: user._id.toString(),
    email: user.email,
    role: user.role,
    workspaceIds: user.workspaceIds.map((id) => id.toString()),
  });
  const refreshToken = signRefreshToken({
    sub: user._id.toString(),
    tokenFamily,
  });

  user.refreshTokenHash = hashToken(refreshToken);
  user.refreshTokenFamily = tokenFamily;
  user.lastLoginAt = new Date();
  await user.save();

  await writeAuditLog({
    action: 'user.login.tenneo',
    resourceType: 'user',
    resourceId: user._id.toString(),
    actorId: user._id.toString(),
    actorEmail: user.email,
    req,
  });

  return {
    user: publicUser(user),
    accessToken: localAccessToken,
    refreshToken,
  };
}
