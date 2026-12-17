import { Module, forwardRef } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { EmailService } from './email.service.js';
import { EmailTemplateService } from './email-template.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { EmailEventService } from './email-event.service.js';
import { BrevoWebhookService } from './brevo-webhook.service.js';
import { BrevoService } from './brevo.service.js';
import { BrevoWebhookController } from './brevo-webhook.controller.js';
import { EmailAssetsController } from './email-assets.controller.js';
import { SupabaseModule } from '../../database/supabase.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { CommonModule } from '../../common/common.module.js';

@Module({
  imports: [
    HttpModule,
    ConfigModule,
    SupabaseModule,
    EventEmitterModule.forRoot(),
    forwardRef(() => OtpModule),
    CommonModule,
  ],
  controllers: [BrevoWebhookController, EmailAssetsController],
  providers: [
    EmailService,
    EmailTemplateService,
    PasswordResetService,
    EmailEventService,
    BrevoWebhookService,
    BrevoService, // Keep for backward compatibility
  ],
  exports: [
    EmailService,
    EmailTemplateService,
    PasswordResetService,
    EmailEventService,
    BrevoWebhookService,
    BrevoService,
  ],
})
export class EmailModule {}
