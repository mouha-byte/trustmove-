/**
 * Centralized Axios API client.
 *
 * Single source of truth for backend communication:
 *  - Base URL from VITE_API_BASE_URL (never hardcoded).
 *  - JSON content type by default.
 *  - Bearer access token injected from localStorage.
 *  - `withCredentials` so the HttpOnly refresh_token cookie is sent on
 *    refresh/logout requests (sameSite lax, cross-origin safe when allowed).
 *  - Consistent response unwrapping: backend wraps successes as
 *    { success, data, message, timestamp }; we return `data`.
 *  - Consistent error normalization to BackendError.
 *  - 401 handling: attempt token refresh once; on failure clear session.
 *  - GET request deduplication: identical in-flight GET requests share one promise.
 *  - GET response caching with TTL to avoid redundant fetches.
 *  - AbortController support via `signal` config option for cancellation on unmount.
 */

import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { ApiEnvelope, AuthUser, TokenResponse } from './api.types';
import { normalizeError, isUnauthorized } from './errors';
import { ENDPOINTS } from './endpoints';

const BASE_URL = import.meta.env.VITE_API_BASE_URL;

if (!BASE_URL) {
  throw new Error(
    'VITE_API_BASE_URL is not defined. Create frontend-web/.env with VITE_API_BASE_URL=https://backend-trustmove.onrender.com/api',
  );
}

export const TOKEN_KEY = 'tm_access_token';
export const REFRESH_KEY = 'tm_refresh_token';
export const EXPIRY_KEY = 'tm_expires_at';

export const SAFETY_MARGIN_MS = 60_000;
export const CHECK_INTERVAL_MS = 30_000;

let timerId: ReturnType<typeof setInterval> | null = null;
let visibilityListener: (() => void) | null = null;

/**
 * Called when the session becomes permanently invalid (refresh failed).
 * The store registers a handler so React state clears and guards redirect
 * to /login without a full page reload. Falls back to a hard redirect.
 */
let sessionExpiredHandler: (() => void) | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

function handleSessionExpired(): void {
  if (sessionExpiredHandler) {
    sessionExpiredHandler();
    return;
  }
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.replace('/login');
  }
}

// --- Request deduplication cache (in-flight GET requests) ---
const inflightGet = new Map<string, Promise<unknown>>();

// --- Response cache with TTL ---
interface CacheEntry<T> {
  data: T;
  expiry: number;
}
const getCache = new Map<string, CacheEntry<unknown>>();
const CACHE_TTL_MS = 60_000;

/**
 * Cache generation counter. Bumped by every invalidation so that in-flight
 * GET requests started before a mutation cannot re-populate the cache with
 * stale data when they resolve.
 */
let cacheGeneration = 0;

export function getAccessToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(REFRESH_KEY);
}

export function getExpiry(): number | null {
  if (typeof localStorage === 'undefined') return null;
  const v = localStorage.getItem(EXPIRY_KEY);
  return v ? Number(v) : null;
}

export function setSession(tokens: TokenResponse): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(TOKEN_KEY, tokens.access_token);
  localStorage.setItem(REFRESH_KEY, tokens.refresh_token);
  setExpiry(tokens.expires_in);
  startTokenRefreshTimer();
}

export function setExpiry(expiresInSeconds: number): void {
  if (typeof localStorage === 'undefined') return;
  const expiresAt = Date.now() + expiresInSeconds * 1000 - SAFETY_MARGIN_MS;
  localStorage.setItem(EXPIRY_KEY, String(expiresAt));
}

export function clearSession(): void {
  stopTokenRefreshTimer();
  clearGetCache();
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(EXPIRY_KEY);
}

function startTokenRefreshTimer(): void {
  stopTokenRefreshTimer();

  const check = async () => {
    const expiry = getExpiry();
    if (!expiry) return;
    if (Date.now() >= expiry) {
      try {
        const newToken = await refreshAccessToken();
        if (!newToken) {
          clearSession();
          handleSessionExpired();
        }
      } catch {
        clearSession();
        handleSessionExpired();
      }
    }
  };

  timerId = setInterval(check, CHECK_INTERVAL_MS);

  visibilityListener = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void check();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', visibilityListener);
  }

  void check();
}

function stopTokenRefreshTimer(): void {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
  if (visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityListener);
    visibilityListener = null;
  }
}

/**
 * Restart the proactive token-refresh timer when the app boots with tokens
 * already in localStorage (setSession only runs on login/refresh).
 */
export function resumeTokenRefreshTimer(): void {
  if (getAccessToken() || getRefreshToken()) {
    startTokenRefreshTimer();
  }
}

const client: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  withCredentials: true,
});

// --- Request interceptor: inject Bearer token ---
client.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(normalizeError(error)),
);

let refreshPromise: Promise<string | null> | null = null;

