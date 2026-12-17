import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { EmailTemplateService } from './email-template.service.js';
import { EmailTemplateKey } from './email.types.js';

export interface EmailTemplate {
  templateId?: number;
  to: string;
  subject: string;
  htmlContent?: string;
  textContent?: string;
  params?: Record<string, any>;
}

@Injectable()
export class BrevoService {
  private readonly logger = new Logger(BrevoService.name);
  private readonly apiKey: string;
  private readonly senderEmail: string;
  private readonly senderName: string;
  private readonly apiUrl: string;

  constructor(
    private config: ConfigService,
    private httpService: HttpService,
    private templateService: EmailTemplateService,
  ) {
    this.apiKey = this.config.get<string>('brevo.apiKey', '');
    this.senderEmail = this.config.get<string>('brevo.senderEmail', '');
    this.senderName = this.config.get<string>('brevo.senderName', 'TrustMove');
    this.apiUrl = 'https://api.brevo.com/v3';

    if (!this.apiKey) {
      this.logger.warn('Brevo not configured - emails will not be sent');
    }
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  private getHeaders() {
    return {
      'Content-Type': 'application/json',
      'api-key': this.apiKey,
    };
  }

  /**
   * Send transactional email
   */
  async sendEmail(email: EmailTemplate): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn('Brevo not configured - email skipped');
      return;
    }

    try {
      const url = `${this.apiUrl}/smtp/email`;
      const payload = {
        sender: { email: this.senderEmail, name: this.senderName },
        to: [{ email: email.to }],
        subject: email.subject,
        htmlContent: email.htmlContent,
        textContent: email.textContent,
        templateId: email.templateId,
        params: email.params,
      };

      await lastValueFrom(
        this.httpService.post(url, payload, { headers: this.getHeaders() }),
      );

      this.logger.log(`Email sent to ${email.to}: ${email.subject}`);
    } catch (error: any) {
      this.logger.error(`Brevo email failed: ${error.message}`);
      // Don't throw - email failures should not block business logic
    }
  }

  /**
   * Send OTP email
   */
  async sendOtp(
    recipient: string,
    code: string,
    purpose: string,
  ): Promise<void> {
    const templateKey =
      purpose === 'PASSWORD_RECOVERY'
        ? EmailTemplateKey.PASSWORD_RESET_OTP
        : purpose === 'EMAIL_CHANGE'
          ? EmailTemplateKey.EMAIL_CHANGE_VERIFICATION
          : EmailTemplateKey.EMAIL_VERIFICATION_OTP;
    const expirationMinutes = this.config.get<number>(
      'brevo.otpExpiryMinutes',
      5,
    );

    const rendered = this.templateService.render(templateKey, 'fr', {
      otp: code,
      expiration: expirationMinutes,
      purpose,
    });

    return this.sendEmail({
      to: recipient,
      subject: rendered.subject,
      htmlContent: rendered.html,
      textContent: rendered.text,
    });
  }

  /**
   * Send registration confirmation
   */
  async sendRegistrationConfirmation(
    recipient: string,
    firstName: string,
  ): Promise<void> {
    const rendered = this.templateService.render(
      EmailTemplateKey.WELCOME,
      'fr',
      { firstName },
    );

    return this.sendEmail({
      to: recipient,
      subject: rendered.subject,
      htmlContent: rendered.html,
      textContent: rendered.text,
    });
  }

  /**
   * Send password recovery
   */
  async sendPasswordRecovery(
    recipient: string,
    resetLink: string,
  ): Promise<void> {
    const expirationMinutes = this.config.get<number>(
      'brevo.resetTokenExpiryMinutes',
      15,
    );

    const rendered = this.templateService.render(
      EmailTemplateKey.PASSWORD_RESET_LINK,
      'fr',
      { resetUrl: resetLink, expirationMinutes },
    );

    return this.sendEmail({
      to: recipient,
      subject: rendered.subject,
      htmlContent: rendered.html,
      textContent: rendered.text,
    });
  }
}
