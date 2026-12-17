import {
  Injectable,
  Logger,
  BadRequestException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomInt } from 'crypto';
import { OtpRedisRepository } from './otp.redis.repository.js';
import { EmailOtpProvider } from './providers/email-otp.provider.js';
import { SmsOtpProvider } from './providers/sms-otp.provider.js';
import type {
  OtpPurpose,
  SendOtpParams,
  VerifyOtpParams,
} from './interfaces/otp.interface.js';
import { OtpChannel } from './interfaces/otp.interface.js';

// Configuration defaults
const DEFAULT_EXPIRATION_MINUTES = 5;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;
const DEFAULT_MAX_REQUESTS_PER_HOUR = 10;
const OTP_LENGTH = 6;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    private repository: OtpRedisRepository,
    private emailProvider: EmailOtpProvider,
    private smsProvider: SmsOtpProvider,
    private config: ConfigService,
  ) {}

  /**
   * Generate a cryptographically secure 6-digit OTP.
   */
  private generateOtp(): string {
    // Use crypto.randomInt for secure random number generation
    const otp = randomInt(0, 10 ** OTP_LENGTH);
    return otp.toString().padStart(OTP_LENGTH, '0');
  }

  /**
   * Hash the OTP for secure storage.
   * Uses SHA-256 to prevent plaintext storage.
   */
  private hashOtp(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }

  /**
   * Normalize recipient based on channel.
   */
  private normalizeRecipient(recipient: string, channel: OtpChannel): string {
    if (channel === OtpChannel.EMAIL) {
      return recipient.trim().toLowerCase();
    }
    // SMS: remove spaces
    return recipient.replace(/\s/g, '').trim();
  }

  /**
   * Validate recipient format based on channel.
   */
  private validateRecipient(recipient: string, channel: OtpChannel): void {
    const normalized = this.normalizeRecipient(recipient, channel);

    if (channel === OtpChannel.EMAIL) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(normalized)) {
        throw new BadRequestException("Format d'email invalide");
      }
    } else {
      const phoneRegex = /^\+?[0-9]{7,15}$/;
      if (!phoneRegex.test(normalized)) {
        throw new BadRequestException('Format de téléphone invalide');
      }
    }
  }

  /**
   * Get configuration values.
   */
  private get expirationMinutes(): number {
    return this.config.get<number>(
      'otp.expirationMinutes',
      DEFAULT_EXPIRATION_MINUTES,
    );
  }

  private get maxAttempts(): number {
    return this.config.get<number>('otp.maxAttempts', DEFAULT_MAX_ATTEMPTS);
  }

  private get resendCooldownSeconds(): number {
    return this.config.get<number>(
      'otp.resendCooldownSeconds',
      DEFAULT_RESEND_COOLDOWN_SECONDS,
    );
  }

  private get maxRequestsPerHour(): number {
    return this.config.get<number>(
      'otp.maxRequestsPerHour',
      DEFAULT_MAX_REQUESTS_PER_HOUR,
    );
  }

  /**
   * Send an OTP to a recipient.
   *
   * `opts.reportDelivery` is for trusted server-side callers (e.g. account
   * registration) that must know whether the provider actually accepted the
   * message. Public endpoints never pass it, so their response stays generic
   * and cannot be used to probe delivery state for arbitrary addresses.
   */
  async sendOtp(
    params: SendOtpParams,
    opts?: { reportDelivery?: boolean },
  ): Promise<{ success: boolean; message: string; delivered?: boolean }> {
    this.validateRecipient(params.recipient, params.channel);
    const normalizedRecipient = this.normalizeRecipient(
      params.recipient,
      params.channel,
    );

    // Rate limiting: check for too many requests in the last hour
    const recentCount = await this.repository.countRecentRequests(
      normalizedRecipient,
      60,
    );
    if (recentCount >= this.maxRequestsPerHour) {
      throw new HttpException(
        'Trop de demandes de code OTP. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Check for resend cooldown
    const existingOtp = await this.repository.findActiveOtp(
      normalizedRecipient,
      params.purpose,
    );
    if (existingOtp) {
      const createdAt = new Date(existingOtp.createdAt).getTime();
      const cooldownMs = this.resendCooldownSeconds * 1000;
      if (Date.now() - createdAt < cooldownMs) {
        const remainingSeconds = Math.ceil(
          (cooldownMs - (Date.now() - createdAt)) / 1000,
        );
        throw new HttpException(
          `Veuillez attendre ${remainingSeconds} secondes avant de renvoyer le code.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // Invalidate previous OTPs for this recipient/purpose
    await this.repository.invalidatePrevious(
      normalizedRecipient,
      params.purpose,
    );

    // Generate and hash OTP
    const code = this.generateOtp();
    const codeHash = this.hashOtp(code);
    const expiresAt = new Date(
      Date.now() + this.expirationMinutes * 60 * 1000,
    ).toISOString();

    // Store OTP record in Redis
    await this.repository.create({
      recipient: normalizedRecipient,
      purpose: params.purpose,
      channel: params.channel,
      codeHash,
      expiresAt,
      maxAttempts: this.maxAttempts,
      userId: params.userId,
    });

    // Deliver OTP
    let deliverySuccess = false;
    try {
      if (params.channel === OtpChannel.EMAIL) {
        deliverySuccess = await this.emailProvider.send(
          normalizedRecipient,
          code,
          params.purpose,
          params.language,
        );
      } else {
        deliverySuccess = await this.smsProvider.send(
          normalizedRecipient,
          code,
          params.purpose,
          params.language,
        );
      }
    } catch (error) {
      this.logger.error(`OTP delivery failed: ${(error as Error).message}`);
    }

    if (!deliverySuccess) {
      this.logger.error(
        `OTP_EMAIL_SEND_FAILED recipient=${normalizedRecipient} purpose=${params.purpose}`,
      );
    } else {
      this.logger.log(
        `OTP_EMAIL_SEND_SUCCESS recipient=${normalizedRecipient} purpose=${params.purpose}`,
      );
    }

    // Generic response - do not reveal whether recipient exists. The
    // `delivered` flag is only populated for trusted callers that opted in.
    return {
      success: true,
      message: 'Code de vérification envoyé avec succès',
      ...(opts?.reportDelivery ? { delivered: deliverySuccess } : {}),
    };
  }

  /**
   * Verify an OTP code.
   */
  async verifyOtp(
    params: VerifyOtpParams,
  ): Promise<{ success: boolean; message: string }> {
    const normalizedRecipient = this.normalizeRecipient(
      params.recipient,
      OtpChannel.EMAIL,
    ); // Assume email for validation

    // Find active OTP
    const otp = await this.repository.findActiveOtp(
      normalizedRecipient,
      params.purpose,
    );
    if (!otp) {
      // Generic error to avoid enumeration
      throw new UnauthorizedException('Code invalide ou expiré');
    }

    // Check expiration
    if (new Date(otp.expiresAt).getTime() <= Date.now()) {
      throw new UnauthorizedException('Code expiré');
    }

    // Check attempt limit
    if (otp.attempts >= otp.maxAttempts) {
      throw new ForbiddenException(
        'Trop de tentatives. Veuillez demander un nouveau code.',
      );
    }

    // Verify code hash
    const codeHash = this.hashOtp(params.code);
    if (codeHash !== otp.codeHash) {
      await this.repository.incrementAttempts(otp.id);
      const remainingAttempts = otp.maxAttempts - otp.attempts - 1;
      throw new UnauthorizedException(
        `Code invalide. Tentatives restantes: ${remainingAttempts}`,
      );
    }

    // Atomically consume: only the first concurrent verifier wins, so the
    // same code can never be redeemed twice.
    const consumed = await this.repository.tryConsume(otp.id);
    if (!consumed) {
      throw new UnauthorizedException('Code déjà utilisé ou expiré');
    }

    this.logger.log(
      `OTP_VERIFICATION_SUCCESS recipient=${normalizedRecipient} purpose=${params.purpose}`,
    );

    return {
      success: true,
      message: 'Code vérifié avec succès',
    };
  }

  /**
   * Resend an OTP (convenience method that wraps sendOtp).
   */
  async resendOtp(
    params: SendOtpParams,
  ): Promise<{ success: boolean; message: string }> {
    return this.sendOtp(params);
  }
}
