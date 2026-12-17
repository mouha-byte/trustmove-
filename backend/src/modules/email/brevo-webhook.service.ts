import {
  Injectable,
  Logger,
  BadRequestException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { Request } from 'express';

interface BrevoWebhookEvent {
  event: string;
  'message-id': string;
  email: string;
  timestamp: number;
  [key: string]: any;
}

interface BrevoWebhookPayload {
  events: BrevoWebhookEvent[];
  webhookId: string;
}

const VALID_EVENT_TYPES = [
  'sent',
  'delivered',
  'hardBounce',
  'hard_bounce',
  'softBounce',
  'soft_bounce',
  'blocked',
  'invalid',
  'deferred',
  'opened',
  'clicked',
  'unsubscribed',
  'spam',
] as const;

type ValidEventType = (typeof VALID_EVENT_TYPES)[number];

type AuthType = 'hmac' | 'bearer' | 'custom' | 'auto' | 'none';

const EMAIL_STATUS_MAP: Record<string, string> = {
  sent: 'SENT',
  delivered: 'DELIVERED',
  hardBounce: 'BOUNCED',
  hard_bounce: 'BOUNCED',
  softBounce: 'BOUNCED',
  soft_bounce: 'BOUNCED',
  blocked: 'BLOCKED',
  invalid: 'BLOCKED',
  deferred: 'DEFERRED',
  spam: 'BLOCKED',
};

@Injectable()
export class BrevoWebhookService {
  private readonly logger = new Logger(BrevoWebhookService.name);
  private readonly webhookSecret: string;
  private readonly authType: AuthType;

  constructor(private config: ConfigService) {
    this.webhookSecret = this.config.get<string>('brevo.webhookSecret', '');
    this.authType = this.config.get<string>(
      'brevo.webhookAuthType',
      'hmac',
    ) as AuthType;

    if (!this.webhookSecret && this.authType !== 'none') {
      this.logger.warn(
        'Brevo webhook secret not configured - webhook authentication will be skipped in development',
      );
    }
  }

  /**
   * Verify Brevo webhook authentication.
   * Supports multiple authentication mechanisms:
   * - HMAC-SHA256 (x-brevo-signature header)
   * - Bearer token (Authorization header)
   * - Custom header (x-webhook-token header)
   * - None (development only)
   */
  verifySignature(request: Request): boolean {
    // Check if authentication is completely disabled
    if (this.authType === 'none') {
      this.logger.warn(
        'Brevo webhook authentication disabled - allowing request',
      );
      return true;
    }

    // HMAC-SHA256 verification (Brevo standard)
    if (this.authType === 'hmac' || this.authType === 'auto') {
      const signature = request.headers['x-brevo-signature'] as string;
      const payload = JSON.stringify(request.body);

      if (signature) {
        if (!this.webhookSecret) {
          this.logger.warn(
            'Brevo webhook secret not configured - skipping HMAC verification',
          );
          return this.authType === 'auto'; // Allow in auto mode if no secret
        }

        const expectedSignature = createHmac('sha256', this.webhookSecret)
          .update(payload)
          .digest('hex');

        // Use timing-safe comparison to prevent timing attacks
        const signatureBuffer = Buffer.from(signature, 'hex');
        const expectedBuffer = Buffer.from(expectedSignature, 'hex');

        if (signatureBuffer.length !== expectedBuffer.length) {
          this.logger.warn('Brevo webhook signature length mismatch');
          return false;
        }

        const isValid = timingSafeEqual(signatureBuffer, expectedBuffer);

        if (!isValid) {
          this.logger.warn('Brevo webhook HMAC signature verification failed');
        }

        return isValid;
      }
    }

    // Bearer token verification
    if (this.authType === 'bearer' || this.authType === 'auto') {
      const authHeader = request.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.slice(7);
        if (token === this.webhookSecret) {
          return true;
        }
        this.logger.warn('Brevo webhook Bearer token verification failed');
        return false;
      }
    }

    // Custom header verification
    if (this.authType === 'custom' || this.authType === 'auto') {
      const customToken = request.headers['x-webhook-token'] as string;
      if (customToken) {
        if (customToken === this.webhookSecret) {
          return true;
        }
        this.logger.warn('Brevo webhook custom token verification failed');
        return false;
      }
    }

    // If we reach here and no authentication method succeeded
    if (this.authType === 'auto') {
      this.logger.warn('Brevo webhook: no valid authentication method found');
      return false;
    }

    return false;
  }

  /**
   * Check if event type is valid
   */
  private isValidEventType(event: string): event is ValidEventType {
    return VALID_EVENT_TYPES.includes(event as ValidEventType);
  }

  /**
   * Process Brevo webhook event.
   * Since we no longer persist email logs, this just logs the event.
   */
  async processWebhook(event: BrevoWebhookEvent): Promise<void> {
    const eventType = event.event;
    const messageId = event['message-id'] || event.messageId;

    if (!this.isValidEventType(eventType)) {
      this.logger.warn(`Brevo webhook: unknown event type: ${eventType}`);
      return;
    }

    if (!messageId) {
      this.logger.warn('Brevo webhook missing message ID');
      return;
    }

    // Map Brevo event type to our status
    const mappedStatus = EMAIL_STATUS_MAP[eventType];

    // Log the webhook event with structured data
    this.logger.log(
      `Brevo webhook received: event=${eventType} messageId=${messageId} ` +
        `recipient=${event.email} status=${mappedStatus ?? 'UNKNOWN'} ` +
        `timestamp=${event.timestamp}`,
    );

    // If we had a local tracking table (e.g., email_webhook_events), we could
    // record processed events here for idempotency. For now, just log.
  }

  /**
   * Express middleware for webhook verification.
   */
  webhookMiddleware() {
    return (req: Request, res: any, next: any) => {
      if (!this.verifySignature(req)) {
        this.logger.warn('Brevo webhook authentication failed');
        return res.status(401).json({ error: 'Invalid signature' });
      }
      next();
    };
  }
}
