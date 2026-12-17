import AsyncStorage from '@react-native-async-storage/async-storage';
import { ENV } from '../config/env';
import {
  getAccessToken as ssGetAccessToken,
  getRefreshToken as ssGetRefreshToken,
  setTokens as ssSetTokens,
  clearTokens as ssClearTokens,
} from './secureStore';

const USER_KEY = 'tm_user_cache';

// Single source of truth: src/config/env.ts holds the base URL.
// All backend requests share this base URL.
export const API_BASE_URL = ENV.API_URL;
const REQUEST_TIMEOUT_MS = 30000;

if (__DEV__) {
  console.log('[api] Base URL:', API_BASE_URL);
  console.log('[api] Environment:', ENV.APP_ENV);
}

export class ApiError extends Error {
  code: string;
  status?: number;
  originalError?: Error;
  constructor(code: string, message?: string, status?: number, originalError?: Error) {
    super(message ?? code);
    this.code = code;
    this.status = status;
    this.originalError = originalError;
    this.name = 'ApiError';
  }
}

export function getAccessToken(): Promise<string | null> {
  return ssGetAccessToken();
}
export function getRefreshToken(): Promise<string | null> {
  return ssGetRefreshToken();
}
export function setTokens(access: string, refresh: string): Promise<void> {
  return ssSetTokens(access, refresh);
}
export async function clearTokens(): Promise<void> {
  await ssClearTokens();
  await AsyncStorage.removeItem(USER_KEY);
}
export async function cacheUser(user: unknown): Promise<void> {
  await AsyncStorage.setItem(USER_KEY, JSON.stringify(user));
}
export async function getCachedUser<T>(): Promise<T | null> {
  const raw = await AsyncStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as T) : null;
}

let refreshPromise: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  const refresh = await getRefreshToken();
  if (!refresh) return false;
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (!res.ok) return false;
    const json = await res.json();
    const data = json?.data ?? json;
    if (!data?.access_token) return false;
    // A logout or a newer login may have replaced the session while this
    // refresh was in flight — never overwrite newer credentials with the
    // rotated pair of the old session.
    const latest = await getRefreshToken();
    if (latest !== refresh) {
      // No current session → report failure so callers clear state;
      // a different (newer) session → succeed so the retried request
      // authenticates with the credentials now in storage.
      return latest != null;
    }
    await setTokens(data.access_token, data.refresh_token ?? refresh);
    return true;
  } catch {
    return false;
  }
}

