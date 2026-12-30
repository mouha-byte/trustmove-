import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { EmailModule } from '../email/email.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { CommonModule } from '../../common/common.module.js';
import {
  RedisModule,
  PasswordResetRedisService,
} from '../../database/redis.module.js';
import { InMemoryPasswordResetStore } from '../../database/in-memory-password-reset.store.js';
import { PasswordResetOtpService } from './password-reset-otp.service.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountDeletionController } from './account-deletion.controller.js';
import { InMemoryAccountDeletionStore } from '../../database/in-memory-account-deletion.store.js';
import { EmailChangeService } from './email-change.service.js';
import { EmailChangeController } from './email-change.controller.js';
import { InMemoryEmailChangeStore } from '../../database/in-memory-email-change.store.js';
import { PasswordChangeService } from './password-change.service.js';
import { PasswordChangeController } from './password-change.controller.js';
import { InMemoryPasswordChangeStore } from '../../database/in-memory-password-change.store.js';

@Module({
  imports: [ConfigModule, EmailModule, RedisModule, CommonModule, OtpModule],
  providers: [
    AuthService,
    PasswordResetOtpService,
    AccountDeletionService,
    EmailChangeService,
    PasswordChangeService,
    InMemoryPasswordResetStore,
    InMemoryAccountDeletionStore,
    InMemoryEmailChangeStore,
    InMemoryPasswordChangeStore,
    {
      provide: 'PASSWORD_RESET_REDIS_SERVICE',
      useExisting: 'REDIS_PASSWORD_RESET_SERVICE',
    },
    {
      provide: 'DELETION_REDIS_SERVICE',
      useExisting: 'DELETION_AUTH_REDIS_SERVICE',
    },
  ],
  controllers: [
    AuthController,
    AccountDeletionController,
    EmailChangeController,
    PasswordChangeController,
  ],
  exports: [AuthService],
})
export class AuthModule {}
