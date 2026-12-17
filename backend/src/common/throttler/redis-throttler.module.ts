import { Module, Global, DynamicModule } from '@nestjs/common';
import {
  ThrottlerModule,
  ThrottlerOptions,
  ThrottlerStorage,
} from '@nestjs/throttler';
import { RedisModule, RedisService } from '../../database/redis.module.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

@Global()
@Module({
  imports: [RedisModule],
  providers: [
    {
      provide: ThrottlerStorage,
      useFactory: (redisService: RedisService) =>
        new RedisThrottlerStorage(redisService),
      inject: [RedisService],
    },
  ],
  exports: [ThrottlerModule, ThrottlerStorage],
})
export class RedisThrottlerModule {
  static forRoot(options: ThrottlerOptions[]): DynamicModule {
    return {
      module: RedisThrottlerModule,
      imports: [ThrottlerModule.forRoot(options)],
    };
  }
}
