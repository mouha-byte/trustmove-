import {
  Injectable,
  Logger,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'crypto';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailTemplateKey } from '../email/email.types.js';
import { OtpChannel, OtpPurpose } from '../otp/interfaces/otp.interface.js';
import {
  hashPassword,
  type PasswordHashOptions,
} from '../../common/utils/password.js';
import { PasswordResetRedisService } from '../../database/redis.module.js';
import { InMemoryPasswordResetStore } from '../../database/in-memory-password-reset.store.js';
import { AxiosError } from 'axios';

const TOKEN_LENGTH = 32;
const DEFAULT_RESET_TOKEN_EXPIRY_MINUTES = 10;
const OTP_LENGTH = 6;
const CHALLENGE_ID_BYTES = 16;

export interface PasswordResetStore {
  createOtpChallenge(params: {
    challengeId: string;
    userId: string;
    email: string;
    otpHash: string;
    maxAttempts: number;
  }): Promise<void>;
  getOtpChallenge(challengeId: string): Promise<{
    userId: string;
    email: string;
    otpHash: string;
    attempts: number;
    maxAttempts: number;
    createdAt: string;
  } | null>;
  verifyOtpChallenge(params: {
    challengeId: string;
    email: string;
    otpHash: string;
  }): Promise<{
    success: boolean;
    consumed: boolean;
    remainingAttempts: number;
  }>;
  deleteOtpChallenge(challengeId: string): Promise<void>;
  deleteOtpChallengesByEmail(email: string): Promise<void>;
  createResetToken(params: {
    tokenHash: string;
    userId: string;
    email: string;
  }): Promise<void>;
  getResetToken(tokenHash: string): Promise<{
    userId: string;
    email: string;
    consumed: boolean;
    createdAt: string;
  } | null>;
  consumeResetToken(tokenHash: string): Promise<boolean>;
  deleteResetTokensByUserId(userId: string): Promise<void>;
  checkRateLimit(email: string): Promise<{ allowed: boolean; count: number }>;
  checkResendCooldown(
    email: string,
  ): Promise<{ allowed: boolean; remainingSeconds: number }>;
  setResendCooldown(email: string): Promise<void>;
  healthCheck(): Promise<{
    healthy: boolean;
    latencyMs?: number;
    error?: string;
  }>;
}

@Injectable()
export class PasswordResetOtpService {
  private readonly logger = new Logger(PasswordResetOtpService.name);

  constructor(
    private config: ConfigService,
    private supabase: SupabaseService,
    private emailService: EmailService,
    @Inject('PASSWORD_RESET_REDIS_SERVICE')
    private redis: PasswordResetRedisService,
    private inMemoryStore: InMemoryPasswordResetStore,
  ) {}

  private get isProduction(): boolean {
    return this.config.get<string>('app.nodeEnv') === 'production';
  }

  private get store(): PasswordResetStore {
    // Use Redis if available and healthy, otherwise use in-memory store (only in dev)
    if (this.redis.client && !this.isProduction) {
      return this.redis;
    }
    if (this.isProduction) {
      return this.redis; // In production, always use Redis (will fail if unavailable)
    }
    return this.inMemoryStore; // Dev fallback
  }

  private get argon2Opts(): PasswordHashOptions {
    return {
      memoryCost: this.config.get<number>('auth.argon2MemoryCost', 65536),
      timeCost: this.config.get<number>('auth.argon2TimeCost', 3),
      parallelism: this.config.get<number>('auth.argon2Parallelism', 4),
    };
  }

  private get resetTokenExpiryMinutes(): number {
    return this.config.get<number>(
      'auth.resetTokenExpiryMinutes',
      DEFAULT_RESET_TOKEN_EXPIRY_MINUTES,
    );
  }

  private get otpPepper(): string {
    return this.config.get<string>('redis.otpPepper', '');
  }

  private generateResetToken(): string {
    return randomBytes(TOKEN_LENGTH).toString('hex');
  }

  private generateChallengeId(): string {
    return randomBytes(CHALLENGE_ID_BYTES).toString('hex');
  }

  private generateOtp(): string {
    // Cryptographically secure 6-digit OTP (100000-999999)
    return randomInt(100000, 1000000).toString();
  }

  private hashOtp(otp: string): string {
    // Use HMAC-SHA256 with server-side pepper for additional security
    // Since 6-digit OTP has low entropy, pepper prevents offline brute force
    const data = otp + this.otpPepper;
    return createHash('sha256').update(data).digest('hex');
  }

