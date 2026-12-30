import { Injectable } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface.js';
import { RedisService } from '../../database/redis.service.js';

/** The app-wide limit stays in memory: Redis would slow down every request. */
export const GLOBAL_LIMIT = 100;

/** Strict limits (login, codes…) are counted in Redis, in memory if it is down. */
@Injectable()
export class RedisThrottlerStorage extends ThrottlerStorageService {
  constructor(private readonly redis: RedisService) {
    super();
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (limit < GLOBAL_LIMIT && this.redis.isAvailable()) {
      try {
        const { count, ttl: seconds } = await this.redis.checkRateLimit(
          `throttler:${throttlerName}:${key}`,
          limit,
          Math.ceil(ttl / 1000),
        );
        const isBlocked = count > limit;
        return {
          totalHits: count,
          timeToExpire: seconds,
          isBlocked,
          timeToBlockExpire: isBlocked ? seconds : 0,
        };
      } catch {
        // Redis is down: count in memory instead.
      }
    }
    return super.increment(key, ttl, limit, blockDuration, throttlerName);
  }
}
