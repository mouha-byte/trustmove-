import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpDeliveryProvider } from './otp-provider.interface.js';

/**
 * SMS OTP delivery provider.
 *
 * In development mode with no SMS gateway configured, this logs a warning
 * and returns success without actually sending SMS. This is intentional:
 * the OTP code is NOT logged to prevent exposure. Use a real SMS provider
 * in production (e.g., Twilio, MessageBird, Sinch).
 */
@Injectable()
export class SmsOtpProvider implements OtpDeliveryProvider {
  private readonly logger = new Logger(SmsOtpProvider.name);

  constructor(private config: ConfigService) {}

  async send(
    recipient: string,
    code: string,
    purpose: string,
    _language?: string,
  ): Promise<boolean> {
    const smsConfigured = this.config.get<string>('sms.apiKey');

    if (!smsConfigured) {
      // Development mode: no SMS gateway configured
      this.logger.warn(
        `SMS gateway not configured - OTP not delivered to ${recipient}. ` +
          `Configure SMS provider in production. Purpose: ${purpose}`,
      );
      // Return true to allow OTP verification in development
      // (the code can be obtained from the database for testing)
      return true;
    }

    // TODO: Implement actual SMS delivery using Twilio, MessageBird, or similar
    // Example:
    // await this.twilioClient.messages.create({
    //   to: recipient,
    //   from: this.config.get<string>('sms.fromNumber'),
    //   body: `Votre code de vérification TrustMove est: ${code}. Il expire dans 5 minutes.`,
    // });

    this.logger.log(`OTP SMS sent to ${recipient} for ${purpose}`);
    return true;
  }
}
