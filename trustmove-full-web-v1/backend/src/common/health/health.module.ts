import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './health.controller.js';
import { RedisModule } from '../../database/redis.module.js';
import { SupabaseModule } from '../../database/supabase.module.js';

@Module({
  imports: [ConfigModule, RedisModule, SupabaseModule],
  controllers: [HealthController],
})
export class HealthModule {}
