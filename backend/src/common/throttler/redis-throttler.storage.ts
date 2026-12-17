import { Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface.js';
import { RedisService } from '../../database/redis.service.js';

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (!this.redis.isAvailable()) {
      return {
        totalHits: 1,
        timeToExpire: ttl,
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }

    const fullKey = `throttler:${throttlerName}:${key}`;
    const result = await this.redis.checkRateLimit(fullKey, limit, ttl);

    const isBlocked = result.count > limit;
    const timeToBlockExpire = isBlocked ? blockDuration : 0;

    return {
      totalHits: result.count,
      timeToExpire: result.ttl,
      isBlocked,
      timeToBlockExpire,
    };
  }
}
