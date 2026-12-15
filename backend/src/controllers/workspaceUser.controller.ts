import { Request, Response } from 'express';
import { z } from 'zod';
import * as workspaceUserService from '../services/workspaceUser.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';
import { ApiError } from '../utils/ApiError';

export const getProfile = asyncHandler(async (req: Request, res: Response) => {
  const profile = await workspaceUserService.getMyProfile(req.user!);
  return sendSuccess(res, { profile });
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      name: z.string().min(2).max(120).optional(),
      displayName: z.string().min(1).max(120).optional(),
      jobTitle: z.string().max(120).optional(),
      department: z.string().max(120).optional(),
    })
    .parse(req.body);
  const profile = await workspaceUserService.updateMyProfile(req.user!, body, req);
  return sendSuccess(res, { profile }, 'Profile updated');
});

export const uploadAvatar = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) throw ApiError.badRequest('Avatar file required');
  const profile = await workspaceUserService.uploadAvatar(req.user!, req.file);
  return sendSuccess(res, { profile }, 'Avatar updated');
});

export const deleteAvatar = asyncHandler(async (req: Request, res: Response) => {
  const profile = await workspaceUserService.removeAvatar(req.user!);
  return sendSuccess(res, { profile }, 'Avatar removed');
});

export const getAvatarFile = asyncHandler(async (req: Request, res: Response) => {
  const file = await workspaceUserService.getAvatarFile(req.user!.id);
  const ext = file.filename.split('.').pop()?.toLowerCase();
  const type =
    ext === 'png'
      ? 'image/png'
      : ext === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  res.setHeader('Content-Type', type);
  return res.send(file.buffer);
});

export const getPreferences = asyncHandler(async (req: Request, res: Response) => {
  const preferences = await workspaceUserService.getMyPreferences(req.user!);
  return sendSuccess(res, { preferences });
});

export const updatePreferences = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      language: z.string().optional(),
      timezone: z.string().optional(),
      dateFormat: z.string().optional(),
      theme: z.enum(['light', 'dark', 'system']).optional(),
      responseStyle: z.enum(['concise', 'balanced', 'detailed']).optional(),
      responseLanguage: z.string().optional(),
      responseFormat: z.enum(['paragraphs', 'bullets', 'structured']).optional(),
      citationPreference: z
        .enum(['always', 'when_available', 'panel_only'])
        .optional(),
      defaultKnowledgeScope: z
        .object({
          mode: z.enum(['all', 'documents', 'folder', 'category', 'rfp']),
          documentIds: z.array(z.string()).optional(),
          folderId: z.string().optional(),
          category: z.string().optional(),
          rfpId: z.string().optional(),
        })
        .optional(),
      enterToSend: z.boolean().optional(),
      showTimestamps: z.boolean().optional(),
      autoScroll: z.boolean().optional(),
      showSuggestions: z.boolean().optional(),
      notificationPreferences: z
        .object({
          documentProcessing: z.boolean().optional(),
          rfpAnalysis: z.boolean().optional(),
          complianceReassessment: z.boolean().optional(),
          actionItems: z.boolean().optional(),
          securityEvents: z.boolean().optional(),
        })
        .optional(),
    })
    .parse(req.body);

  const preferences = await workspaceUserService.updateMyPreferences(
    req.user!,
    body
  );
  return sendSuccess(res, { preferences }, 'Preferences saved');
});

export const listNotifications = asyncHandler(async (req: Request, res: Response) => {
  const page = req.query.page ? Number(req.query.page) : 1;
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  const result = await workspaceUserService.listMyNotifications(
    req.user!,
    page,
    limit
  );
  return res.status(200).json({
    success: true,
    message: 'Success',
    data: result.items,
    meta: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: Math.ceil(result.total / result.limit) || 1,
      unread: result.unread,
    },
  });
});

export const markNotificationRead = asyncHandler(async (req: Request, res: Response) => {
  const item = await workspaceUserService.markNotificationRead(
    req.user!,
    req.params.id
  );
  return sendSuccess(res, item);
});

export const markAllRead = asyncHandler(async (req: Request, res: Response) => {
  await workspaceUserService.markAllNotificationsRead(req.user!);
  return sendSuccess(res, null, 'All notifications marked as read');
});

export const deleteNotification = asyncHandler(async (req: Request, res: Response) => {
  await workspaceUserService.deleteNotification(req.user!, req.params.id);
  return sendSuccess(res, null, 'Notification deleted');
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      currentPassword: z.string().min(1),
      newPassword: z
        .string()
        .min(8, 'Password must be at least 8 characters')
        .regex(/[A-Z]/, 'Must include an uppercase letter')
        .regex(/[a-z]/, 'Must include a lowercase letter')
        .regex(/[0-9]/, 'Must include a number'),
    })
    .parse(req.body);
  await workspaceUserService.changeMyPassword(
    req.user!,
    body.currentPassword,
    body.newPassword,
    req
  );
  return sendSuccess(res, null, 'Password changed');
});

export const getWorkspaceBootstrap = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await workspaceUserService.getWorkspaceContext(req.user!);
    return sendSuccess(res, data);
  }
);
