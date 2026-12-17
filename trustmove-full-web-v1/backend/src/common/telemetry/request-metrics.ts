import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request performance + memoization context.
 *
 * A single instance is created at the very start of a request (by
 * RequestMetricsMiddleware) and propagated through the whole async request
 * lifecycle via AsyncLocalStorage. It serves two purposes:
 *
 *  1. Structured performance metrics (DB/Redis/auth/external durations and a
 *     DB query counter) that RequestLoggingMiddleware emits at request end.
 *     This gives ONE consistent measurement boundary: the middleware total
 *     (request start -> response finish) broken down by instrumented phase.
 *
 *  2. A request-scoped memo for hot read lookups (auth user, profiles,
 *     permissions) so the guards and the handler share one DB round trip
 *     instead of re-querying the same row. The memo is cleared on any write,
 *     so it never returns stale data after a mutation within the same request.
 *
 * The context is request-scoped only: it is created per request and garbage
 * collected afterwards. No sensitive user data is ever cached globally.
 */
export interface RequestMetrics {
  dbMs: number;
  dbQueries: number;
  dbCriticalPathMs: number;
  dbStartMs: number | null;
  redisMs: number;
  authMs: number;
  externalMs: number;
  cacheHits: number;
  cacheMisses: number;
  cacheErrors: number;
  memo: Map<string, unknown>;
}

const storage = new AsyncLocalStorage<RequestMetrics>();

/** Runs `fn` inside a fresh request context (used by the context middleware). */
export function runWithRequestMetrics<T>(fn: () => T): T {
  const ctx: RequestMetrics = {
    dbMs: 0,
    dbQueries: 0,
    dbCriticalPathMs: 0,
    dbStartMs: null,
    redisMs: 0,
    authMs: 0,
    externalMs: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheErrors: 0,
    memo: new Map<string, unknown>(),
  };
  return storage.run(ctx, fn);
}

/** Returns the current request context, or undefined outside a request. */
export function getRequestMetrics(): RequestMetrics | undefined {
  return storage.getStore();
}

export function recordDb(ms: number): void {
  const ctx = storage.getStore();
  if (!ctx) return;
  const now = performance.now();
  if (ctx.dbStartMs === null) ctx.dbStartMs = now - ms;
  ctx.dbCriticalPathMs = Math.round((now - ctx.dbStartMs) * 10) / 10;
  ctx.dbMs += ms;
  ctx.dbQueries += 1;
}

export function recordRedis(ms: number): void {
  const ctx = storage.getStore();
  if (ctx) ctx.redisMs += ms;
}

export function recordCacheHit(): void {
  const ctx = storage.getStore();
  if (ctx) ctx.cacheHits += 1;
}

export function recordCacheMiss(): void {
  const ctx = storage.getStore();
  if (ctx) ctx.cacheMisses += 1;
}

export function recordCacheError(): void {
  const ctx = storage.getStore();
  if (ctx) ctx.cacheErrors += 1;
}

export function recordAuth(ms: number): void {
  const ctx = storage.getStore();
  if (ctx) ctx.authMs += ms;
}

export function recordExternal(ms: number): void {
  const ctx = storage.getStore();
  if (ctx) ctx.externalMs += ms;
}

export function memoGet<T>(key: string): T | undefined {
  const ctx = storage.getStore();
  if (!ctx || !ctx.memo.has(key)) return undefined;
  return ctx.memo.get(key) as T;
}

export function memoSet(key: string, value: unknown): void {
  const ctx = storage.getStore();
  if (ctx) ctx.memo.set(key, value);
}

/** Clears the memo (call after any write so later reads hit the DB). */
export function clearMemo(): void {
  const ctx = storage.getStore();
  if (ctx) ctx.memo.clear();
}

/**
 * Drops memo entries whose key starts with `prefix`. Used when a write path
 * (e.g. an RPC) mutates only a subset of tables and a full clearMemo would
 * discard still-valid cached reads.
 */
export function memoDeletePrefix(prefix: string): void {
  const ctx = storage.getStore();
  if (!ctx) return;
  for (const key of [...ctx.memo.keys()]) {
    if (key.startsWith(prefix)) ctx.memo.delete(key);
  }
}
