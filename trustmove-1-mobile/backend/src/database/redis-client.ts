import { Logger } from '@nestjs/common';
import { RedisClientType, createClient } from 'redis';
import { Redis as UpstashRedis } from '@upstash/redis';

/**
 * Minimal Redis client contract shared by RedisService and
 * PasswordResetRedisService. Two transports implement it:
 *  - NodeRedisAdapter: node-redis TCP client (REDIS_URL / REDIS_HOST ...)
 *  - UpstashRedisAdapter: @upstash/redis REST client
 *    (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
 */
export interface RedisSetOptions {
  NX?: boolean;
  EX?: number;
}

export interface RedisEvalOptions {
  keys: string[];
  arguments: string[];
}

export interface RedisScanOptions {
  MATCH: string;
  COUNT: number;
}

export interface RedisClientLike {
  readonly isOpen: boolean;
  ping(): Promise<string>;
  quit(): Promise<void>;
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    options?: RedisSetOptions,
  ): Promise<string | null>;
  setEx(key: string, seconds: number, value: string): Promise<unknown>;
  del(keys: string | string[]): Promise<number>;
  exists(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  incrBy(key: string, amount: number): Promise<number>;
  eval(script: string, options: RedisEvalOptions): Promise<unknown>;
  scanIterator(options: RedisScanOptions): AsyncIterable<string>;
  hSet(key: string, field: string, value: string): Promise<number>;
  hGet(key: string, field: string): Promise<string | null>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hDel(key: string, fields: string | string[]): Promise<number>;
  lPush(key: string, elements: string | string[]): Promise<number>;
  rPush(key: string, elements: string | string[]): Promise<number>;
  lPop(key: string): Promise<string | null>;
  rPop(key: string): Promise<string | null>;
  lRange(key: string, start: number, stop: number): Promise<string[]>;
  lLen(key: string): Promise<number>;
  zAdd(
    key: string,
    member: { score: number; value: string },
  ): Promise<number>;
  zRange(key: string, start: number, stop: number): Promise<string[]>;
  zRangeByScore(key: string, min: number, max: number): Promise<string[]>;
  zRem(key: string, member: string): Promise<number>;
  zCard(key: string): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
  subscribe?(
    channel: string,
    listener: (message: string) => void,
  ): Promise<unknown>;
}

export interface RedisClientConfig {
  provider: 'upstash' | 'tcp';
  upstashUrl?: string;
  upstashToken?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  db?: number;
  connectTimeout?: number;
  maxRetries?: number;
  tlsEnabled?: boolean;
}

const logger = new Logger('RedisClient');

