import { api } from './api';
import type { ApiResponse, PaginatedMeta } from '../types';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  displayName: string;
  jobTitle: string;
  department: string;
  avatarUrl: string | null;
  role: string;
  roleLabel: string;
  permissions: string[];
  workspace: { id: string; name: string } | null;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreferences {
  id: string;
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
  notificationPreferences: {
    documentProcessing: boolean;
    rfpAnalysis: boolean;
    complianceReassessment: boolean;
    actionItems: boolean;
    securityEvents: boolean;
  };
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export async function getWorkspaceBootstrap() {
  const { data } = await api.get<
    ApiResponse<{
      profile: UserProfile;
      preferences: UserPreferences;
      notifications: {
        items: AppNotification[];
        page: number;
        limit: number;
        total: number;
        unread: number;
      };
    }>
  >('/users/me/workspace');
  return data.data;
}

export async function getMyProfile() {
  const { data } = await api.get<ApiResponse<{ profile: UserProfile }>>(
    '/users/me/profile'
  );
  return data.data.profile;
}

export async function updateMyProfile(payload: {
  name?: string;
  displayName?: string;
  jobTitle?: string;
  department?: string;
}) {
  const { data } = await api.patch<ApiResponse<{ profile: UserProfile }>>(
    '/users/me/profile',
    payload
  );
  return data.data.profile;
}

export async function uploadAvatar(file: File) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.post<ApiResponse<{ profile: UserProfile }>>(
    '/users/me/avatar',
    form,
    { headers: { 'Content-Type': undefined } }
  );
  return data.data.profile;
}

export async function deleteAvatar() {
  const { data } = await api.delete<ApiResponse<{ profile: UserProfile }>>(
    '/users/me/avatar'
  );
  return data.data.profile;
}

export async function getMyPreferences() {
  const { data } = await api.get<ApiResponse<{ preferences: UserPreferences }>>(
    '/users/me/preferences'
  );
  return data.data.preferences;
}

export async function updateMyPreferences(payload: Partial<UserPreferences>) {
  const { data } = await api.patch<ApiResponse<{ preferences: UserPreferences }>>(
    '/users/me/preferences',
    payload
  );
  return data.data.preferences;
}

export async function changeMyPassword(
  currentPassword: string,
  newPassword: string
) {
  await api.post('/users/me/change-password', { currentPassword, newPassword });
}

export async function listNotifications(page = 1, limit = 30) {
  const { data } = await api.get('/notifications', { params: { page, limit } });
  return {
    items: data.data as AppNotification[],
    meta: data.meta as PaginatedMeta & { unread?: number },
  };
}

export async function markNotificationRead(id: string) {
  await api.patch(`/notifications/${id}/read`);
}

export async function markAllNotificationsRead() {
  await api.post('/notifications/read-all');
}

export async function deleteNotification(id: string) {
  await api.delete(`/notifications/${id}`);
}
