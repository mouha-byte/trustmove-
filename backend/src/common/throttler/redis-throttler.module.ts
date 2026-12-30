import { DynamicModule } from '@nestjs/common';
import { ThrottlerModule, ThrottlerOptions } from '@nestjs/throttler';
import { RedisModule, RedisService } from '../../database/redis.module.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

export class RedisThrottlerModule {
  static forRoot(throttlers: ThrottlerOptions[]): DynamicModule {
    return ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({
        throttlers,
        storage: new RedisThrottlerStorage(redis),
      }),
    });
  }
}
