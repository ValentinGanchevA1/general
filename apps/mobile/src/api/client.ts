import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios';

import type { AuthTokens, ApiError } from '@g88/shared';

import { tokenStore } from './tokenStore';
import { reportDiscoveryApiFailure } from './reportDiscoveryApiFailure';
import { transportFailureCode } from './transportFailureCode';
import { Config } from '@/config';
import { trackSuccessfulProductApiCall } from '@/lib/analytics';

/**
 * Centralized HTTP client.
 *
 * Behaviors:
 *  1. Injects the access token on every request.
 *  2. On 401, attempts a single refresh, then retries the original request.
 *  3. Concurrent 401s share a single in-flight refresh promise (no thundering herd).
 *  4. If refresh itself fails, clears tokens and broadcasts a logout event.
 *  5. Successful business mutations may emit privacy-safe product events.
 */

/**
 * Result of a refresh attempt. `authFailed` distinguishes a genuine rejection
 * (the refresh token is invalid/expired/revoked → 401/403, must re-auth) from a
 * transient failure (timeout, offline, or a 5xx cold-start) where the tokens are
 * still valid and must be preserved for a later retry.
 */
type RefreshOutcome =
  | { ok: true; tokens: AuthTokens }
  | { ok: false; authFailed: boolean };

/** Error subclass so Promise rejections are always `Error` (Sonar) while preserving ApiError fields. */
export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown> | null;

  constructor(api: ApiError) {
    super(api.message);
    this.name = 'ApiClientError';
    this.statusCode = api.statusCode;
    this.code = api.code;
    if (api.details !== undefined) this.details = api.details;
  }

  toApiError(): ApiError {
    const out: ApiError = {
      statusCode: this.statusCode,
      code: this.code,
      message: this.message,
    };
    if (this.details !== undefined) {
      out.details = this.details;
    }
    return out;
  }
}

let refreshInFlight: { generation: number; promise: Promise<RefreshOutcome> } | null = null;

export type SessionRequestConfig = AxiosRequestConfig & { sessionGeneration: number };
type AuthRequestConfig = InternalAxiosRequestConfig & {
  sessionGeneration?: number;
  _requestGeneration?: number;
  _retry?: boolean;
};

export const api: AxiosInstance = axios.create({
  baseURL: `${Config.API_BASE_URL}/api/v1`,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(async (cfg: AuthRequestConfig) => {
  const generation = cfg.sessionGeneration ?? cfg._requestGeneration ?? tokenStore.getSessionGeneration();
  if (generation !== tokenStore.getSessionGeneration()) {
    throw new axios.CanceledError('Authentication session changed');
  }
  const token = await tokenStore.getAccessToken();
  if (generation !== tokenStore.getSessionGeneration() || (cfg.sessionGeneration !== undefined && !token)) {
    throw new axios.CanceledError('Authentication session changed');
  }
  cfg._requestGeneration = generation;
  if (token && cfg.headers) {
    cfg.headers.Authorization = `Bearer ${token}`;
  }
  return cfg;
});

api.interceptors.response.use(
  (res) => {
    trackSuccessfulProductApiCall(res.config.method, res.config.url, res.data);
    return res;
  },
  async (err) => {
    const original = err.config as AuthRequestConfig | undefined;
    if (original?._requestGeneration !== undefined && original._requestGeneration !== tokenStore.getSessionGeneration()) {
      throw new ApiClientError({ statusCode: 0, code: 'session_changed', message: 'Session changed.' });
    }
    if (
      err.response?.status === 401 &&
      original &&
      !original._retry &&
      original._requestGeneration === tokenStore.getSessionGeneration() &&
      !isAuthEndpoint(original.url)
    ) {
      original._retry = true;
      const generation = tokenStore.getSessionGeneration();
      const outcome = await refreshOnce(generation);
      if (generation !== tokenStore.getSessionGeneration()) {
        throw new axios.CanceledError('Authentication session changed');
      }
      if (outcome.ok) {
        original.sessionGeneration = generation;
        if (original.headers) {
          original.headers.Authorization = `Bearer ${outcome.tokens.accessToken}`;
        }
        return api.request(original);
      }
      if (outcome.authFailed) {
        // Refresh token is genuinely invalid → end the session.
        // Await clear so any listener reading tokens after the event sees null.
        if (await tokenStore.clearIfCurrent(generation)) authEvents.emit('logout', 'refresh_failed');
        const normalized = normalizeError(err);
        reportDiscoveryApiFailure(original.url, normalized);
        return Promise.reject(toClientError(normalized));
      }
      // Transient refresh failure (timeout / offline / 5xx cold-start): keep the
      // tokens and surface a network-style error so callers (e.g. restoreSession)
      // don't mistake the original 401 for an auth failure and wipe the session.
      const transient: ApiError = {
        statusCode: 0,
        code: 'refresh_unavailable',
        message: 'Could not reach the server to refresh your session. Please try again.',
      };
      reportDiscoveryApiFailure(original.url, transient);
      return Promise.reject(toClientError(transient));
    }
    const normalized = normalizeError(err);
    reportDiscoveryApiFailure(original?.url, normalized, axios.isCancel(err));
    return Promise.reject(toClientError(normalized));
  },
);

function toClientError(api: ApiError): ApiClientError {
  return new ApiClientError(api);
}

async function refreshOnce(generation: number): Promise<RefreshOutcome> {
  if (generation !== tokenStore.getSessionGeneration()) return { ok: false, authFailed: false };
  if (refreshInFlight?.generation === generation) return refreshInFlight.promise;
  const promise = (async (): Promise<RefreshOutcome> => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      if (generation !== tokenStore.getSessionGeneration()) return { ok: false, authFailed: false };
      // No stored refresh token → nothing to refresh; the user must re-auth.
      if (!refreshToken) return { ok: false, authFailed: true };
      const res = await axios.post<AuthTokens>(
        `${Config.API_BASE_URL}/api/v1/auth/refresh`,
        { refreshToken },
        { timeout: 10_000 },
      );
      if (!await tokenStore.rotateIfCurrent(generation, res.data)) return { ok: false, authFailed: false };
      return { ok: true, tokens: res.data };
    } catch (e) {
      // 401/403 → the refresh token is genuinely invalid (log out). Anything else
      // (timeout, network, 5xx cold-start) is transient → keep the tokens.
      const status = axios.isAxiosError(e) ? e.response?.status : undefined;
      return { ok: false, authFailed: status === 401 || status === 403 };
    }
  })();
  refreshInFlight = { generation, promise };
  void promise.then(() => {
    if (refreshInFlight?.promise === promise) refreshInFlight = null;
  });
  return promise;
}