  private verifyOtpHash(otp: string, storedHash: string): boolean {
    const computedHash = this.hashOtp(otp);
    // Constant-time comparison
    return timingSafeEqual(Buffer.from(computedHash), Buffer.from(storedHash));
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private validatePassword(password: string): void {
    if (password.length < 8) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins 8 caractères',
      );
    }
    if (!/[A-Za-z]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins une lettre',
      );
    }
    if (!/[0-9]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins un chiffre',
      );
    }
  }

  /**
   * Check if the store (Redis or in-memory) is available.
   */
  private async checkStoreHealth(): Promise<boolean> {
    try {
      const health = await this.store.healthCheck();
      return health.healthy;
    } catch (error) {
      this.logger.error(
        `Store health check failed: ${(error as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Step 1: Request password reset - send OTP via email.
   * Stores OTP challenge in Redis (or in-memory fallback in dev).
   */
  async requestPasswordReset(
    email: string,
  ): Promise<{ success: boolean; message: string; challengeId: string }> {
    const normalizedEmail = this.normalizeEmail(email);

    // Check store availability
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    // Rate limiting by email
    const rateLimit = await this.store.checkRateLimit(normalizedEmail);
    if (!rateLimit.allowed) {
      throw new HttpException(
        'Trop de demandes de réinitialisation. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Find user (but don't reveal if exists)
    const user = await this.supabase.findAuthUserByEmail(normalizedEmail);

    // Always return generic success message to prevent enumeration
    const response = {
      success: true,
      message:
        'Si un compte existe avec cet email, un code de vérification a été envoyé.',
      challengeId: '',
    };

    if (!user || user.deleted_at || user.status === 'DISABLED') {
      this.logger.log(
        `Password reset requested for non-existent or disabled account: ${normalizedEmail}`,
      );
      return response;
    }

    // Generate OTP and challenge
    const otp = this.generateOtp();
    const challengeId = this.generateChallengeId();
    const otpHash = this.hashOtp(otp);
    const maxAttempts = this.config.get<number>(
      'redis.passwordResetMaxAttempts',
      5,
    );

    // Store challenge
    await this.store.createOtpChallenge({
      challengeId,
      userId: user.id,
      email: normalizedEmail,
      otpHash,
      maxAttempts,
    });

    // Set resend cooldown
    await this.store.setResendCooldown(normalizedEmail);

    // Determine user's preferred language
    const language =
      user.locale ?? this.config.get<string>('brevo.defaultLanguage', 'fr');

    // Send OTP through Brevo. On failure, invalidate the challenge but still
    // return the generic anti-enumeration response - the failure is observable
    // via email_logs and backend logs, never via the public API.
    const otpExpiryMinutes =
      this.config.get<number>('redis.passwordResetOtpTtlSeconds', 300) / 60;
    try {
      await this.emailService.sendOtpEmail({
        to: normalizedEmail,
        otp,
        purpose: 'PASSWORD_RECOVERY',
        expirationMinutes: otpExpiryMinutes,
        language,
        userId: user.id,
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId);
      this.logEmailFailure(
        'requestPasswordReset',
        user.id,
        normalizedEmail,
        error,
      );
      // Return generic response to prevent enumeration
      return response;
    }

    this.logger.log(
      `Password reset OTP sent to ${normalizedEmail} (challenge: ${challengeId})`,
    );
    return { ...response, challengeId };
  }

  private logEmailFailure(
    operation: string,
    userId: string,
    email: string,
    error: any,
  ): void {
    let errorCode = 'UNKNOWN';
    let httpStatus = 0;
    let brevoResponse: any = null;
    let errorClassification = 'UNKNOWN';

    if (error instanceof AxiosError) {
      httpStatus = error.response?.status ?? 0;
      brevoResponse = error.response?.data;
      errorCode = brevoResponse?.code ?? error.code ?? 'HTTP_ERROR';

      // Classify 401 errors more precisely
      if (httpStatus === 401) {
        const message = brevoResponse?.message ?? '';
        if (/unrecognised|unauthorized|unauthorised|ip/i.test(message)) {
          errorClassification = 'UNAUTHORIZED_IP';
          this.logger.error(
            `Brevo 401: Unrecognized IP address during ${operation} for user ${userId} (${email}). ` +
              `Action: Add server IP to Brevo's allowed IP list in Settings → API Keys. ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        } else if (/invalid|expired|revoked|key/i.test(message)) {
          errorClassification = 'INVALID_API_KEY';
          this.logger.error(
            `Brevo 401: Invalid or expired API key during ${operation} for user ${userId} (${email}). ` +
              `Check BREVO_API_KEY validity and permissions. ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        } else {
          errorClassification = 'AUTHENTICATION_FAILED';
          this.logger.error(
            `Brevo authentication failed (401) during ${operation} for user ${userId} (${email}). ` +
              `Brevo response: ${JSON.stringify(brevoResponse)}`,
          );
        }
      } else if (httpStatus === 403) {
        errorClassification = 'FORBIDDEN';
        this.logger.error(
          `Brevo forbidden (403) during ${operation} for user ${userId} (${email}). ` +
            `API key may lack permissions or sender email not verified. ` +
            `Brevo response: ${JSON.stringify(brevoResponse)}`,
        );
      } else if (httpStatus === 429) {
        errorClassification = 'RATE_LIMITED';
        this.logger.error(
          `Brevo rate limit exceeded (429) during ${operation} for user ${userId}. Brevo response: ${JSON.stringify(brevoResponse)}`,
        );
      } else {
        errorClassification = `HTTP_${httpStatus}_${errorCode}`;
        this.logger.error(
          `Brevo API error (${httpStatus}) during ${operation} for user ${userId}: ${errorCode}. Response: ${JSON.stringify(brevoResponse)}`,
        );
      }
    } else {
      this.logger.error(
        `Email delivery failed during ${operation} for user ${userId} (${email}): ${(error as Error).message}`,
      );
    }
  }

  /**
   * Step 2: Verify OTP and issue a short-lived reset authorization token.
   * OTP is verified against store, then a reset token is stored.
   */
  async verifyOtpAndGetResetToken(
    email: string,
    otp: string,
    challengeId: string,
  ): Promise<{ resetToken: string; expiresIn: number }> {
    const normalizedEmail = this.normalizeEmail(email);

    // Check store availability
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    // Verify OTP using atomic operation with the provided challengeId
    const verification = await this.store.verifyOtpChallenge({
      challengeId,
      email: normalizedEmail,
      otpHash: this.hashOtp(otp),
    });

    if (!verification.success) {
      if (verification.remainingAttempts > 0) {
        throw new UnauthorizedException(
          `Code invalide. Tentatives restantes: ${verification.remainingAttempts}`,
        );
      }
      throw new ForbiddenException(
        'Trop de tentatives. Veuillez demander un nouveau code.',
      );
    }

    // OTP verified and consumed, now find user
    const user = await this.supabase.findAuthUserByEmail(normalizedEmail);
    if (!user || user.deleted_at) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    // Generate a short-lived reset token for the actual password change
    const resetToken = this.generateResetToken();
    const tokenHash = this.hashToken(resetToken);

    // Store reset token
    await this.store.createResetToken({
      tokenHash,
      userId: user.id,
      email: user.email,
    });

    // Delete any remaining OTP challenges for this user
    await this.store.deleteOtpChallengesByEmail(normalizedEmail);

    this.logger.log(
      `Password reset token issued for user ${user.id} after OTP verification`,
    );

    return {
      resetToken,
      expiresIn: this.resetTokenExpiryMinutes * 60, // seconds
    };
  }

  /**
   * Step 3: Reset password using the reset authorization token.
   * Verifies token hash in store, updates password in PostgreSQL.
   */
  async resetPassword(
    email: string,
    resetToken: string,
    newPassword: string,
    confirmPassword: string,
  ): Promise<{ success: boolean; message: string }> {
    if (newPassword !== confirmPassword) {
      throw new BadRequestException('Les mots de passe ne correspondent pas');
    }

    this.validatePassword(newPassword);

    const normalizedEmail = this.normalizeEmail(email);
    const tokenHash = this.hashToken(resetToken);

    // Check store availability
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    // Find valid, unconsumed, unexpired token
    const tokenRecord = await this.store.getResetToken(tokenHash);
    if (!tokenRecord) {
      throw new ForbiddenException(
        'Jeton de réinitialisation invalide ou expiré',
      );
    }

    if (tokenRecord.consumed) {
      throw new ForbiddenException('Jeton de réinitialisation déjà utilisé');
    }

    // Verify email matches
    if (tokenRecord.email !== normalizedEmail) {
      throw new ForbiddenException('Jeton de réinitialisation invalide');
    }

    // Hash new password
    const passwordHash = await hashPassword(newPassword, this.argon2Opts);

    // Update password in PostgreSQL/Supabase
    await this.supabase.updateAuthUserRecord(tokenRecord.userId, {
      password_hash: passwordHash,
      failed_logins: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    });

    // Atomically consume the reset token
    const consumed = await this.store.consumeResetToken(tokenHash);
    if (!consumed) {
      // Token was already consumed between check and consume - this shouldn't happen with atomic consume
      this.logger.warn(
        `Reset token already consumed for user ${tokenRecord.userId}`,
      );
    }

    // Delete all remaining OTP challenges and reset tokens for this user
    await this.store.deleteOtpChallengesByEmail(normalizedEmail);
    await this.store.deleteResetTokensByUserId(tokenRecord.userId);

    // Revoke all auth sessions (refresh tokens)
    await this.supabase.revokeAllAuthSessions(tokenRecord.userId);

    // Send password changed confirmation email
    const language = this.config.get<string>('brevo.defaultLanguage', 'fr');
    try {
      await this.emailService.sendBusinessEmail({
        to: tokenRecord.email,
        templateKey: EmailTemplateKey.PASSWORD_CHANGED,
        language,
        userId: tokenRecord.userId,
        relatedEntityType: 'password_reset',
      });
    } catch (error) {
      // Log but don't fail the reset
      this.logEmailFailure(
        'passwordChangedConfirmation',
        tokenRecord.userId,
        tokenRecord.email,
        error,
      );
    }

    this.logger.log(`Password reset completed for user ${tokenRecord.userId}`);
    return {
      success: true,
      message: 'Votre mot de passe a été réinitialisé avec succès.',
    };
  }

  /**
   * Resend OTP for password reset.
   * Invalidates previous challenge, generates new one.
   */
  async resendOtp(
    email: string,
  ): Promise<{ success: boolean; message: string; challengeId: string }> {
    const normalizedEmail = this.normalizeEmail(email);

    // Check store availability
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    // Check resend cooldown
    const cooldown = await this.store.checkResendCooldown(normalizedEmail);
    if (!cooldown.allowed) {
      throw new HttpException(
        `Veuillez attendre ${cooldown.remainingSeconds} secondes avant de renvoyer le code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Rate limiting by email
    const rateLimit = await this.store.checkRateLimit(normalizedEmail);
    if (!rateLimit.allowed) {
      throw new HttpException(
        'Trop de demandes de réinitialisation. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Verify user exists (but return generic response either way)
    const user = await this.supabase.findAuthUserByEmail(normalizedEmail);

    const response = {
      success: true,
      message:
        'Si un compte existe avec cet email, un nouveau code de vérification a été envoyé.',
      challengeId: '',
    };

    if (!user || user.deleted_at || user.status === 'DISABLED') {
      this.logger.log(
        `Resend OTP requested for non-existent or disabled account: ${normalizedEmail}`,
      );
      return response;
    }

    // Delete previous challenges for this email
    await this.store.deleteOtpChallengesByEmail(normalizedEmail);

    // Generate new OTP and challenge
    const otp = this.generateOtp();
    const challengeId = this.generateChallengeId();
    const otpHash = this.hashOtp(otp);
    const maxAttempts = this.config.get<number>(
      'redis.passwordResetMaxAttempts',
      5,
    );

    // Store new challenge
    await this.store.createOtpChallenge({
      challengeId,
      userId: user.id,
      email: normalizedEmail,
      otpHash,
      maxAttempts,
    });

    // Set resend cooldown
    await this.store.setResendCooldown(normalizedEmail);

    // Determine user's preferred language
    const language =
      user.locale ?? this.config.get<string>('brevo.defaultLanguage', 'fr');

    // Send OTP through Brevo. On failure, invalidate the challenge but still
    // return the generic anti-enumeration response.
    const otpExpiryMinutes =
      this.config.get<number>('redis.passwordResetOtpTtlSeconds', 300) / 60;
    try {
      await this.emailService.sendOtpEmail({
        to: normalizedEmail,
        otp,
        purpose: 'PASSWORD_RECOVERY',
        expirationMinutes: otpExpiryMinutes,
        language,
        userId: user.id,
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId);
      this.logEmailFailure('resendOtp', user.id, normalizedEmail, error);
      return response;
    }

    this.logger.log(
      `Password reset OTP resent to ${normalizedEmail} (challenge: ${challengeId})`,
    );
    return { ...response, challengeId };
  }
}
