/**
 * Normalized API error handling.
 *
 * The backend returns errors through the GlobalExceptionFilter as:
 *   { success: false, statusCode, timestamp, path, message }
 * The TransformInterceptor wraps successes as { success, data, message, timestamp }.
 *
 * This module converts raw fetch/Axios errors into a consistent BackendError shape
 * and extracts user-facing messages (in French, matching the backend locale).
 */

import type { ApiErrorBody, BackendError } from './api.types';

/** Extract a user-facing error message from a backend error body. */
export function extractErrorMessage(
  error: unknown,
  fallback = 'Une erreur est survenue.',
): string {
  // Axios errors carry the backend body in `response.data`.
  const body =
    error && typeof error === 'object' && 'response' in (error as any)
      ? (error as any).response?.data
      : (error as Partial<ApiErrorBody> | undefined);

  if (body && typeof body === 'object') {
    // Nested validation errors from the ValidationPipe (class-validator)
    if (
      body.message &&
      typeof body.message === 'object' &&
      !Array.isArray(body.message)
    ) {
      const fields = Object.entries(body.message as Record<string, unknown>)
        .map(([field, value]) => {
          if (Array.isArray(value)) return `${field}: ${value.join(', ')}`;
          return `${field}: ${value}`;
        })
        .join(' ; ');
      if (fields) return fields;
    }
    if (typeof body.message === 'string' && body.message.length > 0) {
      return body.message;
    }
    if (Array.isArray(body.message)) {
      return body.message.join(' ; ');
    }
  }
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return fallback;
}

/** Determine the HTTP status code from an error value. */
export function extractStatusCode(error: unknown): number | undefined {
  if (error && typeof error === 'object') {
    const e = error as {
      statusCode?: number;
      status?: number;
      response?: { statusCode?: number; status?: number; data?: unknown };
    };
    if (typeof e.statusCode === 'number') return e.statusCode;
    if (typeof e.status === 'number') return e.status;
    const res = e.response;
    if (res && typeof res === 'object') {
      if (typeof res.status === 'number') return res.status;
      if (typeof res.statusCode === 'number') return res.statusCode;
      const d = res.data;
      if (d && typeof d === 'object') {
        const dd = d as { statusCode?: number; status?: number };
        if (typeof dd.statusCode === 'number') return dd.statusCode;
        if (typeof dd.status === 'number') return dd.status;
      }
    }
  }
  return undefined;
}

/** Build a normalized BackendError from any thrown value. */
export function normalizeError(error: unknown): BackendError {
  const base = error instanceof Error ? error : new Error(extractErrorMessage(error));
  const err: BackendError = Object.assign(base, { isApiError: true, statusCode: extractStatusCode(error) });
  return err;
}

/** Check whether an error is a 401 Unauthorized. */
export function isUnauthorized(error: unknown): boolean {
  return extractStatusCode(error) === 401;
}

/** Check whether an error is a 403 Forbidden. */
export function isForbidden(error: unknown): boolean {
  return extractStatusCode(error) === 403;
}

/** Check whether an error is a 409 Conflict. */
export function isConflict(error: unknown): boolean {
  return extractStatusCode(error) === 409;
}

/** Check whether an error is a 429 Too Many Requests. */
export function isRateLimited(error: unknown): boolean {
  return extractStatusCode(error) === 429;
}
