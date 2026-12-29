import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import type { AuthTokens } from '@g88/shared';
import {
  AUTH_CHANGED_EVENT,
  clearSession,
  getAccessToken,
  getRefreshToken,
  setSession,
  getStoredUser,
} from './auth-storage';

const baseURL =
  import.meta.env.VITE_API_URL || 'http://127.0.0.1:3001/api/v1';

export const apiClient = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
});

apiClient.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

async function performRefresh(): Promise<string | null> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  try {
    const { data } = await axios.post<AuthTokens>(`${baseURL}/auth/refresh`, {
      refreshToken,
    });
    // A logout or another login while refresh is pending must not restore the old session.
    if (getRefreshToken() !== refreshToken) return null;
    const user = getStoredUser();
    if (user) {
      setSession(user, data);
    } else {
      localStorage.setItem('adminToken', data.accessToken);
      localStorage.setItem('adminRefreshToken', data.refreshToken);
      globalThis.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
    }
    return data.accessToken;
  } catch {
    if (getRefreshToken() === refreshToken) clearSession();
    return null;
  }
}

export function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };

    if (error.response?.status === 401 && original && !original._retry) {
      original._retry = true;

      const newToken = await refreshAccessToken();
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
        return apiClient(original);
      }
    }

    if (error.response?.status === 401) {
      clearSession();
    }

    return Promise.reject(error);
  },
);
