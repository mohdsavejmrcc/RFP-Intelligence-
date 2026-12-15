import { api } from './api';
import type {
  AiConfig,
  ApiResponse,
  DashboardData,
  PaginatedMeta,
  SystemHealth,
  User,
} from '../types';

export async function fetchDashboard() {
  const { data } = await api.get<ApiResponse<DashboardData>>('/admin/dashboard');
  return data.data;
}

export async function fetchSystemHealth() {
  const { data } = await api.get<ApiResponse<SystemHealth>>(
    '/admin/system-health'
  );
  return data.data;
}

export async function fetchAiConfig() {
  const { data } = await api.get<ApiResponse<{ config: AiConfig }>>(
    '/admin/ai-config'
  );
  return data.data.config;
}

export async function updateAiConfig(payload: Partial<AiConfig>) {
  const { data } = await api.patch<ApiResponse<{ config: AiConfig }>>(
    '/admin/ai-config',
    payload
  );
  return data.data.config;
}

export async function fetchAuditLogs(page = 1, limit = 20) {
  const { data } = await api.get<
    ApiResponse<
      Array<{
        id: string;
        action: string;
        resourceType: string;
        actorEmail?: string;
        createdAt: string;
        metadata?: Record<string, unknown>;
      }>
    > & { meta: PaginatedMeta }
  >('/admin/audit-logs', { params: { page, limit } });
  return { items: data.data, meta: (data as { meta: PaginatedMeta }).meta };
}

export async function fetchUsers(params?: {
  page?: number;
  limit?: number;
  search?: string;
  role?: string;
  isActive?: 'true' | 'false';
}) {
  const { data } = await api.get('/users', { params });
  return data as {
    data: User[];
    meta: PaginatedMeta;
  };
}

export async function fetchUser(id: string) {
  const { data } = await api.get<ApiResponse<{ user: User }>>(`/users/${id}`);
  return data.data.user;
}

export async function createUser(payload: {
  email: string;
  name: string;
  role: string;
}) {
  const { data } = await api.post('/users', payload);
  return data.data.user as User;
}

export async function updateUser(
  id: string,
  payload: {
    name?: string;
    role?: string;
    isActive?: boolean;
    password?: string;
  }
) {
  const { data } = await api.patch<ApiResponse<{ user: User }>>(`/users/${id}`, payload);
  return data.data.user;
}

export async function deleteUser(id: string) {
  await api.delete(`/users/${id}`);
}
