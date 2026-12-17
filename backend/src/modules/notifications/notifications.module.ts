import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { NotificationsService } from './notifications.service.js';
import { NotificationsController } from './notifications.controller.js';
import { OneSignalService } from './onesignal.service.js';
import { SupabaseModule } from '../../database/supabase.module.js';

@Module({
  imports: [HttpModule, ConfigModule, SupabaseModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, OneSignalService],
  exports: [NotificationsService, OneSignalService],
})
export class NotificationsModule {}
