import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { CreateNotificationDto } from './dto/notification.dto.js';
import { OneSignalService } from './onesignal.service.js';

@Injectable()
export class NotificationsService {
  constructor(
    private supabase: SupabaseService,
    private oneSignalService: OneSignalService,
  ) {}

  async create(dto: CreateNotificationDto) {
    const user = await this.supabase.findAuthUserById(dto.userId);
    if (!user || user.deleted_at)
      throw new NotFoundException('Utilisateur introuvable');

    const notification = await this.supabase.createNotificationRecord({
      user_id: dto.userId,
      notification_type: 'MANUAL',
      title: dto.title,
      body: dto.content,
      channel: 'in_app',
    });

    // Send push notification if configured
    if (this.oneSignalService.isConfigured()) {
      await this.oneSignalService.sendToUser(
        dto.userId,
        dto.title,
        dto.content,
      );
    }

    return notification;
  }

  async findAll(
    userId: string,
    options: { page?: number; pageSize?: number } = {},
  ) {
    const { page = 1, pageSize = 20 } = options;
    const result = await this.supabase.findNotificationsByUserId(userId, {
      page,
      pageSize,
    });
    return result.data;
  }

  async markRead(id: string, userId: string) {
    const notif = await this.supabase.findOne<any>('notifications', { id });
    if (!notif || notif.user_id !== userId) {
      throw new NotFoundException('Notification introuvable');
    }
    return this.supabase.markNotificationReadRecord(id, userId);
  }
}
