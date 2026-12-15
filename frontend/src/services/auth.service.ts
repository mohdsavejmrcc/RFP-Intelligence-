import { api, setAccessToken } from './api';
import type { ApiResponse, AuthResponse, User } from '../types';

export async function login(email: string, password: string) {
  const { data } = await api.post<ApiResponse<AuthResponse>>('/auth/login', {
    email,
    password,
  });
  setAccessToken(data.data.accessToken);
  localStorage.setItem('refreshToken', data.data.refreshToken);
  return data.data;
}

/** Exchange Tenneo OAuth access token for a local API JWT session. */
export async function exchangeTenneoSession(tenneoAccessToken: string) {
  const { data } = await api.post<ApiResponse<AuthResponse>>(
    '/auth/tenneo/session',
    { accessToken: tenneoAccessToken },
    {
      headers: {
        Authorization: `Bearer ${tenneoAccessToken}`,
      },
    }
  );
  setAccessToken(data.data.accessToken);
  localStorage.setItem('refreshToken', data.data.refreshToken);
  return data.data;
}

export async function logout() {
  try {
    await api.post('/auth/logout');
  } finally {
    setAccessToken(null);
    localStorage.removeItem('refreshToken');
  }
}

export async function getMe() {
  const { data } = await api.get<ApiResponse<{ user: User }>>('/auth/me');
  return data.data.user;
}

export async function forgotPassword(email: string) {
  const { data } = await api.post<
    ApiResponse<{ message: string; resetToken: string | null }>
  >('/auth/forgot-password', { email });
  return data.data;
}

export async function resetPassword(token: string, newPassword: string) {
  const { data } = await api.post('/auth/reset-password', {
    token,
    newPassword,
  });
  return data;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
) {
  const { data } = await api.post('/auth/change-password', {
    currentPassword,
    newPassword,
  });
  return data;
}
