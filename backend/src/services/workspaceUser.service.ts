import { Types } from 'mongoose';
import {
  Notification,
  User,
  UserPreferences,
  Workspace,
} from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { ROLE_PERMISSIONS, ROLE_LABELS } from '../constants/roles';
import { changePassword as authChangePassword } from './auth.service';
import { writeAuditLog } from './audit.service';
import { Request } from 'express';
import path from 'path';
import fs from 'fs/promises';
import { ensureStorageDirs } from './storage.service';

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');
  return workspaceId;
}

const defaultPreferences = {
  language: 'en',
  timezone: 'Asia/Kolkata',
  dateFormat: 'DD MMM YYYY',
  theme: 'light' as const,
  responseStyle: 'balanced' as const,
  responseLanguage: 'en',
  responseFormat: 'paragraphs' as const,
  citationPreference: 'always' as const,
  defaultKnowledgeScope: {
    mode: 'all' as const,
    documentIds: [] as string[],
  },
  enterToSend: true,
  showTimestamps: true,
  autoScroll: true,
  showSuggestions: true,
  notificationPreferences: {
    documentProcessing: true,
    rfpAnalysis: true,
    complianceReassessment: true,
    actionItems: true,
    securityEvents: true,
  },
};

export async function getMyProfile(user: AuthUser) {
  const dbUser = await User.findById(user.id);
  if (!dbUser) throw ApiError.notFound('User not found');
  const workspaceId = requireWorkspace(user);
  const workspace = await Workspace.findById(workspaceId);

  return {
    id: dbUser._id.toString(),
    email: dbUser.email,
    name: dbUser.name,
    displayName: dbUser.displayName || dbUser.name,
    jobTitle: dbUser.jobTitle || '',
    department: dbUser.department || '',
    avatarUrl: dbUser.avatarUrl || null,
    role: dbUser.role,
    roleLabel: ROLE_LABELS[dbUser.role],
    permissions: ROLE_PERMISSIONS[dbUser.role],
    workspace: workspace
      ? { id: workspace._id.toString(), name: workspace.name }
      : null,
    isActive: dbUser.isActive,
    lastLoginAt: dbUser.lastLoginAt,
    createdAt: dbUser.createdAt,
    updatedAt: dbUser.updatedAt,
  };
}

export async function updateMyProfile(
  user: AuthUser,
  input: {
    name?: string;
    displayName?: string;
    jobTitle?: string;
    department?: string;
  },
  req?: Request
) {
  const dbUser = await User.findById(user.id);
  if (!dbUser) throw ApiError.notFound('User not found');

  if (input.name !== undefined) dbUser.name = input.name.trim();
  if (input.displayName !== undefined) dbUser.displayName = input.displayName.trim();
  if (input.jobTitle !== undefined) dbUser.jobTitle = input.jobTitle.trim();
  if (input.department !== undefined) dbUser.department = input.department.trim();
  await dbUser.save();

  await writeAuditLog({
    action: 'user.profile_update',
    resourceType: 'user',
    resourceId: user.id,
    actorId: user.id,
    req,
  });

  return getMyProfile(user);
}

