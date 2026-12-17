import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';

export interface KonnectPaymentRequest {
  amount: number;
  currency: string;
  reference: string;
  description: string;
  webhookUrl?: string;
  returnUrl?: string;
  cancelUrl?: string;
  metadata?: Record<string, any>;
}

export interface KonnectPaymentResponse {
  id: string;
  status: string;
  paymentUrl: string;
  reference: string;
  amount: number;
  currency: string;
  createdAt: string;
  expiresAt?: string;
}

export interface KonnectPaymentStatus {
  id: string;
  status:
    'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'REFUNDED';
  reference: string;
  amount: number;
  currency: string;
  paidAt?: string;
  failureReason?: string;
  providerTransactionId?: string;
}

@Injectable()
export class KonnectService {
  private readonly logger = new Logger(KonnectService.name);
  private readonly apiBaseUrl: string;
  private readonly apiKey: string;
  private readonly walletId: string;
  private readonly webhookSecret: string;

  constructor(
    private config: ConfigService,
    private httpService: HttpService,
  ) {
    this.apiBaseUrl = this.config.get<string>('konnect.apiBaseUrl', '');
    this.apiKey = this.config.get<string>('konnect.apiKey', '');
    this.walletId = this.config.get<string>('konnect.walletId', '');
    this.webhookSecret = this.config.get<string>('konnect.webhookSecret', '');

    if (!this.apiBaseUrl || !this.apiKey || !this.walletId) {
      this.logger.warn(
        'Konnect not configured - payment initialization will fail',
      );
    }
  }

  isConfigured(): boolean {
    return !!(this.apiBaseUrl && this.apiKey && this.walletId);
  }

  private getHeaders() {
    return {
      'Content-Type': 'application/json',
      'X-API-KEY': this.apiKey,
    };
  }

  /**
   * Initialize a payment with Konnect
   */
  async initializePayment(
    request: KonnectPaymentRequest,
  ): Promise<KonnectPaymentResponse> {
    if (!this.isConfigured()) {
      throw new HttpException(
        'Konnect payment service not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    try {
      const url = `${this.apiBaseUrl}/payments`;
      const payload = {
        wallet_id: this.walletId,
        amount: request.amount,
        currency: request.currency,
        reference: request.reference,
        description: request.description,
        webhook_url: request.webhookUrl,
        return_url: request.returnUrl,
        cancel_url: request.cancelUrl,
        metadata: request.metadata,
      };

      this.logger.log(`Initializing Konnect payment: ${request.reference}`);

      const response = await lastValueFrom(
        this.httpService.post(url, payload, { headers: this.getHeaders() }),
      );

      const data: any = response.data;

      return {
        id: data.id || data.payment_id,
        status: data.status,
        paymentUrl: data.payment_url || data.checkout_url,
        reference: data.reference,
        amount: data.amount,
        currency: data.currency,
        createdAt: data.created_at,
        expiresAt: data.expires_at,
      };
    } catch (error: any) {
      this.logger.error(
        `Konnect payment initialization failed: ${error.message}`,
      );
      throw new HttpException(
        `Failed to initialize payment: ${error.response?.data?.message || error.message}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * Verify payment status with Konnect
   */
  async verifyPayment(paymentId: string): Promise<KonnectPaymentStatus> {
    if (!this.isConfigured()) {
      throw new HttpException(
        'Konnect payment service not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    try {
      const url = `${this.apiBaseUrl}/payments/${paymentId}`;
      const response = await lastValueFrom(
        this.httpService.get(url, { headers: this.getHeaders() }),
      );

      const data: any = response.data;

      return {
        id: data.id || data.payment_id,
        status: this.mapKonnectStatusPrivate(data.status),
        reference: data.reference,
        amount: data.amount,
        currency: data.currency,
        paidAt: data.paid_at,
        failureReason: data.failure_reason,
        providerTransactionId:
          data.provider_transaction_id || data.transaction_id,
      };
    } catch (error: any) {
      this.logger.error(
        `Konnect payment verification failed: ${error.message}`,
      );
      throw new HttpException(
        `Failed to verify payment: ${error.response?.data?.message || error.message}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * Verify webhook signature
   */
  verifyWebhookSignature(payload: string, signature: string): boolean {
    if (!this.webhookSecret) {
      this.logger.error(
        'Konnect webhook secret not configured - signature verification failed',
      );
      throw new HttpException(
        'Konnect webhook secret not configured',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const expected = require('crypto')
      .createHmac('sha256', this.webhookSecret)
      .update(payload)
      .digest('hex');

    try {
      return require('crypto').timingSafeEqual(
        Buffer.from(signature, 'hex'),
        Buffer.from(expected, 'hex'),
      );
    } catch {
      return false;
    }
  }

  /**
   * Map Konnect status to internal status
   */
  mapKonnectStatus(status: string): string {
    const normalized = status?.toUpperCase();
    if (
      normalized === 'SUCCESS' ||
      normalized === 'COMPLETED' ||
      normalized === 'PAID'
    ) {
      return 'SUCCEEDED';
    }
    if (normalized === 'FAILED') {
      return 'FAILED';
    }
    if (normalized === 'CANCELLED' || normalized === 'CANCELED') {
      return 'CANCELLED';
    }
    if (normalized === 'EXPIRED') {
      return 'EXPIRED'; // Map to EXPIRED state, not CANCELLED
    }
    if (normalized === 'REFUNDED') {
      return 'REFUNDED';
    }
    return 'PENDING';
  }

  private mapKonnectStatusPrivate(
    status: string,
  ): 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'REFUNDED' {
    const normalized = status?.toUpperCase();
    if (
      normalized === 'SUCCESS' ||
      normalized === 'COMPLETED' ||
      normalized === 'PAID'
    ) {
      return 'SUCCESS';
    }
    if (normalized === 'FAILED') {
      return 'FAILED';
    }
    if (normalized === 'CANCELLED' || normalized === 'CANCELED') {
      return 'CANCELLED';
    }
    if (normalized === 'EXPIRED') {
      return 'EXPIRED';
    }
    if (normalized === 'REFUNDED') {
      return 'REFUNDED';
    }
    return 'PENDING';
  }
}