/**
 * Bound a startup probe so a hung network call can never block Nest
 * bootstrap (and therefore the Render deploy health check) indefinitely.
 * The underlying promise is left running; it is not cancelled.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

class NodeRedisAdapter implements RedisClientLike {
  constructor(private readonly client: RedisClientType) {}

  get isOpen(): boolean {
    return this.client.isOpen;
  }

  ping(): Promise<string> {
    return this.client.ping();
  }

  async quit(): Promise<void> {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  set(
    key: string,
    value: string,
    options?: RedisSetOptions,
  ): Promise<string | null> {
    return this.client.set(key, value, options as never);
  }

  setEx(key: string, seconds: number, value: string): Promise<unknown> {
    return this.client.setEx(key, seconds, value);
  }

  del(keys: string | string[]): Promise<number> {
    return this.client.del(keys as never);
  }

  exists(key: string): Promise<number> {
    return this.client.exists(key);
  }

  expire(key: string, seconds: number): Promise<number> {
    return this.client.expire(key, seconds);
  }

  ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  incr(key: string): Promise<number> {
    return this.client.incr(key);
  }

  decr(key: string): Promise<number> {
    return this.client.decr(key);
  }

  incrBy(key: string, amount: number): Promise<number> {
    return this.client.incrBy(key, amount);
  }

  eval(script: string, options: RedisEvalOptions): Promise<unknown> {
    return this.client.eval(script, {
      keys: options.keys,
      arguments: options.arguments,
    }) as Promise<unknown>;
  }

  scanIterator(options: RedisScanOptions): AsyncIterable<string> {
    return this.client.scanIterator({
      MATCH: options.MATCH,
      COUNT: options.COUNT,
    }) as AsyncIterable<string>;
  }

  hSet(key: string, field: string, value: string): Promise<number> {
    return this.client.hSet(key, field, value);
  }

  hGet(key: string, field: string): Promise<string | null> {
    return this.client.hGet(key, field);
  }

  hGetAll(key: string): Promise<Record<string, string>> {
    return this.client.hGetAll(key) as Promise<Record<string, string>>;
  }

  hDel(key: string, fields: string | string[]): Promise<number> {
    return this.client.hDel(key, fields as never);
  }

  lPush(key: string, elements: string | string[]): Promise<number> {
    const list = Array.isArray(elements) ? elements : [elements];
    return this.client.lPush(key, list as never);
  }

  rPush(key: string, elements: string | string[]): Promise<number> {
    const list = Array.isArray(elements) ? elements : [elements];
    return this.client.rPush(key, list as never);
  }

  lPop(key: string): Promise<string | null> {
    return this.client.lPop(key) as Promise<string | null>;
  }

  rPop(key: string): Promise<string | null> {
    return this.client.rPop(key) as Promise<string | null>;
  }

  lRange(key: string, start: number, stop: number): Promise<string[]> {
    return this.client.lRange(key, start, stop) as Promise<string[]>;
  }

  lLen(key: string): Promise<number> {
    return this.client.lLen(key);
  }

  zAdd(
    key: string,
    member: { score: number; value: string },
  ): Promise<number> {
    return this.client.zAdd(key, { score: member.score, value: member.value });
  }

  zRange(key: string, start: number, stop: number): Promise<string[]> {
    return this.client.zRange(key, start, stop) as Promise<string[]>;
  }

  zRangeByScore(key: string, min: number, max: number): Promise<string[]> {
    return this.client.zRangeByScore(key, min, max) as Promise<string[]>;
  }

  zRem(key: string, member: string): Promise<number> {
    return this.client.zRem(key, member);
  }

  zCard(key: string): Promise<number> {
    return this.client.zCard(key);
  }

  publish(channel: string, message: string): Promise<number> {
    return this.client.publish(channel, message);
  }

  async subscribe(
    channel: string,
    listener: (message: string) => void,
  ): Promise<unknown> {
    // A dedicated connection is required: SUBSCRIBE puts a node-redis
    // connection into subscriber mode and it can no longer issue commands.
    const subscriber = this.client.duplicate();
    await subscriber.connect();
    return subscriber.subscribe(channel, (message: string) =>
      listener(message),
    );
  }
}

class UpstashRedisAdapter implements RedisClientLike {
  private readonly client: UpstashRedis;

  constructor(url: string, token: string) {
    // automaticDeserialization=false keeps `get` returning raw strings so
    // stored JSON payloads behave exactly like node-redis GET results.
    this.client = new UpstashRedis({
      url,
      token,
      automaticDeserialization: false,
    });
  }

  get isOpen(): boolean {
    // REST transport is stateless; "open" means configured.
    return true;
  }

  async ping(): Promise<string> {
    return String(await this.client.ping());
  }

  async quit(): Promise<void> {
    // Nothing to close for a REST client.
  }

  async get(key: string): Promise<string | null> {
    const value = await this.client.get(key);
    return value == null ? null : String(value);
  }

  async set(
    key: string,
    value: string,
    options?: RedisSetOptions,
  ): Promise<string | null> {
    const opts: Record<string, unknown> = {};
    if (options?.EX) opts.ex = options.EX;
    if (options?.NX) opts.nx = true;
    const result = await this.client.set(key, value, opts as never);
    return result == null ? null : String(result);
  }

  setEx(key: string, seconds: number, value: string): Promise<unknown> {
    return this.client.setex(key, seconds, value);
  }

  async del(keys: string | string[]): Promise<number> {
    const list = Array.isArray(keys) ? keys : [keys];
    if (list.length === 0) return 0;
    return Number(await this.client.del(...list));
  }

  async exists(key: string): Promise<number> {
    return Number(await this.client.exists(key));
  }

  async expire(key: string, seconds: number): Promise<number> {
    return Number(await this.client.expire(key, seconds));
  }

  async ttl(key: string): Promise<number> {
    return Number(await this.client.ttl(key));
  }

  async incr(key: string): Promise<number> {
    return Number(await this.client.incr(key));
  }

  async decr(key: string): Promise<number> {
    return Number(await this.client.decr(key));
  }

  async incrBy(key: string, amount: number): Promise<number> {
    return Number(await this.client.incrby(key, amount));
  }

  async eval(script: string, options: RedisEvalOptions): Promise<unknown> {
    return this.client.eval(script, options.keys, options.arguments as never);
  }

  async *scanIterator(options: RedisScanOptions): AsyncIterable<string> {
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(cursor, {
        match: options.MATCH,
        count: options.COUNT,
      });
      cursor = String(next);
      for (const key of keys ?? []) {
        yield String(key);
      }
    } while (cursor !== '0');
  }

  async hSet(key: string, field: string, value: string): Promise<number> {
    return Number(await this.client.hset(key, { [field]: value }));
  }

  async hGet(key: string, field: string): Promise<string | null> {
    const value = await this.client.hget(key, field);
    return value == null ? null : String(value);
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    const all = await this.client.hgetall(key);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(all ?? {})) {
      out[k] = String(v);
    }
    return out;
  }

  async hDel(key: string, fields: string | string[]): Promise<number> {
    const list = Array.isArray(fields) ? fields : [fields];
    if (list.length === 0) return 0;
    return Number(await this.client.hdel(key, ...list));
  }

  async lPush(key: string, elements: string | string[]): Promise<number> {
    const list = Array.isArray(elements) ? elements : [elements];
    return Number(await this.client.lpush(key, ...list));
  }

  async rPush(key: string, elements: string | string[]): Promise<number> {
    const list = Array.isArray(elements) ? elements : [elements];
    return Number(await this.client.rpush(key, ...list));
  }

  async lPop(key: string): Promise<string | null> {
    const value = await this.client.lpop(key);
    return value == null ? null : String(value);
  }

  async rPop(key: string): Promise<string | null> {
    const value = await this.client.rpop(key);
    return value == null ? null : String(value);
  }

  async lRange(key: string, start: number, stop: number): Promise<string[]> {
    const values = await this.client.lrange(key, start, stop);
    return (values ?? []).map((v) => String(v));
  }

  async lLen(key: string): Promise<number> {
    return Number(await this.client.llen(key));
  }

  async zAdd(
    key: string,
    member: { score: number; value: string },
  ): Promise<number> {
    return Number(
      await this.client.zadd(key, { score: member.score, member: member.value }),
    );
  }

  async zRange(key: string, start: number, stop: number): Promise<string[]> {
    const values = await this.client.zrange(key, start, stop);
    return (values ?? []).map((v) => String(v));
  }

  async zRangeByScore(
    key: string,
    min: number,
    max: number,
  ): Promise<string[]> {
    const values = await this.client.zrange(key, min, max, { byScore: true });
    return (values ?? []).map((v) => String(v));
  }

  async zRem(key: string, member: string): Promise<number> {
    return Number(await this.client.zrem(key, member));
  }

  async zCard(key: string): Promise<number> {
    return Number(await this.client.zcard(key));
  }

  async publish(channel: string, message: string): Promise<number> {
    return Number(await this.client.publish(channel, message));
  }

  subscribe(): Promise<unknown> {
    return Promise.reject(
      new Error('Pub/sub is not supported over the Upstash REST transport'),
    );
  }
}

/**
 * Build the configured Redis client.
 *
 * Selection order:
 *  1. Upstash Redis REST when UPSTASH_REDIS_REST_URL + TOKEN are present.
 *  2. node-redis TCP when provider is 'tcp' and enabled.
 *
 * Returns null when nothing is configured; callers must treat that as
 * "Redis unavailable" and fail safely (never fall back to in-memory
 * stores in production).
 */
