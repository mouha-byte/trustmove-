import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OtpService } from './otp.service.js';
import { OtpController } from './otp.controller.js';
import { OtpRedisRepository } from './otp.redis.repository.js';
import { EmailOtpProvider } from './providers/email-otp.provider.js';
import { SmsOtpProvider } from './providers/sms-otp.provider.js';
import { RedisModule, RedisService } from '../../database/redis.module.js';
import { EmailModule } from '../email/email.module.js';

@Module({
  imports: [ConfigModule, RedisModule, forwardRef(() => EmailModule)],
  controllers: [OtpController],
  providers: [OtpService, OtpRedisRepository, EmailOtpProvider, SmsOtpProvider],
  exports: [OtpService],
})
export class OtpModule {}
