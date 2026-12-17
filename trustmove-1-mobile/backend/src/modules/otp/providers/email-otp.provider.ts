import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpDeliveryProvider } from './otp-provider.interface.js';
import { EmailService } from '../../email/email.service.js';

/**
 * Email OTP delivery provider using Brevo.
 */
@Injectable()
export class EmailOtpProvider implements OtpDeliveryProvider {
  private readonly logger = new Logger(EmailOtpProvider.name);

  constructor(
    private config: ConfigService,
    private emailService: EmailService,
  ) {}

  async send(
    recipient: string,
    code: string,
    purpose: string,
    language?: string,
  ): Promise<boolean> {
    if (
      !this.emailService.isConfigured() ||
      !this.emailService.isDeliveryEnabled()
    ) {
      this.logger.error(
        `Brevo not configured - OTP NOT delivered to ${recipient}. ` +
          `Configure BREVO_API_KEY in production. Purpose: ${purpose}`,
      );
      // Dev/test only: pretend delivery so local flows keep working.
      // In production an unconfigured provider is a real failure — the
      // caller must be able to tell the user the code was not sent.
      // EMAIL_DEV_FAKE_DELIVERY=false forces honest failure reporting even
      // when NODE_ENV is not 'production' (e.g. a misconfigured deploy).
      return (
        process.env.NODE_ENV !== 'production' &&
        process.env.EMAIL_DEV_FAKE_DELIVERY !== 'false'
      );
    }

    try {
      const expirationMinutes = this.config.get<number>(
        'brevo.otpExpiryMinutes',
        5,
      );
      const resolvedLanguage =
        language ?? this.config.get<string>('brevo.defaultLanguage', 'fr');

      await this.emailService.sendOtpEmail({
        to: recipient,
        otp: code,
        purpose,
        expirationMinutes,
        language: resolvedLanguage,
      });
      this.logger.log(`OTP email sent to ${recipient} for ${purpose}`);
      return true;
    } catch (error) {
      this.logger.error(
        `OTP email delivery failed: ${(error as Error).message}`,
      );
      return false;
    }
  }
}
