import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1';

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

let accessToken: string | null = localStorage.getItem('accessToken');
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
  if (token) localStorage.setItem('accessToken', token);
  else localStorage.removeItem('accessToken');
}

export function getAccessToken() {
  return accessToken;
}

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  // FormData must set its own multipart boundary — drop default JSON content-type.
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    if (typeof config.headers.set === 'function') {
      config.headers.set('Content-Type', false as unknown as string);
    } else {
      delete (config.headers as Record<string, unknown>)['Content-Type'];
    }
  }
  return config;
});

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = localStorage.getItem('refreshToken');
  try {
    const { data } = await axios.post(
      `${API_BASE}/auth/refresh`,
      { refreshToken },
      { withCredentials: true }
    );
    const newToken = data.data.accessToken as string;
    setAccessToken(newToken);
    if (data.data.refreshToken) {
      localStorage.setItem('refreshToken', data.data.refreshToken);
    }
    return newToken;
  } catch {
    setAccessToken(null);
    localStorage.removeItem('refreshToken');
    return null;
  }
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };

    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes('/auth/login') &&
      !original.url?.includes('/auth/refresh') &&
      !original.url?.includes('/auth/tenneo/session')
    ) {
      original._retry = true;
      refreshPromise = refreshPromise ?? refreshAccessToken();
      const token = await refreshPromise;
      refreshPromise = null;

      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }

      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

export function getErrorMessage(error: unknown, fallback = 'Something went wrong') {
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return 'Cannot reach the server. Check that the backend is running and try again.';
    }
    const data = error.response.data as
      | {
          message?: string;
          details?: {
            fieldErrors?: Record<string, string[] | undefined>;
            formErrors?: string[];
          };
        }
      | undefined;

    const fieldMessages = Object.entries(data?.details?.fieldErrors || {}).flatMap(
      ([field, msgs]) => (msgs || []).map((msg) => `${field}: ${msg}`)
    );
    const formMessages = data?.details?.formErrors || [];
    const fromDetails = [...fieldMessages, ...formMessages].join(' · ');
    if (fromDetails) return fromDetails;

    if (data?.message && data.message !== 'Validation failed') return data.message;
    if (data?.message) return data.message;

    if (error.response.status === 401) return 'Your session has expired. Please sign in again.';
    if (error.response.status >= 500) {
      return `Server error (HTTP ${error.response.status}). The backend may be restarting; try again in a moment.`;
    }
    return `${fallback} (HTTP ${error.response.status})`;
  }
  if (error instanceof Error) return error.message;
  return fallback;
}
