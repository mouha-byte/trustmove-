import {
  Module,
  Global,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { redisConfig } from '../config/redis.config.js';
import {
  createRedisClient,
  RedisClientLike,
  withTimeout,
} from './redis-client.js';
import { RedisService } from './redis.service.js';
import { AppCacheService } from './app-cache.service.js';

export { RedisService } from './redis.service.js';
export { AppCacheService, APP_CACHE_TTL } from './app-cache.service.js';
export type { RedisClientLike } from './redis-client.js';

@Global()
@Module({
  imports: [ConfigModule.forFeature(redisConfig)],
  providers: [
    {
      provide: 'REDIS_CLIENT',
      useFactory: async (
        configService: ConfigService,
      ): Promise<RedisClientLike | null> => {
        const config = configService.get('redis')!;
        const logger = new Logger('RedisModule');
        const nodeEnv = configService.get<string>('app.nodeEnv', 'development');

        if (!config.enabled) {
          const msg =
            'Redis is disabled. Set UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN ' +
            '(Upstash REST) or REDIS_ENABLED=true with REDIS_URL/REDIS_HOST ' +
            '(TCP) to enable caching, OTP storage and rate limiting.';
          if (nodeEnv === 'production') {
            logger.error(msg);
          } else {
            logger.warn(msg);
          }
          return null;
        }

        const client = await createRedisClient({
          provider: config.provider ?? 'tcp',
          upstashUrl: config.upstashUrl,
          upstashToken: config.upstashToken,
          host: config.host,
          port: config.port,
          username: config.username,
          password: config.password,
          db: config.db,
          connectTimeout: config.connectTimeout,
          maxRetries: config.maxRetries,
          tlsEnabled: config.tlsEnabled,
        });

        if (!client && nodeEnv === 'production') {
          logger.error(
            'Redis is enabled but the connection failed. OTP storage, ' +
              'password-reset challenges and Redis-backed rate limiting are ' +
              'UNAVAILABLE until Redis recovers (health endpoint reports unhealthy).',
          );
        }

        return client;
      },
      inject: [ConfigService],
    },
    {
      provide: 'REDIS_PASSWORD_RESET_SERVICE',
      useFactory: (
        client: RedisClientLike | null,
        configService: ConfigService,
      ) => {
        const config = configService.get('redis')!;
        return new PasswordResetRedisService(client, config);
      },
      inject: ['REDIS_CLIENT', ConfigService],
    },
    {
      // Same namespaced KV store, different key prefix: account-deletion
      // challenges/tokens can never collide with or be replayed as
      // password-reset credentials (and vice versa).
      provide: 'DELETION_AUTH_REDIS_SERVICE',
      useFactory: (
        client: RedisClientLike | null,
        configService: ConfigService,
      ) => {
        const config = configService.get('redis')!;
        return new PasswordResetRedisService(
          client,
          config,
          'trustmove:account-deletion',
        );
      },
      inject: ['REDIS_CLIENT', ConfigService],
    },
    {
      // Same namespaced KV store, different key prefix: email-change OTP
      // challenges can never collide with or be replayed as password-reset,
      // account-deletion or registration credentials (and vice versa).
      provide: 'EMAIL_CHANGE_REDIS_SERVICE',
      useFactory: (
        client: RedisClientLike | null,
        configService: ConfigService,
      ) => {
        const config = configService.get('redis')!;
        return new PasswordResetRedisService(
          client,
          config,
          'trustmove:email-change',
        );
      },
      inject: ['REDIS_CLIENT', ConfigService],
    },
    {
      // Same namespaced KV store, different key prefix: authenticated
      // password-change OTPs and change-authorization tokens can never be
      // replayed as password-reset, account-deletion or email-change
      // credentials (and vice versa).
      provide: 'PASSWORD_CHANGE_REDIS_SERVICE',
      useFactory: (
        client: RedisClientLike | null,
        configService: ConfigService,
      ) => {
        const config = configService.get('redis')!;
        return new PasswordResetRedisService(
          client,
          config,
          'trustmove:password-change',
        );
      },
      inject: ['REDIS_CLIENT', ConfigService],
    },
    RedisService,
    AppCacheService,
  ],
  exports: [
    'REDIS_CLIENT',
    'REDIS_PASSWORD_RESET_SERVICE',
    'DELETION_AUTH_REDIS_SERVICE',
    'EMAIL_CHANGE_REDIS_SERVICE',
    'PASSWORD_CHANGE_REDIS_SERVICE',
    RedisService,
    AppCacheService,
  ],
})
export class RedisModule {}

export class PasswordResetRedisService
  implements OnModuleInit, OnModuleDestroy
{
  public readonly client: RedisClientLike | null;
  private readonly config: ReturnType<typeof redisConfig>;
  private readonly keyPrefix: string;
  private readonly logger = new Logger(PasswordResetRedisService.name);
  private isShuttingDown = false;

  constructor(
    client: RedisClientLike | null,
    config: ReturnType<typeof redisConfig>,
    keyPrefix = 'trustmove:password-reset',
  ) {
    this.client = client;
    this.config = config;
    this.keyPrefix = keyPrefix;
  }

  async onModuleInit() {
    if (!this.client) {
      this.logger.warn(
        'Redis client not available - PasswordResetOtpService will use its configured fallback store (in-memory in development; production requires a working Redis).',
      );
      return;
    }
    try {
      await withTimeout(this.client.ping(), 3000, 'PasswordReset Redis ping');
      this.logger.log('PasswordResetRedisService initialized successfully');
    } catch (error) {
      this.logger.error(
        `PasswordResetRedisService initialization failed: ${(error as Error).message}`,
      );
    }
  }

  async onModuleDestroy() {
    this.isShuttingDown = true;
    if (this.client && this.client.isOpen) {
      try {
        await this.client.quit();
        this.logger.log('Redis client disconnected gracefully');
      } catch (error) {
        this.logger.error(
          `Error during Redis disconnect: ${(error as Error).message}`,
        );
      }
    }
  }

  private checkClient(): RedisClientLike {
    if (!this.client) {
      throw new Error(
        'Redis is not configured or unavailable. Set UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN or REDIS_ENABLED=true and ensure Redis is reachable.',
      );
    }
    if (this.isShuttingDown) {
      throw new Error('Redis is shutting down');
    }
    return this.client;
  }

  async createOtpChallenge(params: {
    challengeId: string;
    userId: string;
    email: string;
    otpHash: string;
    maxAttempts: number;
  }): Promise<void> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:otp:${params.challengeId}`;
    const value = JSON.stringify({
      userId: params.userId,
      email: params.email,
      otpHash: params.otpHash,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      createdAt: new Date().toISOString(),
    });
    await client.setEx(key, this.config.passwordResetOtpTtlSeconds, value);
  }

  async getOtpChallenge(challengeId: string): Promise<{
    userId: string;
    email: string;
    otpHash: string;
    attempts: number;
    maxAttempts: number;
    createdAt: string;
  } | null> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:otp:${challengeId}`;
    const data = await client.get(key);
    if (!data) return null;
    return JSON.parse(data);
  }

  async verifyOtpChallenge(params: {
    challengeId: string;
    email: string;
    otpHash: string;
  }): Promise<{
    success: boolean;
    consumed: boolean;
    remainingAttempts: number;
  }> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:otp:${params.challengeId}`;

    const script = `
      local data = redis.call('GET', KEYS[1])
      if not data then
        return {0, 0, 0, 'NOT_FOUND'}
      end
      local challenge = cjson.decode(data)
      if challenge.email ~= ARGV[1] then
        return {0, 0, 0, 'EMAIL_MISMATCH'}
      end
      if challenge.otpHash ~= ARGV[2] then
        challenge.attempts = challenge.attempts + 1
        redis.call('SET', KEYS[1], cjson.encode(challenge), 'EX', ARGV[3])
        return {0, 0, challenge.maxAttempts - challenge.attempts, 'INVALID_OTP'}
      end
      if challenge.attempts >= challenge.maxAttempts then
        return {0, 0, 0, 'MAX_ATTEMPTS'}
      end
      redis.call('DEL', KEYS[1])
      return {1, 1, 0, 'SUCCESS'}
    `;

    const result = (await client.eval(script, {
      keys: [key],
      arguments: [
        params.email,
        params.otpHash,
        this.config.passwordResetOtpTtlSeconds.toString(),
      ],
    })) as (number | string)[];

    const [success, consumed, remainingAttempts] = result.map((v) =>
      typeof v === 'string' ? Number(v) : v,
    );
    return {
      success: success === 1,
      consumed: consumed === 1,
      remainingAttempts,
    };
  }

  async incrementOtpAttempts(challengeId: string): Promise<number | null> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:otp:${challengeId}`;
    const data = await client.get(key);
    if (!data) return null;

    const challenge = JSON.parse(data);
    challenge.attempts += 1;
    await client.setEx(
      key,
      this.config.passwordResetOtpTtlSeconds,
      JSON.stringify(challenge),
    );
    return challenge.attempts;
  }

  async deleteOtpChallenge(challengeId: string): Promise<void> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:otp:${challengeId}`;
    await client.del(key);
  }

  async deleteOtpChallengesByEmail(email: string): Promise<void> {
    const client = this.checkClient();
    const pattern = `${this.keyPrefix}:otp:*`;
    const keys: string[] = [];
    for await (const key of client.scanIterator({
      MATCH: pattern,
      COUNT: 100,
    })) {
      const keyStr = String(key);
      const data = await client.get(keyStr);
      if (data) {
        const challenge = JSON.parse(data);
        if (challenge.email === email) {
          keys.push(keyStr);
        }
      }
    }
    if (keys.length > 0) {
      await client.del(keys);
    }
  }

  async createResetToken(params: {
    tokenHash: string;
    userId: string;
    email: string;
  }): Promise<void> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:token:${params.tokenHash}`;
    const value = JSON.stringify({
      userId: params.userId,
      email: params.email,
      consumed: false,
      createdAt: new Date().toISOString(),
    });
    await client.setEx(
      key,
      this.config.passwordResetAuthTokenTtlSeconds,
      value,
    );
  }

  async getResetToken(tokenHash: string): Promise<{
    userId: string;
    email: string;
    consumed: boolean;
    createdAt: string;
  } | null> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:token:${tokenHash}`;
    const data = await client.get(key);
    if (!data) return null;
    return JSON.parse(data);
  }

  async consumeResetToken(tokenHash: string): Promise<boolean> {
    const client = this.checkClient();
    const key = `${this.keyPrefix}:token:${tokenHash}`;
    const data = await client.get(key);
    if (!data) return false;

    const token = JSON.parse(data);
    if (token.consumed) return false;

    token.consumed = true;
    await client.setEx(
      key,
      this.config.passwordResetAuthTokenTtlSeconds,
      JSON.stringify(token),
    );
    return true;
  }

  async deleteResetTokensByUserId(userId: string): Promise<void> {
    const client = this.checkClient();
    const pattern = `${this.keyPrefix}:token:*`;
    const keys: string[] = [];
    for await (const key of client.scanIterator({
      MATCH: pattern,
      COUNT: 100,
    })) {
      const keyStr = String(key);
      const data = await client.get(keyStr);
      if (data) {
        const token = JSON.parse(data);
        if (token.userId === userId) {
          keys.push(keyStr);
        }
      }
    }
    if (keys.length > 0) {
      await client.del(keys);
    }
  }

  async checkRateLimit(
    email: string,
  ): Promise<{ allowed: boolean; count: number }> {
    const client = this.checkClient();
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:ratelimit:${normalizedEmail}`;
    const count = await client.incr(key);

    if (count === 1) {
      await client.expire(key, 3600);
    }

    return {
      allowed: count <= this.config.passwordResetRateLimitPerHour,
      count,
    };
  }

  async checkResendCooldown(
    email: string,
  ): Promise<{ allowed: boolean; remainingSeconds: number }> {
    const client = this.checkClient();
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:cooldown:${normalizedEmail}`;
    const ttl = await client.ttl(key);

    if (ttl > 0) {
      return { allowed: false, remainingSeconds: ttl };
    }
    return { allowed: true, remainingSeconds: 0 };
  }

  async setResendCooldown(email: string): Promise<void> {
    const client = this.checkClient();
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:cooldown:${normalizedEmail}`;
    await client.setEx(
      key,
      this.config.passwordResetResendCooldownSeconds,
      '1',
    );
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
      await withTimeout(this.client.ping(), 3000, 'PasswordReset Redis health ping');
      return { healthy: true, latencyMs: Date.now() - start };
    } catch (error) {
      return { healthy: false, error: (error as Error).message };
    }
  }
}