export async function createRedisClient(
  config: RedisClientConfig,
): Promise<RedisClientLike | null> {
  if (config.provider === 'upstash') {
    if (!config.upstashUrl || !config.upstashToken) {
      logger.error(
        'Redis provider is "upstash" but UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are missing',
      );
      return null;
    }
    const client = new UpstashRedisAdapter(config.upstashUrl, config.upstashToken);
    try {
      // @upstash/redis fetch has no default timeout and retries with
      // backoff — bound the startup probe so a stalled Upstash endpoint
      // cannot hang application bootstrap.
      await withTimeout(client.ping(), 4000, 'Upstash Redis ping');
      logger.log('Redis connected via Upstash REST');
    } catch (error) {
      logger.error(
        `Failed to reach Upstash Redis: ${(error as Error).message}`,
      );
      return null;
    }
    return client;
  }

  const socket: Record<string, unknown> = {
    host: config.host ?? '127.0.0.1',
    port: config.port ?? 6379,
    connectTimeout: config.connectTimeout ?? 5000,
    reconnectStrategy: (retries: number) => {
        const maxRetries = config.maxRetries ?? 5;
        if (retries > maxRetries) {
          logger.error(`Redis max retries (${maxRetries}) reached. Giving up.`);
          return new Error('Redis max retries reached');
        }
        const delay = Math.min(retries * 200, 5000);
        logger.warn(
          `Redis reconnecting... attempt ${retries}/${maxRetries}, delay ${delay}ms`,
        );
        return delay;
      },
  };
  if (config.tlsEnabled) {
    socket.tls = true;
  }

  const client = createClient({
    socket: socket as never,
    username: config.username,
    password: config.password,
    database: config.db ?? 0,
  });

  client.on('error', (err: Error) => {
    logger.error(`Redis Client Error: ${err.message}`);
  });
  client.on('connect', () => logger.log('Redis Client Connected'));
  client.on('ready', () => logger.log('Redis Client Ready'));
  client.on('reconnecting', () => logger.warn('Redis Client Reconnecting...'));
  client.on('end', () => logger.warn('Redis Client Disconnected'));

  try {
    await withTimeout(
      client.connect(),
      (config.connectTimeout ?? 5000) + 2000,
      'Redis connect',
    );
    logger.log(
      `Redis connected to ${config.host ?? '127.0.0.1'}:${config.port ?? 6379}`,
    );
  } catch (error) {
    logger.error(`Failed to connect to Redis: ${(error as Error).message}`);
    return null;
  }

  return new NodeRedisAdapter(client);
}