/** Refresh the access token using the refresh endpoint (cookie or body). */
async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  const attemptedToken = getRefreshToken();
  const promise = (async (): Promise<string | null> => {
    try {
      // No refresh token in storage (legacy session or cleared storage):
      // there is nothing to send — fail fast instead of hitting the API
      // with an empty credential (which the backend rejects with 400/401).
      if (!attemptedToken) return null;
      const response = await client.post<TokenResponse>(
        ENDPOINTS.auth.refresh,
        { refreshToken: attemptedToken },
        // Skip the 401-retry path: a failed refresh must not recurse into
        // refreshAccessToken() and deadlock on its own in-flight promise.
        { _skipAuthRetry: true } as AxiosRequestConfig,
      );
      // The response interceptor already unwraps the { success, data }
      // envelope, so response.data is the TokenResponse itself. Tolerate a
      // still-enveloped payload just in case.
      const raw = response.data as TokenResponse & { data?: TokenResponse };
      const data = raw?.data?.access_token ? raw.data : raw;
      if (data?.access_token) {
        // A logout or a newer login may have replaced the session while
        // this refresh was in flight — never overwrite newer credentials
        // with the rotated pair of the old session. When the stored refresh
        // token changed, adopt the current session's access token instead.
        if (getRefreshToken() !== attemptedToken) {
          return getAccessToken();
        }
        setSession({ ...data, refresh_token: data.refresh_token ?? attemptedToken });
        return data.access_token;
      }
      return null;
    } catch {
      // Refresh tokens are single-use (rotation). If another tab refreshed
      // while our request was in flight, localStorage now holds a newer
      // token pair — adopt it instead of logging the user out.
      const latestToken = getRefreshToken();
      if (latestToken && latestToken !== attemptedToken) {
        const latestAccess = getAccessToken();
        if (latestAccess) return latestAccess;
      }
      return null;
    }
  })();
  refreshPromise = promise;
  try {
    return await promise;
  } finally {
    // Clear only if nobody replaced it — the IIFE may complete synchronously
    // (e.g. missing token), before `refreshPromise = promise` runs, so the
    // reset must happen here, after assignment.
    if (refreshPromise === promise) refreshPromise = null;
  }
}

// --- Response interceptor: unwrap envelope, normalize errors, 401 refresh ---
client.interceptors.response.use(
  (response: AxiosResponse) => {
    const data = response.data as Partial<ApiEnvelope> | undefined;
    // If the backend wrapped the response, return the inner `data`.
    if (data && data.success === true && 'data' in data) {
      return { ...response, data: data.data };
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
      _skipAuthRetry?: boolean;
    };

    if (isUnauthorized(error) && !originalRequest._retry && !originalRequest._skipAuthRetry) {
      originalRequest._retry = true;

      // refreshAccessToken deduplicates concurrent callers on refreshPromise,
      // so every 401 during an in-flight refresh waits for the same result
      // and retries with the new token instead of failing immediately.
      const newToken = await refreshAccessToken();
      if (newToken) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return client(originalRequest);
      }
      // Refresh failed: session is invalid.
      clearSession();
      handleSessionExpired();
      return Promise.reject(normalizeError(error));
    }

    return Promise.reject(normalizeError(error));
  },
);

export { client };

/** Clear the GET response cache (call on logout or token refresh). */
export function clearGetCache(): void {
  cacheGeneration++;
  getCache.clear();
  inflightGet.clear();
}

/**
 * Invalidate cached GET responses whose URL matches `match`.
 *
 * - `match` may be a substring (matched against the URL part of the cache key)
 *   or a RegExp.
 * - Matching in-flight requests are evicted from the dedup map so subsequent
 *   calls start a fresh request; their late resolution is blocked from
 *   re-caching by the generation guard in `api.get`.
 * - Call after every mutation that can change a GET response (uploads,
 *   deletes, verification decisions, profile updates).
 */
export function invalidateGetCache(match?: string | RegExp): void {
  cacheGeneration++;
  const hits = (key: string) => {
    const url = key.split('|')[0];
    if (!match) return true;
    return typeof match === 'string' ? url.includes(match) : match.test(url);
  };
  for (const key of [...getCache.keys()]) {
    if (hits(key)) getCache.delete(key);
  }
  for (const key of [...inflightGet.keys()]) {
    if (hits(key)) inflightGet.delete(key);
  }
}

/** Cache key for a GET request. */
function cacheKey(url: string, config?: AxiosRequestConfig): string {
  const params = config?.params ? JSON.stringify(config.params) : '';
  return `${url}|${params}`;
}

type GetRequestConfig = AxiosRequestConfig & { cache?: boolean };

/** Typed request helpers that unwrap the backend envelope automatically. */
export const api = {
  get: <T = unknown>(url: string, config?: GetRequestConfig): Promise<T> => {
    if (config?.cache === false) {
      return client.get<T>(url, config).then((r) => r.data as T);
    }

    const key = cacheKey(url, config);
    const now = Date.now();

    // Return cached response if valid.
    const cached = getCache.get(key);
    if (cached && cached.expiry > now) {
      return Promise.resolve(cached.data as T);
    }

    // Return in-flight request if already pending.
    const inFlight = inflightGet.get(key);
    if (inFlight) {
      return inFlight as Promise<T>;
    }

    // Generation captured before the request starts: if a mutation invalidates
    // the cache while this request is in flight, the stale response must not
    // be written back into the cache.
    const generation = cacheGeneration;

    const promise = client
      .get<T>(url, config)
      .then((r) => {
        const data = r.data as T;
        if (generation === cacheGeneration) {
          getCache.set(key, { data, expiry: now + CACHE_TTL_MS });
        }
        if (inflightGet.get(key) === promise) {
          inflightGet.delete(key);
        }
        return data;
      })
      .catch((e) => {
        if (inflightGet.get(key) === promise) {
          inflightGet.delete(key);
        }
        throw e;
      });

    inflightGet.set(key, promise);
    return promise as Promise<T>;
  },
  delete: <T = unknown>(url: string, config?: AxiosRequestConfig): Promise<T> =>
    client.delete<T>(url, config).then((r) => r.data as T),
  post: <T = unknown, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> =>
    client.post<T>(url, body, config).then((r) => r.data as T),
  put: <T = unknown, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> =>
    client.put<T>(url, body, config).then((r) => r.data as T),
  patch: <T = unknown, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> =>
    client.patch<T>(url, body, config).then((r) => r.data as T),
};

export type { AxiosRequestConfig };
export type { AuthUser, TokenResponse };
