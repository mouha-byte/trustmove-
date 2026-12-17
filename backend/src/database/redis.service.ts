import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  Inject,
} from '@nestjs/common';
import type { RedisClientLike } from './redis-client.js';
import { withTimeout } from './redis-client.js';
import {
  recordRedis,
  recordCacheHit,
  recordCacheMiss,
  recordCacheError,
} from '../common/telemetry/request-metrics.js';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private isShuttingDown = false;
  /** In-process single-flight: dedupes concurrent getOrSet for one key. */
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    @Inject('REDIS_CLIENT') private readonly client: RedisClientLike | null,
  ) {}

  /** Times a Redis round trip into the per-request metrics context. */
  private async measure<T>(fn: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      recordRedis(performance.now() - start);
    }
  }

  async onModuleInit() {
    if (!this.client) {
      this.logger.warn(
        'Redis client not available - caching and rate limiting will not work',
      );
      return;
    }
    try {
      await withTimeout(this.client.ping(), 3000, 'Redis ping');
      this.logger.log('RedisService initialized successfully');
    } catch (error) {
      this.logger.error(
        `RedisService initialization failed: ${(error as Error).message}`,
      );
    }
  }

  async onModuleDestroy() {
    this.isShuttingDown = true;
    // Note: The main RedisModule handles the actual disconnect
    this.logger.log('RedisService shutdown');
  }

  private checkClient(): RedisClientLike {
    if (!this.client) {
      throw new Error(
        'Redis is not configured or unavailable. Set REDIS_ENABLED=true and ensure Redis is running.',
      );
    }
    if (this.isShuttingDown) {
      throw new Error('Redis is shutting down');
    }
    return this.client;
  }

  isAvailable(): boolean {
    return this.client !== null && !this.isShuttingDown;
  }

  async healthCheck(): Promise<{
    healthy: boolean;
    latencyMs?: number;
    error?: string;
  }> {
    if (!this.client) {
      return { healthy: false, error: 'Redis client not initialized' };
    }
    if (this.isShuttingDown) {
      return { healthy: false, error: 'Redis is shutting down' };
    }
    try {
      const start = Date.now();
      await withTimeout(this.client.ping(), 3000, 'Redis health ping');
      return { healthy: true, latencyMs: Date.now() - start };
    } catch (error) {
      return { healthy: false, error: (error as Error).message };
    }
  }

  // ============================================
  // BASIC OPERATIONS
  // ============================================

  async get(key: string): Promise<string | null> {
    const client = this.checkClient();
    return this.measure(() => client.get(key));
  }

  async set(key: string, value: string): Promise<void> {
    const client = this.checkClient();
    await this.measure(() => client.set(key, value));
  }

  async setEx(key: string, ttlSeconds: number, value: string): Promise<void> {
    const client = this.checkClient();
    await this.measure(() => client.setEx(key, ttlSeconds, value));
  }

  async setNx(key: string, value: string): Promise<boolean> {
    const client = this.checkClient();
    const result = await this.measure(() =>
      client.set(key, value, { NX: true }),
    );
    return result === 'OK';
  }

  async setNxWithExpiry(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const client = this.checkClient();
    const result = await this.measure(() =>
      client.set(key, value, { NX: true, EX: ttlSeconds }),
    );
    return result === 'OK';
  }

  async del(key: string): Promise<number> {
    const client = this.checkClient();
    return this.measure(() => client.del(key));
  }

  async delMultiple(keys: string[]): Promise<number> {
    const client = this.checkClient();
    if (keys.length === 0) return 0;
    return this.measure(() => client.del(keys));
  }

  async exists(key: string): Promise<boolean> {
    const client = this.checkClient();
    return (await client.exists(key)) === 1;
  }

  async expire(key: string, ttlSeconds: number): Promise<boolean> {
    const client = this.checkClient();
    return (await client.expire(key, ttlSeconds)) === 1;
  }

  async ttl(key: string): Promise<number> {
    const client = this.checkClient();
    return client.ttl(key);
  }

  async incr(key: string): Promise<number> {
    const client = this.checkClient();
    return client.incr(key);
  }

  async decr(key: string): Promise<number> {
    const client = this.checkClient();
    return client.decr(key);
  }

  async incrBy(key: string, amount: number): Promise<number> {
    const client = this.checkClient();
    return client.incrBy(key, amount);
  }

  // ============================================
  // JSON HELPERS
  // ============================================

  async getJson<T>(key: string): Promise<T | null> {
    const data = await this.get(key);
    if (!data) return null;
    try {
      return JSON.parse(data) as T;
    } catch {
      return null;
    }
  }

  async setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttlSeconds) {
      await this.setEx(key, ttlSeconds, serialized);
    } else {
      await this.set(key, serialized);
    }
  }

  // ============================================
  // CACHE HELPERS (with automatic JSON serialization)
  // ============================================

  async getCache<T>(key: string): Promise<T | null> {
    return this.getJson<T>(key);
  }

  async setCache<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.setJson(key, value, ttlSeconds);
  }

  async deleteCache(key: string): Promise<void> {
    await this.del(key);
  }

  async invalidateCache(pattern: string): Promise<number> {
    const client = this.checkClient();
    const keys: string[] = [];
    for await (const key of client.scanIterator({
      MATCH: pattern,
      COUNT: 100,
    })) {
      keys.push(String(key));
    }
    if (keys.length > 0) {
      return this.measure(() => client.del(keys));
    }
    return 0;
  }

  // ============================================
  // GET-OR-SET WITH STAMPEDE PROTECTION
  // ============================================

  /**
   * Cache-aside read: returns the JSON value stored at `key`, or computes it
   * via `factory`, stores it with `ttlSeconds` and returns it.
   *
   * Semantics:
   *  - Redis unavailable or any Redis error -> `factory()` runs directly
   *    (Supabase stays the source of truth; caching is best-effort).
   *  - Concurrent callers for the same key are single-flighted in-process;
   *    across instances a short-lived NX lock makes losers poll the key a
   *    few times before computing themselves (last writer wins — the value
   *    always comes from the factory/DB, never from stale cache).
   *  - The factory's own errors propagate to the caller unchanged; a failed
   *    cache write is swallowed and counted, never fails the read.
   */
  async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    factory: () => Promise<T>,
  ): Promise<T> {
    if (!this.isAvailable()) {
      return factory();
    }
    const pending = this.inflight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }
    const promise = this.getOrSetInner(key, ttlSeconds, factory).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  private async getOrSetInner<T>(
    key: string,
    ttlSeconds: number,
    factory: () => Promise<T>,
  ): Promise<T> {
    try {
      const cached = await this.getJson<T>(key);
      if (cached !== null && cached !== undefined) {
        recordCacheHit();
        return cached;
      }
      recordCacheMiss();
    } catch {
      recordCacheError();
    }

    // Cross-instance stampede guard: only the lock winner computes and
    // fills; losers poll briefly, then compute anyway if nothing appeared.
    const lockKey = `lock:cache:${key}`;
    let locked = false;
    try {
      locked = await this.setNxWithExpiry(
        lockKey,
        '1',
        Math.max(5, Math.min(ttlSeconds, 30)),
      );
    } catch {
      recordCacheError();
    }

    if (!locked) {
      for (let i = 0; i < 3; i += 1) {
        await new Promise((r) => setTimeout(r, 80));
        try {
          const cached = await this.getJson<T>(key);
          if (cached !== null && cached !== undefined) {
            recordCacheHit();
            return cached;
          }
        } catch {
          recordCacheError();
          break;
        }
      }
    }

    try {
      const value = await factory();
      try {
        await this.setJson(key, value, ttlSeconds);
      } catch {
        recordCacheError();
      }
      return value;
    } finally {
      if (locked) {
        await this.del(lockKey).catch(() => undefined);
      }
    }
  }

  // ============================================
  // RATE LIMITING HELPERS
  // ============================================

  /**
   * Fixed-window rate limit check, executed as ONE atomic Lua round trip.
   *
   * Semantics are identical to the previous INCR → EXPIRE → TTL sequence:
   * the counter is incremented, the window expiry is (re)set only on the
   * first hit, and the remaining TTL is returned so callers can report
   * `Retry-After`. Collapsing the three commands into a single EVAL removes
   * two sequential network round trips per request — significant when the
   * transport is Upstash REST (one HTTPS call per command).
   */
  async checkRateLimit(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; count: number; ttl: number }> {
    const client = this.checkClient();
    const script = `
      local count = redis.call('INCR', KEYS[1])
      local window = tonumber(ARGV[1])
      if count == 1 then
        redis.call('EXPIRE', KEYS[1], window)
      end
      local ttl = redis.call('TTL', KEYS[1])
      if ttl < 0 then ttl = window end
      return {count, ttl}
    `;
    const result = (await this.measure(() =>
      client.eval(script, {
        keys: [key],
        arguments: [String(windowSeconds)],
      }),
    )) as unknown;

    // node-redis returns [count, ttl]; Upstash REST returns the same array.
    // Tolerate scalar/string shapes defensively.
    const pair = Array.isArray(result) ? result : [result, windowSeconds];
    const count = Number(pair[0] ?? 1);
    const rawTtl = Number(pair[1] ?? windowSeconds);
    const ttl = rawTtl > 0 ? rawTtl : windowSeconds;
    return {
      allowed: count <= limit,
      count,
      ttl,
    };
  }

  async checkRateLimitSlidingWindow(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; count: number }> {
    const client = this.checkClient();
    const now = Date.now();
    const windowStart = now - windowSeconds * 1000;

    // Use sorted set for sliding window
    const script = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])
      local window_start = tonumber(ARGV[2])
      local limit = tonumber(ARGV[3])

      -- Remove expired entries
      redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)

      -- Count current entries
      local count = redis.call('ZCARD', key)

      if count >= limit then
        return {0, count}
      end

      -- Add current request
      redis.call('ZADD', key, now, now .. '-' .. math.random())
      redis.call('EXPIRE', key, ARGV[4])

      return {1, count + 1}
    `;

    const result = (await client.eval(script, {
      keys: [key],
      arguments: [
        now.toString(),
        windowStart.toString(),
        limit.toString(),
        windowSeconds.toString(),
      ],
    })) as number[];

    return {
      allowed: result[0] === 1,
      count: result[1],
    };
  }

  // ============================================
  // DISTRIBUTED LOCK HELPERS
  // ============================================

  async acquireLock(key: string, ttlSeconds: number = 30): Promise<boolean> {
    const client = this.checkClient();
    const lockKey = `lock:${key}`;
    const result = await client.set(lockKey, '1', { NX: true, EX: ttlSeconds });
    return result === 'OK';
  }

  async releaseLock(key: string): Promise<void> {
    const client = this.checkClient();
    const lockKey = `lock:${key}`;
    await client.del(lockKey);
  }

  async extendLock(key: string, ttlSeconds: number = 30): Promise<boolean> {
    const client = this.checkClient();
    const lockKey = `lock:${key}`;
    return (await client.expire(lockKey, ttlSeconds)) === 1;
  }

  // ============================================
  // PATTERN OPERATIONS
  // ============================================

  async keys(pattern: string): Promise<string[]> {
    const client = this.checkClient();
    const keys: string[] = [];
    for await (const key of client.scanIterator({
      MATCH: pattern,
      COUNT: 100,
    })) {
      keys.push(String(key));
    }
    return keys;
  }

  async deleteByPattern(pattern: string): Promise<number> {
    const keys = await this.keys(pattern);
    if (keys.length === 0) return 0;
    return this.delMultiple(keys);
  }

  // ============================================
  // HASH OPERATIONS
  // ============================================

  async hSet(key: string, field: string, value: string): Promise<number> {
    const client = this.checkClient();
    return client.hSet(key, field, value);
  }

  async hGet(key: string, field: string): Promise<string | null> {
    const client = this.checkClient();
    return client.hGet(key, field);
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    const client = this.checkClient();
    return client.hGetAll(key);
  }

  async hDel(key: string, fields: string | string[]): Promise<number> {
    const client = this.checkClient();
    return client.hDel(key, fields);
  }

  // ============================================
  // LIST OPERATIONS
  // ============================================

  async lPush(key: string, ...values: string[]): Promise<number> {
    const client = this.checkClient();
    return client.lPush(key, values);
  }

  async rPush(key: string, ...values: string[]): Promise<number> {
    const client = this.checkClient();
    return client.rPush(key, values);
  }

  async lPop(key: string): Promise<string | null> {
    const client = this.checkClient();
    return client.lPop(key);
  }

  async rPop(key: string): Promise<string | null> {
    const client = this.checkClient();
    return client.rPop(key);
  }

  async lRange(key: string, start: number, stop: number): Promise<string[]> {
    const client = this.checkClient();
    return client.lRange(key, start, stop);
  }

  async lLen(key: string): Promise<number> {
    const client = this.checkClient();
    return client.lLen(key);
  }

  // ============================================
  // SORTED SET OPERATIONS
  // ============================================

  async zAdd(key: string, score: number, member: string): Promise<number> {
    const client = this.checkClient();
    return client.zAdd(key, { score, value: member });
  }

  async zRange(key: string, start: number, stop: number): Promise<string[]> {
    const client = this.checkClient();
    return client.zRange(key, start, stop);
  }

  async zRangeByScore(
    key: string,
    min: number,
    max: number,
  ): Promise<string[]> {
    const client = this.checkClient();
    return client.zRangeByScore(key, min, max);
  }

  async zRem(key: string, member: string): Promise<number> {
    const client = this.checkClient();
    return client.zRem(key, member);
  }

  async zCard(key: string): Promise<number> {
    const client = this.checkClient();
    return client.zCard(key);
  }

  // ============================================
  // PUBSUB (for real-time features)
  // ============================================

  async publish(channel: string, message: string): Promise<number> {
    const client = this.checkClient();
    return client.publish(channel, message);
  }

  async subscribe(
    channel: string,
    callback: (message: string) => void,
  ): Promise<void> {
    const client = this.checkClient();
    if (!client.subscribe) {
      throw new Error('Pub/sub is not supported by the configured Redis transport');
    }
    await client.subscribe(channel, callback);
  }
}
