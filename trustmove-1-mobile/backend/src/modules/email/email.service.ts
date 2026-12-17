import {
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { EmailTemplateService } from './email-template.service.js';
import {
  EMAIL_LOGO_CID,
  EMAIL_LOGO_CONTENT_TYPE,
  loadEmailLogo,
} from './email-logo.js';
import {
  EmailTemplateKey,
  EmailStatus,
  SendEmailParams,
  EmailDeliveryResult,
} from './email.types.js';
import { AxiosError } from 'axios';

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private readonly apiKey: string;
  private readonly senderEmail: string;
  private readonly senderName: string;
  private readonly replyTo: string;
  private readonly apiUrl: string;
  private readonly deliveryEnabled: boolean;
  private configurationValidated = false;

  constructor(
    private config: ConfigService,
    private httpService: HttpService,
    private templateService: EmailTemplateService,
  ) {
    this.apiKey = this.config.get<string>('brevo.apiKey', '');
    this.senderEmail = this.config.get<string>('brevo.senderEmail', '');
    this.senderName = this.config.get<string>('brevo.senderName', 'TrustMove');
    this.replyTo = this.config.get<string>('brevo.replyToEmail', '');
    this.apiUrl = this.config.get<string>(
      'brevo.apiUrl',
      'https://api.brevo.com/v3',
    );
    this.deliveryEnabled = this.config.get<boolean>(
      'brevo.deliveryEnabled',
      false,
    );
  }

  async onModuleInit(): Promise<void> {
    this.validateConfiguration();
  }

  private validateConfiguration(): void {
    if (this.configurationValidated) return;
    this.configurationValidated = true;

    const missing: string[] = [];
    if (!this.apiKey) missing.push('BREVO_API_KEY');
    if (!this.senderEmail) missing.push('BREVO_SENDER_EMAIL');

    if (this.deliveryEnabled) {
      if (missing.length > 0) {
        const errorMsg =
          `Brevo email provider is misconfigured. Missing required environment variables: ${missing.join(', ')}. ` +
          `Set these variables or disable email delivery with EMAIL_DELIVERY_ENABLED=false.`;
        this.logger.error(errorMsg);
        if (this.config.get<string>('app.nodeEnv') === 'production') {
          throw new Error(errorMsg);
        }
      } else {
        this.logger.log('Brevo email provider configured successfully');
      }
    } else {
      this.logger.warn(
        'Email delivery is DISABLED (EMAIL_DELIVERY_ENABLED=false). Emails will not be sent.',
      );
      if (missing.length > 0) {
        this.logger.debug(
          `Brevo configuration incomplete (OK since delivery disabled): missing ${missing.join(', ')}`,
        );
      }
    }
  }

  private getServerIp(): string {
    // Try to get the server's public IP for logging purposes
    // This is best-effort and may not work in all environments
    try {
      const os = require('os');
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] ?? []) {
          if (iface.family === 'IPv4' && !iface.internal) {
            return iface.address;
          }
        }
      }
    } catch {
      // Ignore errors
    }
    return 'unknown';
  }

  isConfigured(): boolean {
    return !!this.apiKey && !!this.senderEmail;
  }

  /**
   * Return Brevo configuration status for diagnostics.
   * Never exposes secret values - only presence/absence.
   */
  getConfigurationStatus(): {
    configured: boolean;
    deliveryEnabled: boolean;
    missing: string[];
    provider: string;
  } {
    const missing: string[] = [];
    if (!this.apiKey) missing.push('BREVO_API_KEY');
    if (!this.senderEmail) missing.push('BREVO_SENDER_EMAIL');
    return {
      configured: this.isConfigured(),
      deliveryEnabled: this.isDeliveryEnabled(),
      missing,
      provider: 'brevo',
    };
  }

  isDeliveryEnabled(): boolean {
    return this.deliveryEnabled;
  }

  /**
   * Resolve the language for a user based on their preference or system default
   */
  resolveLanguage(userPreferredLanguage?: string | null): string {
    const SUPPORTED_LANGUAGES = ['fr', 'ar', 'en'] as const;
    const DEFAULT_LANGUAGE = 'fr';

    if (
      userPreferredLanguage &&
      SUPPORTED_LANGUAGES.includes(userPreferredLanguage as any)
    ) {
      return userPreferredLanguage;
    }
    return this.config.get<string>('brevo.defaultLanguage', 'fr');
  }

  private getHeaders() {
    return {
      'Content-Type': 'application/json',
      'api-key': this.apiKey,
    };
  }

  /**
   * Send a transactional email with template and tracking
   */
  async sendEmail(params: SendEmailParams): Promise<EmailDeliveryResult> {
    // Validate configuration before attempting send
    if (this.deliveryEnabled && !this.isConfigured()) {
      this.logger.error('Attempted to send email but Brevo is not configured');
      throw new ServiceUnavailableException(
        'Email service is not properly configured. Please verify BREVO_API_KEY and BREVO_SENDER_EMAIL.',
      );
    }

    // Resolve language with fallback to user's preferred language
    const language = this.resolveLanguage(
      params.data?.preferredLanguage ?? params.language,
    );

    const template = this.templateService.render(
      params.templateKey,
      language,
      params.data,
    );

    // Log the email send attempt
    this.logger.log(
      `Sending email: ${params.templateKey} to ${params.to} (lang: ${language})`,
    );

    // Check if delivery is enabled - if not, log but don't send
    if (!this.isDeliveryEnabled()) {
      this.logger.warn(
        `Email delivery disabled - not sending: ${params.templateKey} to ${params.to} (lang: ${language})`,
      );
      return {
        status: EmailStatus.FAILED,
        providerMessageId: null,
        errorCode: 'DELIVERY_DISABLED',
      };
    }

    if (!this.isConfigured()) {
      this.logger.warn(
        `Brevo not configured - not sending: ${params.templateKey} to ${params.to} (lang: ${language})`,
      );
      return {
        status: EmailStatus.FAILED,
        providerMessageId: null,
        errorCode: 'NOT_CONFIGURED',
      };
    }

    try {
      const url = `${this.apiUrl}/smtp/email`;
      // Embed the bundled logo.jpeg as an inline attachment so the HTML's
      // `cid:trustmove-logo.jpeg` reference resolves inside the email.
      const logo = loadEmailLogo();
      const payload = {
        sender: { email: this.senderEmail, name: this.senderName },
        to: [{ email: params.to }],
        replyTo: this.replyTo ? { email: this.replyTo } : undefined,
        subject: template.subject,
        htmlContent: template.html,
        textContent: template.text,
        tags: [params.templateKey.toLowerCase()],
        attachment: logo
          ? [
              {
                name: EMAIL_LOGO_CID,
                content: logo.toString('base64'),
                contentType: EMAIL_LOGO_CONTENT_TYPE,
              },
            ]
          : undefined,
        headers: params.idempotencyKey
          ? { 'X-Idempotency-Key': params.idempotencyKey }
          : undefined,
      };

      const response = await lastValueFrom(
        this.httpService.post(url, payload, {
          headers: this.getHeaders(),
          timeout: 30000, // 30 second timeout
        }),
      );

      const providerMessageId = response.data?.messageId;

      this.logger.log(
        `Email sent: ${params.templateKey} to ${params.to} (ID: ${providerMessageId}, lang: ${language})`,
      );
      return {
        status: EmailStatus.SENT,
        providerMessageId: providerMessageId ?? null,
        errorCode: null,
        httpStatus: response.status,
        brevoResponse: response.data,
      };
    } catch (error: any) {
      // Handle axios errors with detailed Brevo response
      let errorCode = 'UNKNOWN';
      let httpStatus = 0;
      let brevoResponse: any = null;

      // Check if it's an AxiosError or a plain object with response property
      const response = error?.response;
      if (response) {
        httpStatus = response.status ?? 0;
        brevoResponse = response.data;
        errorCode = brevoResponse?.code ?? error.code ?? 'HTTP_ERROR';
      } else if (error instanceof AxiosError) {
        httpStatus = error.response?.status ?? 0;
        brevoResponse = error.response?.data;
        errorCode = brevoResponse?.code ?? error.code ?? 'HTTP_ERROR';
      } else {
        errorCode = error.code ?? 'UNKNOWN';
      }

      // Classify 401 errors more precisely
      let errorClassification = errorCode;
      if (httpStatus === 401) {
        const message = brevoResponse?.message ?? '';
        if (/unrecognised|unauthorized|unauthorised|ip/i.test(message)) {
          errorClassification = 'UNAUTHORIZED_IP';
          this.logger.error(
            `Brevo 401: Unrecognized IP address. The server IP (${this.getServerIp()}) ` +
              `is not authorized in Brevo dashboard. ` +
              `Action: Add this IP to Brevo's allowed IP list in Settings → API Keys. ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        } else if (/invalid|expired|revoked|key/i.test(message)) {
          errorClassification = 'INVALID_API_KEY';
          this.logger.error(
            `Brevo 401: Invalid or expired API key. ` +
              `Check: 1) BREVO_API_KEY is valid and has 'Transactional Emails' permission ` +
              `2) API key format is correct (should start with 'xkeysib-') ` +
              `3) Account is not suspended. ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        } else {
          errorClassification = 'AUTHENTICATION_FAILED';
          this.logger.error(
            `Brevo authentication failed (401 Unauthorized). ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        }
      } else if (httpStatus === 403) {
        errorClassification = 'FORBIDDEN';
        this.logger.error(
          `Brevo forbidden (403). API key may lack permissions or sender email not verified. ` +
            `Brevo response: ${JSON.stringify(brevoResponse)}`,
        );
      } else if (httpStatus === 429) {
        errorClassification = 'RATE_LIMITED';
        this.logger.error(
          `Brevo rate limit exceeded (429). Brevo response: ${JSON.stringify(brevoResponse)}`,
        );
      } else {
        this.logger.error(
          `Email delivery failed: ${params.templateKey} to ${params.to} - ${errorCode}`,
        );
      }

      return {
        status: EmailStatus.FAILED,
        providerMessageId: null,
        errorCode: errorClassification,
        httpStatus,
        brevoResponse,
      };
    }
  }

  /**
   * Send OTP email (specialized for authentication)
   */
  async sendOtpEmail(params: {
    to: string;
    otp: string;
    purpose: string;
    expirationMinutes: number;
    language?: string;
    userId?: string;
  }): Promise<EmailDeliveryResult> {
    const templateKey = this.getOtpTemplateKey(params.purpose);
    this.logger.log(
      `Queuing OTP email: ${templateKey} to ${params.to} (purpose: ${params.purpose}, lang: ${params.language ?? 'default'}, expiry: ${params.expirationMinutes}min)`,
    );
    const result = await this.sendEmail({
      to: params.to,
      templateKey,
      language: params.language,
      data: {
        otp: params.otp,
        expiration: params.expirationMinutes,
        purpose: params.purpose,
      },
      userId: params.userId,
      relatedEntityType: 'otp',
    });

    // OTP delivery is auth-critical: a FAILED result means the user will never
    // receive the code. Never report success in that case.
    if (result.status === EmailStatus.FAILED) {
      const reason = result.errorCode ?? 'UNKNOWN';
      this.logger.error(
        `OTP email NOT delivered to ${params.to}: status=FAILED reason=${reason}`,
      );
      throw new ServiceUnavailableException(
        'Service de messagerie temporairement indisponible',
      );
    }

    return result;
  }

  private getOtpTemplateKey(purpose: string): EmailTemplateKey {
    switch (purpose) {
      case 'REGISTRATION':
      case 'EMAIL_VERIFICATION':
        return EmailTemplateKey.EMAIL_VERIFICATION_OTP;
      case 'PASSWORD_RECOVERY':
        return EmailTemplateKey.PASSWORD_RESET_OTP;
      case 'PASSWORD_CHANGE':
        return EmailTemplateKey.PASSWORD_CHANGE_OTP;
      case 'ACCOUNT_DELETION':
        return EmailTemplateKey.ACCOUNT_DELETION_OTP;
      case 'EMAIL_CHANGE':
        return EmailTemplateKey.EMAIL_CHANGE_VERIFICATION;
      default:
        return EmailTemplateKey.EMAIL_VERIFICATION_OTP;
    }
  }

  /**
   * Send business event email
   */
  async sendBusinessEmail(params: {
    to: string;
    templateKey: EmailTemplateKey;
    language?: string;
    data?: Record<string, any>;
    userId?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    idempotencyKey?: string;
  }): Promise<EmailDeliveryResult> {
    return this.sendEmail(params);
  }
}