function refreshOnce(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = tryRefresh().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

/**
 * Public single-flight refresh used by non-fetch transports (e.g. the XHR
 * document upload) so an expired access token triggers exactly one refresh
 * and one safe retry.
 */
export function refreshSession(): Promise<boolean> {
  return refreshOnce();
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  form?: FormData;
  timeoutMs?: number;
}

function classifyNetworkError(error: Error, started: number): ApiError {
  const elapsed = Date.now() - started;

  if (error.name === 'AbortError') {
    return new ApiError('timeout', `Request timed out after ${elapsed}ms`, undefined, error);
  }

  const message = error.message.toLowerCase();

  // DNS resolution failure
  if (message.includes('failed to resolve') || message.includes('eai_again') || message.includes('ename_not_found') || message.includes('dns')) {
    return new ApiError('dns', 'DNS resolution failed. Check your internet connection.', undefined, error);
  }

  // SSL/TLS errors
  if (message.includes('ssl') || message.includes('tls') || message.includes('certificate') || message.includes('handshake') || message.includes('security')) {
    return new ApiError('ssl', 'SSL/TLS connection failed. The server certificate may be invalid.', undefined, error);
  }

  // Connection refused / server down
  if (message.includes('connection refused') || message.includes('econnrefused') || message.includes('connect econnrefused')) {
    return new ApiError('unreachable', 'Server is not accepting connections. The backend may be down.', undefined, error);
  }

  // Network unreachable / no internet
  if (message.includes('network unreachable') || message.includes('enetunreach') || message.includes('no internet') || message.includes('offline')) {
    return new ApiError('offline', 'No internet connection. Please check your network settings.', undefined, error);
  }

  // Generic network error
  if (message.includes('network') || message.includes('fetch failed') || message.includes('typeerror')) {
    return new ApiError('network', 'Network error. Check your connection and try again.', undefined, error);
  }

  // Unknown error
  return new ApiError('unknown', `Unexpected error: ${error.message}`, undefined, error);
}

async function rawRequest(path: string, opts: RequestOptions, retried = false): Promise<unknown> {
  const { method = 'GET', body, auth = true, form, timeoutMs = 30000 } = opts;
  const headers: Record<string, string> = {};
  if (auth) {
    const token = await getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let payload: BodyInit | undefined;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method, headers, body: payload, signal: controller.signal });
  } catch (e) {
    const apiError = classifyNetworkError(e as Error, started);
    if (__DEV__) console.warn(`[api] ${method} ${path} -> ${apiError.code.toUpperCase()} ${Date.now() - started}ms: ${apiError.message}`);
    throw apiError;
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 && auth && !retried) {
    const ok = await refreshOnce();
    if (ok) return rawRequest(path, opts, true);
    await clearTokens();
    throw new ApiError('unauthorized', 'Session expired', 401);
  }

  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

  if (__DEV__) {
    const safe = json && typeof json === 'object' ? { ...json } : json;
    if (safe?.data?.access_token) safe.data.access_token = '[redacted]';
    if (safe?.data?.refresh_token) safe.data.refresh_token = '[redacted]';
    console.log(`[api] ${method} ${path} -> ${res.status} ${Date.now() - started}ms`, safe?.message ?? '');
  }

  if (!res.ok) {
    // The backend's exception filter nests the thrown payload under `message`:
    // { success:false, statusCode, path, message: { code, message, data } }.
    // Structured `code` values (ACCOUNT_LOCKED, ACCOUNT_EXISTS, …) are more
    // precise than the bare HTTP status, so prefer them when present.
    const inner =
      json?.message && typeof json.message === 'object' ? json.message : json;
    const msg: string =
      typeof inner?.message === 'string'
        ? inner.message
        : typeof json?.message === 'string'
          ? json.message
          : '';
    const backendCode =
      typeof inner?.code === 'string'
        ? inner.code
        : typeof json?.code === 'string'
          ? json.code
          : null;
    const statusCode =
      res.status === 400 ? 'validation' :
      res.status === 401 ? 'invalidCredentials' :
      res.status === 403 ? 'forbidden' :
      res.status === 404 ? 'notFound' :
      res.status === 409 ? (msg.toLowerCase().includes('phone') ? 'phoneTaken' : msg.toLowerCase().includes('email') ? 'emailTaken' : 'conflict') :
      res.status === 429 ? 'rateLimited' :
      res.status >= 500 ? 'server' : 'generic';
    const BACKEND_CODE_MAP: Record<string, string> = {
      ACCOUNT_EXISTS: 'accountExists',
      ACCOUNT_LOCKED: 'accountLocked',
      ACCOUNT_SUSPENDED: 'accountSuspended',
      ACCOUNT_DISABLED: 'accountDisabled',
      ACCOUNT_PENDING_VERIFICATION: 'accountPending',
      ACCOUNT_INACTIVE: 'forbidden',
      EMAIL_NOT_VERIFIED: 'emailNotVerified',
    };
    const code = backendCode ? (BACKEND_CODE_MAP[backendCode] ?? statusCode) : statusCode;
    
    // Log error details for debugging (dev only - no sensitive data in prod)
    if (__DEV__) {
      console.warn(`[api] ${method} ${path} -> ${res.status} ${res.statusText} ${Date.now() - started}ms: code=${code}, message=${msg}`);
    }
    
    throw new ApiError(code, typeof msg === 'string' ? msg : undefined, res.status);
  }

  // Unwrap { success, data } envelope
  if (json && typeof json === 'object' && 'success' in json && 'data' in json) return json.data;
  return json;
}

export function apiGet<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  return rawRequest(path, { ...opts, method: 'GET' }) as Promise<T>;
}
export function apiPost<T = any>(path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  return rawRequest(path, { ...opts, method: 'POST', body }) as Promise<T>;
}
export function apiPatch<T = any>(path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  return rawRequest(path, { ...opts, method: 'PATCH', body }) as Promise<T>;
}
export function apiPostForm<T = any>(path: string, form: FormData, opts: RequestOptions = {}): Promise<T> {
  return rawRequest(path, { ...opts, method: 'POST', form }) as Promise<T>;
}
export function apiDelete<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  return rawRequest(path, { ...opts, method: 'DELETE' }) as Promise<T>;
}