/** Share the HTTP refresh coordinator; socket hookup is a separate integration step. */
export async function refreshSocketSession(generation = tokenStore.getSessionGeneration()): Promise<'refreshed' | 'revoked' | 'unavailable'> {
  if (generation !== tokenStore.getSessionGeneration()) return 'unavailable';
  const outcome = await refreshOnce(generation);
  if (generation !== tokenStore.getSessionGeneration()) return 'unavailable';
  if (outcome.ok) return 'refreshed';
  if (!outcome.authFailed) return 'unavailable';
  if (!await tokenStore.clearIfCurrent(generation)) return 'unavailable';
  authEvents.emit('logout', 'refresh_failed');
  return 'revoked';
}

function isAuthEndpoint(url?: string): boolean {
  if (!url) return false;
  return (
    url.includes('/auth/forgot-password') ||
    url.includes('/auth/reset-password') ||
    url.includes('/auth/login') ||
    url.includes('/auth/refresh') ||
    url.includes('/auth/register') ||
    url.includes('/auth/logout') ||
    url.includes('/auth/oauth/')
  );
}

function normalizeError(err: unknown): ApiError {
  // An HTTP response can legitimately have an empty body (e.g. an edge 429 or
  // upstream 503). Keep its HTTP status instead of misreporting it as offline.
  if (axios.isAxiosError(err) && err.response) {
    const data = err.response.data as Partial<ApiError> | null | undefined;
    return {
      statusCode: err.response.status,
      code: data?.code ?? 'unknown',
      message: data?.message ?? err.message,
      ...(data?.details !== undefined ? { details: data.details } : {}),
    };
  }
  return {
    statusCode: 0,
    code: transportFailureCode(err),
    message: err instanceof Error ? err.message : 'Network error',
  };
}

// Tiny event bus so the navigator can react to forced logout.
type AuthEvent = 'logout';
class AuthEvents {
  private listeners = new Map<AuthEvent, Set<(reason: string) => void>>();
  emit(e: AuthEvent, reason: string): void {
    this.listeners.get(e)?.forEach((fn) => fn(reason));
  }
  on(e: AuthEvent, fn: (reason: string) => void): () => void {
    if (!this.listeners.has(e)) this.listeners.set(e, new Set());
    this.listeners.get(e)!.add(fn);
    return () => this.listeners.get(e)!.delete(fn);
  }
}
export const authEvents = new AuthEvents();

// ─── Typed convenience wrappers ──────────────────────────────────────────────

export async function getJson<TRes>(path: string, config?: AxiosRequestConfig): Promise<TRes> {
  const res = await api.get<TRes>(path, config);
  return res.data;
}

export async function postJson<TReq, TRes>(
  path: string,
  body: TReq,
  config?: AxiosRequestConfig,
): Promise<TRes> {
  const res = await api.post<TRes>(path, body, config);
  return res.data;
}

export async function patchJson<TReq, TRes>(
  path: string,
  body: TReq,
  config?: AxiosRequestConfig,
): Promise<TRes> {
  const res = await api.patch<TRes>(path, body, config);
  return res.data;
}

export async function putJson<TReq, TRes>(
  path: string,
  body: TReq,
  config?: AxiosRequestConfig,
): Promise<TRes> {
  const res = await api.put<TRes>(path, body, config);
  return res.data;
}

export async function deleteJson<TRes>(path: string, config?: AxiosRequestConfig): Promise<TRes> {
  const res = await api.delete<TRes>(path, config);
  return res.data;
}
