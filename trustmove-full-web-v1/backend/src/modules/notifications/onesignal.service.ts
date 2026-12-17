import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';

export interface OneSignalDevice {
  userId: string;
  playerId: string;
  platform?: string;
  deviceLabel?: string;
  isActive: boolean;
}

export interface OneSignalNotification {
  title: string;
  body: string;
  data?: Record<string, any>;
  includePlayerIds?: string[];
  includeExternalUserIds?: string[];
  tags?: Array<{ key: string; relation: string; value: string }>;
}

@Injectable()
export class OneSignalService {
  private readonly logger = new Logger(OneSignalService.name);
  private readonly appId: string;
  private readonly apiKey: string;
  private readonly apiUrl: string;

  constructor(
    private config: ConfigService,
    private httpService: HttpService,
  ) {
    this.appId = this.config.get<string>('onesignal.appId', '');
    this.apiKey = this.config.get<string>('onesignal.restApiKey', '');
    this.apiUrl = 'https://onesignal.com/api/v1';

    if (!this.appId || !this.apiKey) {
      this.logger.warn(
        'OneSignal not configured - push notifications will be disabled',
      );
    }
  }

  isConfigured(): boolean {
    return !!(this.appId && this.apiKey);
  }

  private getHeaders() {
    return {
      'Content-Type': 'application/json',
      Authorization: `Basic ${this.apiKey}`,
    };
  }

  /**
   * Register a device for a user
   */
  async registerDevice(device: OneSignalDevice): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn(
        'OneSignal not configured - device registration skipped',
      );
      return;
    }

    try {
      const url = `${this.apiUrl}/players`;
      const payload = {
        app_id: this.appId,
        device_type: this.mapPlatform(device.platform),
        identifier: device.playerId,
        external_user_id: device.userId,
        language: 'fr',
        device_model: device.deviceLabel,
      };

      await lastValueFrom(
        this.httpService.post(url, payload, { headers: this.getHeaders() }),
      );

      this.logger.log(
        `Device registered for user ${device.userId}: ${device.playerId}`,
      );
    } catch (error: any) {
      this.logger.error(
        `OneSignal device registration failed: ${error.message}`,
      );
      throw new HttpException(
        `Failed to register device: ${error.response?.data?.errors?.[0]?.message || error.message}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * Send a push notification
   */
  async sendNotification(notification: OneSignalNotification): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn('OneSignal not configured - notification skipped');
      return;
    }

    try {
      const url = `${this.apiUrl}/notifications`;
      const payload = {
        app_id: this.appId,
        headings: { en: notification.title },
        contents: { en: notification.body },
        data: notification.data,
        include_player_ids: notification.includePlayerIds,
        include_external_user_ids: notification.includeExternalUserIds,
        tags: notification.tags,
      };

      await lastValueFrom(
        this.httpService.post(url, payload, { headers: this.getHeaders() }),
      );

      this.logger.log(`Push notification sent: ${notification.title}`);
    } catch (error: any) {
      this.logger.error(`OneSignal notification failed: ${error.message}`);
      // Don't throw - notification failures should not block business logic
    }
  }

  /**
   * Send notification to a specific user
   */
  async sendToUser(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, any>,
  ): Promise<void> {
    return this.sendNotification({
      title,
      body,
      data,
      includeExternalUserIds: [userId],
    });
  }

  /**
   * Send notification to multiple users
   */
  async sendToUsers(
    userIds: string[],
    title: string,
    body: string,
    data?: Record<string, any>,
  ): Promise<void> {
    return this.sendNotification({
      title,
      body,
      data,
      includeExternalUserIds: userIds,
    });
  }

  /**
   * Remove a device
   */
  async removeDevice(playerId: string): Promise<void> {
    if (!this.isConfigured()) {
      return;
    }

    try {
      const url = `${this.apiUrl}/players/${playerId}`;
      await lastValueFrom(
        this.httpService.delete(url, { headers: this.getHeaders() }),
      );
      this.logger.log(`Device removed: ${playerId}`);
    } catch (error: any) {
      this.logger.error(`OneSignal device removal failed: ${error.message}`);
    }
  }

  private mapPlatform(platform?: string): number {
    if (!platform) return 0;
    const p = platform.toLowerCase();
    if (p.includes('ios')) return 0;
    if (p.includes('android')) return 1;
    if (p.includes('web')) return 12;
    return 0;
  }
}