export async function uploadAvatar(
  user: AuthUser,
  file: Express.Multer.File
) {
  const allowed = ['.png', '.jpg', '.jpeg', '.webp'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (!allowed.includes(ext)) {
    throw ApiError.badRequest('Avatar must be PNG, JPG, or WEBP');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw ApiError.badRequest('Avatar must be under 2MB');
  }

  const roots = await ensureStorageDirs();
  const dir = path.join(roots.documents, 'avatars');
  await fs.mkdir(dir, { recursive: true });
  const filename = `${user.id}${ext}`;
  const storagePath = path.join(dir, filename);
  await fs.writeFile(storagePath, file.buffer);

  const dbUser = await User.findById(user.id);
  if (!dbUser) throw ApiError.notFound('User not found');
  dbUser.avatarUrl = `/api/v1/users/me/avatar/file`;
  await dbUser.save();

  return getMyProfile(user);
}

export async function removeAvatar(user: AuthUser) {
  const dbUser = await User.findById(user.id);
  if (!dbUser) throw ApiError.notFound('User not found');
  dbUser.avatarUrl = undefined;
  await dbUser.save();
  return getMyProfile(user);
}

export async function getAvatarFile(userId: string) {
  const roots = await ensureStorageDirs();
  const dir = path.join(roots.documents, 'avatars');
  const entries = await fs.readdir(dir).catch(() => [] as string[]);
  const match = entries.find((e) => e.startsWith(userId));
  if (!match) throw ApiError.notFound('Avatar not found');
  const full = path.join(dir, match);
  const buffer = await fs.readFile(full);
  return { buffer, filename: match };
}

export async function getMyPreferences(user: AuthUser) {
  let prefs = await UserPreferences.findOne({ userId: user.id });
  if (!prefs) {
    prefs = await UserPreferences.create({
      userId: new Types.ObjectId(user.id),
      workspaceId: user.activeWorkspaceId
        ? new Types.ObjectId(user.activeWorkspaceId)
        : undefined,
      ...defaultPreferences,
    });
  }
  return {
    id: prefs._id.toString(),
    language: prefs.language,
    timezone: prefs.timezone,
    dateFormat: prefs.dateFormat,
    theme: prefs.theme,
    responseStyle: prefs.responseStyle,
    responseLanguage: prefs.responseLanguage,
    responseFormat: prefs.responseFormat,
    citationPreference: prefs.citationPreference,
    defaultKnowledgeScope: prefs.defaultKnowledgeScope,
    enterToSend: prefs.enterToSend,
    showTimestamps: prefs.showTimestamps,
    autoScroll: prefs.autoScroll,
    showSuggestions: prefs.showSuggestions,
    notificationPreferences: prefs.notificationPreferences,
    updatedAt: prefs.updatedAt,
  };
}

export async function updateMyPreferences(
  user: AuthUser,
  input: Partial<{
    language: string;
    timezone: string;
    dateFormat: string;
    theme: 'light' | 'dark' | 'system';
    responseStyle: 'concise' | 'balanced' | 'detailed';
    responseLanguage: string;
    responseFormat: 'paragraphs' | 'bullets' | 'structured';
    citationPreference: 'always' | 'when_available' | 'panel_only';
    defaultKnowledgeScope: {
      mode: 'all' | 'documents' | 'folder' | 'category' | 'rfp';
      documentIds?: string[];
      folderId?: string;
      category?: string;
      rfpId?: string;
    };
    enterToSend: boolean;
    showTimestamps: boolean;
    autoScroll: boolean;
    showSuggestions: boolean;
    notificationPreferences: Partial<{
      documentProcessing: boolean;
      rfpAnalysis: boolean;
      complianceReassessment: boolean;
      actionItems: boolean;
      securityEvents: boolean;
    }>;
  }>
) {
  let prefs = await UserPreferences.findOne({ userId: user.id });
  if (!prefs) {
    prefs = await UserPreferences.create({
      userId: new Types.ObjectId(user.id),
      ...defaultPreferences,
    });
  }

  Object.assign(prefs, {
    ...input,
    defaultKnowledgeScope: input.defaultKnowledgeScope
      ? {
          ...prefs.defaultKnowledgeScope,
          ...input.defaultKnowledgeScope,
          documentIds:
            input.defaultKnowledgeScope.documentIds ??
            prefs.defaultKnowledgeScope.documentIds,
        }
      : prefs.defaultKnowledgeScope,
    notificationPreferences: input.notificationPreferences
      ? {
          ...prefs.notificationPreferences,
          ...input.notificationPreferences,
        }
      : prefs.notificationPreferences,
  });

  await prefs.save();
  return getMyPreferences(user);
}

export async function listMyNotifications(user: AuthUser, page = 1, limit = 30) {
  const filter = { userId: user.id };
  const [items, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: user.id, isRead: false }),
  ]);

  return {
    items: items.map((n) => ({
      id: n._id.toString(),
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      isRead: n.isRead,
      createdAt: n.createdAt,
    })),
    page,
    limit,
    total,
    unread,
  };
}

export async function markNotificationRead(user: AuthUser, id: string) {
  const n = await Notification.findOne({ _id: id, userId: user.id });
  if (!n) throw ApiError.notFound('Notification not found');
  n.isRead = true;
  await n.save();
  return { id: n._id.toString(), isRead: true };
}

export async function markAllNotificationsRead(user: AuthUser) {
  await Notification.updateMany({ userId: user.id, isRead: false }, { isRead: true });
  return { success: true };
}

export async function deleteNotification(user: AuthUser, id: string) {
  const n = await Notification.findOne({ _id: id, userId: user.id });
  if (!n) throw ApiError.notFound('Notification not found');
  await n.deleteOne();
}

export async function createNotification(input: {
  userId: string;
  workspaceId?: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  metadata?: Record<string, unknown>;
}) {
  return Notification.create({
    userId: new Types.ObjectId(input.userId),
    workspaceId: input.workspaceId
      ? new Types.ObjectId(input.workspaceId)
      : undefined,
    type: input.type,
    title: input.title,
    body: input.body,
    link: input.link,
    metadata: input.metadata,
  });
}

export async function changeMyPassword(
  user: AuthUser,
  currentPassword: string,
  newPassword: string,
  req?: Request
) {
  await authChangePassword(user.id, currentPassword, newPassword, req);
  await createNotification({
    userId: user.id,
    type: 'security',
    title: 'Password changed',
    body: 'Your account password was changed successfully.',
  });
}

export async function getWorkspaceContext(user: AuthUser) {
  const profile = await getMyProfile(user);
  const preferences = await getMyPreferences(user);
  const notifications = await listMyNotifications(user, 1, 10);
  return { profile, preferences, notifications };
}
