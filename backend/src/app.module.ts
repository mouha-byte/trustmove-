import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { SupabaseModule } from './database/supabase.module.js';
import { CommonModule } from './common/common.module.js';
import { MiddlewaresModule } from './middlewares/middlewares.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { TransitsModule } from './modules/transits/transits.module.js';
import { OffersModule } from './modules/offers/offers.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { ExecutionDossiersModule } from './modules/execution-dossiers/execution-dossiers.module.js';
import { TrackingModule } from './modules/tracking/tracking.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module.js';
import { ReferenceModule } from './modules/reference/reference.module.js';
import { OtpModule } from './modules/otp/otp.module.js';
import { EmailModule } from './modules/email/email.module.js';
import { MatchingModule } from './modules/matching/matching.module.js';
import { GLOBAL_LIMIT } from './common/throttler/redis-throttler.storage.js';
import { RedisThrottlerModule } from './common/throttler/redis-throttler.module.js';
import { HealthModule } from './common/health/health.module.js';

@Module({
  imports: [
    ConfigModule,
    SupabaseModule,
    CommonModule,
    MiddlewaresModule,
    RedisThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: GLOBAL_LIMIT,
      },
    ]),
    AuthModule,
    UsersModule,
    TransitsModule,
    OffersModule,
    PaymentsModule,
    AdminModule,
    NotificationsModule,
    DocumentsModule,
    ExecutionDossiersModule,
    TrackingModule,
    DashboardModule,
    WhatsAppModule,
    ReferenceModule,
    OtpModule,
    EmailModule,
    MatchingModule,
    HealthModule,
  ],
})
export class AppModule {}
