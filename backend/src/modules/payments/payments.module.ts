import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { PaymentsService } from './payments.service.js';
import { PaymentsController } from './payments.controller.js';
import { KonnectService } from './konnect.service.js';
import { SupabaseModule } from '../../database/supabase.module.js';
import { EmailModule } from '../email/email.module.js';

@Module({
  imports: [HttpModule, ConfigModule, SupabaseModule, EmailModule],
  providers: [PaymentsService, KonnectService],
  controllers: [PaymentsController],
  exports: [PaymentsService, KonnectService],
})
export class PaymentsModule {}
