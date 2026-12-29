import axios, {
  type AxiosInstance,
  type AxiosResponse,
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
type SessionRequest = InternalAxiosRequestConfig & { _retry?: boolean; _sessionGeneration?: number; sessionGeneration?: number };

export const api: AxiosInstance = axios.create({
  baseURL: `${Config.API_BASE_URL}/api/v1`,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(async (cfg: InternalAxiosRequestConfig) => {
  const request = cfg as SessionRequest;
  const generation = tokenStore.getGeneration();
  if ((request.sessionGeneration !== undefined && request.sessionGeneration !== generation)
    || (request._sessionGeneration !== undefined && request._sessionGeneration !== generation)) {
    throw new ApiClientError({ statusCode: 0, code: 'session_changed', message: 'Session changed.' });
  }
  request._sessionGeneration = generation;
  const token = await tokenStore.getAccessToken();
  if (tokenStore.getGeneration() !== generation || (request.sessionGeneration !== undefined && !token)) {
    throw new ApiClientError({ statusCode: 0, code: 'session_changed', message: 'Session changed.' });
  }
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
    const original = err.config as SessionRequest | undefined;
    if (
      err.response?.status === 401 &&
      original &&
      !original._retry &&
      !isAuthEndpoint(original.url)
    ) {
      original._retry = true;
      return retryAfterRefresh(original, err);
    }
    const normalized = normalizeError(err);
    reportDiscoveryApiFailure(original?.url, normalized, axios.isCancel(err));
    throw toClientError(normalized);
  },
);

async function retryAfterRefresh(original: SessionRequest, err: unknown): Promise<AxiosResponse> {
  const generation = original._sessionGeneration;
  if (generation === undefined || tokenStore.getGeneration() !== generation) {
    throw toClientError({ statusCode: 0, code: 'session_changed', message: 'Session changed.' });
  }
  const outcome = await refreshOnce(generation);
  if (tokenStore.getGeneration() !== generation) {
    throw toClientError({ statusCode: 0, code: 'session_changed', message: 'Session changed.' });
  }
  if (outcome.ok) {
    if (original.headers) {
      original.headers.Authorization = `Bearer ${outcome.tokens.accessToken}`;
    }
    return api.request(original);
  }
  if (outcome.authFailed) {
    // Only the session that initiated this refresh may be cleared.
    if (await tokenStore.clearIfCurrent(generation)) authEvents.emit('logout', 'refresh_failed');
    const normalized = normalizeError(err);
    reportDiscoveryApiFailure(original.url, normalized);
    throw toClientError(normalized);
  }
  // Preserve credentials on transient failures.
  const transient: ApiError = {
    statusCode: 0,
    code: 'refresh_unavailable',
    message: 'Could not reach the server to refresh your session. Please try again.',
  };
  reportDiscoveryApiFailure(original.url, transient);
  throw toClientError(transient);
}

function toClientError(api: ApiError): ApiClientError {
  return new ApiClientError(api);
}

async function refreshOnce(generation: number): Promise<RefreshOutcome> {
  if (tokenStore.getGeneration() !== generation) return { ok: false, authFailed: false };
  if (refreshInFlight?.generation === generation) return refreshInFlight.promise;
  const promise = (async (): Promise<RefreshOutcome> => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      // No stored refresh token → nothing to refresh; the user must re-auth.
      if (tokenStore.getGeneration() !== generation) return { ok: false, authFailed: false };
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

/** Socket recovery uses the same rotation coordinator as HTTP requests. */
export async function refreshSocketSession(): Promise<'refreshed' | 'revoked' | 'unavailable'> {
  const generation = tokenStore.getGeneration();
  const outcome = await refreshOnce(generation);
  if (tokenStore.getGeneration() !== generation) return 'unavailable';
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
  if (err instanceof ApiClientError) return err.toApiError();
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
