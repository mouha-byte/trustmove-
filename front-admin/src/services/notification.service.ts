/**
 * Notification service — wraps /api/notifications endpoints.
 *
 * Contract:
 *   POST   /notifications          -> Notification  (createNotification)
 *   GET    /notifications          -> Notification[]  (findAll by user)
 *   PATCH  /notifications/:id/read -> { ... }  (markRead)
 */

import { api } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import type { Notification, CreateNotificationInput } from '../api/api.types';

export class NotificationService {
  async list(): Promise<Notification[]> {
    return api.get<Notification[]>(ENDPOINTS.notifications.list);
  }

  async create(input: CreateNotificationInput): Promise<Notification> {
    return api.post<Notification>(ENDPOINTS.notifications.create, input);
  }

  async markRead(id: string): Promise<Notification> {
    return api.patch<Notification>(ENDPOINTS.notifications.markRead(id), {});
  }

  async unreadCount(): Promise<number> {
    const notifications = await this.list();
    return notifications.filter((n) => !n.isRead).length;
  }
}

export const notificationService = new NotificationService();
