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
import { randomBytes, randomInt, createHash } from 'crypto';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailTemplateKey } from '../email/email.types.js';
import type { PasswordResetStore } from './password-reset-otp.service.js';
import { PasswordResetRedisService } from '../../database/redis.module.js';
import { InMemoryPasswordChangeStore } from '../../database/in-memory-password-change.store.js';
import {
  hashPassword,
  type PasswordHashOptions,
} from '../../common/utils/password.js';

const TOKEN_LENGTH = 32;
const OTP_LENGTH_MIN = 100000;
const OTP_LENGTH_MAX = 1000000;
const CHALLENGE_ID_BYTES = 16;
const DEFAULT_CHANGE_TOKEN_EXPIRY_MINUTES = 10;

/**
 * Secure authenticated password-change workflow:
 *
 *   requestOtp → OTP challenge bound to the AUTHENTICATED user and their
 *                registered email (never client-supplied), stored under the
 *                dedicated `trustmove:password-change` key prefix and emailed
 *                to that address with purpose PASSWORD_CHANGE.
 *   verifyOtp  → atomically consumes the challenge and issues a short-lived,
 *                single-use password-change authorization token (stored in
 *                the SAME namespaced store — it can never be replayed as a
 *                password-reset, account-deletion or email-change token).
 *   confirm    → consumes the token atomically FIRST (single-use even under
 *                concurrency), validates the password policy, hashes with the
 *                existing Argon2id configuration, updates ONLY the
 *                authenticated user's password_hash, revokes all sessions,
 *                and sends the PASSWORD_CHANGED confirmation email.
 *
 * This flow is fully independent from the unauthenticated forgot-password
 * flow: different store namespace, different OTP purpose, JWT required on
 * every step, and identity always resolved server-side from the token.
 */
@Injectable()
export class PasswordChangeService {
  private readonly logger = new Logger(PasswordChangeService.name);

  constructor(
    private config: ConfigService,
    private supabase: SupabaseService,
    private emailService: EmailService,
    @Inject('PASSWORD_CHANGE_REDIS_SERVICE')
    private redis: PasswordResetRedisService,
    private inMemoryStore: InMemoryPasswordChangeStore,
  ) {}

  private get isProduction(): boolean {
    return this.config.get<string>('app.nodeEnv') === 'production';
  }

  private get store(): PasswordResetStore {
    if (this.isProduction) {
      return this.redis;
    }
    if (this.redis.client) {
      return this.redis;
    }
    return this.inMemoryStore;
  }

  private get argon2Opts(): PasswordHashOptions {
    return {
      memoryCost: this.config.get<number>('auth.argon2MemoryCost', 65536),
      timeCost: this.config.get<number>('auth.argon2TimeCost', 3),
      parallelism: this.config.get<number>('auth.argon2Parallelism', 4),
    };
  }

  private get changeTokenExpiryMinutes(): number {
    return this.config.get<number>(
      'auth.resetTokenExpiryMinutes',
      DEFAULT_CHANGE_TOKEN_EXPIRY_MINUTES,
    );
  }

  private get otpPepper(): string {
    return this.config.get<string>('redis.otpPepper', '');
  }

  private generateToken(): string {
    return randomBytes(TOKEN_LENGTH).toString('hex');
  }

  private generateChallengeId(): string {
    return randomBytes(CHALLENGE_ID_BYTES).toString('hex');
  }

  private generateOtp(): string {
    return randomInt(OTP_LENGTH_MIN, OTP_LENGTH_MAX).toString();
  }

  private hashOtp(otp: string): string {
    return createHash('sha256')
      .update(otp + this.otpPepper)
      .digest('hex');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  /** Same policy as registration / password recovery. */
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

  private async checkStoreHealth(): Promise<boolean> {
    try {
      const health = await this.store.healthCheck();
      return health.healthy;
    } catch {
      return false;
    }
  }

  private async getActiveUser(userId: string): Promise<any> {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at) {
      throw new NotFoundException('Compte introuvable');
    }
    return user;
  }

  /**
   * Step 1 — request a password-change OTP.
   * The destination email ALWAYS comes from the users table; the client
   * supplies nothing but the authenticated JWT.
   */
  async requestOtp(
    userId: string,
  ): Promise<{ challengeId: string; expiresIn: number }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    if (!user.email) {
      throw new BadRequestException(
        'Aucune adresse email enregistrée sur ce compte',
      );
    }
    const email = this.normalizeEmail(user.email);

    const rateLimit = await this.store.checkRateLimit(email);
    if (!rateLimit.allowed) {
      throw new HttpException(
        'Trop de demandes. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const cooldown = await this.store.checkResendCooldown(email);
    if (!cooldown.allowed) {
      throw new HttpException(
        `Veuillez attendre ${cooldown.remainingSeconds} secondes avant de renvoyer le code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Only the newest challenge for this account's email stays usable.
    await this.store.deleteOtpChallengesByEmail(email);

    const otp = this.generateOtp();
    const challengeId = this.generateChallengeId();

    await this.store.createOtpChallenge({
      challengeId,
      userId: user.id,
      email,
      otpHash: this.hashOtp(otp),
      maxAttempts: this.config.get<number>('redis.passwordResetMaxAttempts', 5),
    });
    await this.store.setResendCooldown(email);

    const language =
      user.locale ?? this.config.get<string>('brevo.defaultLanguage', 'fr');
    const otpExpiryMinutes =
      this.config.get<number>('redis.passwordResetOtpTtlSeconds', 300) / 60;

    try {
      await this.emailService.sendOtpEmail({
        to: email,
        otp,
        purpose: 'PASSWORD_CHANGE',
        expirationMinutes: otpExpiryMinutes,
        language,
        userId: user.id,
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId);
      this.logger.error(
        `Password-change OTP email failed for user ${user.id}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Service de messagerie temporairement indisponible',
      );
    }

    try {
      await this.supabase.createAuditLog({
        actorId: user.id,
        action: 'PASSWORD_CHANGE_OTP_REQUESTED',
        entity: 'User',
        entityId: user.id,
      });
    } catch {
      // audit failure must not break the response
    }

    this.logger.log(`Password-change OTP sent for user ${user.id}`);
    return {
      challengeId,
      expiresIn: this.config.get<number>(
        'redis.passwordResetOtpTtlSeconds',
        300,
      ),
    };
  }

  /**
   * Step 2 — verify the OTP and issue a single-use change token.
   * The challenge must belong to the authenticated user AND their current
   * registered email; OTPs issued for other purposes live in a different
   * store namespace and can never satisfy this check.
   */
  async verifyOtp(
    userId: string,
    challengeId: string,
    otp: string,
  ): Promise<{ passwordChangeToken: string; expiresIn: number }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const email = this.normalizeEmail(user.email ?? '');

    const challenge = await this.store.getOtpChallenge(challengeId);
    if (
      !challenge ||
      challenge.userId !== user.id ||
      challenge.email !== email
    ) {
      throw new UnauthorizedException('Code invalide ou expiré');
    }

    // Atomic verify + consume (Redis Lua / in-memory equivalent).
    const verification = await this.store.verifyOtpChallenge({
      challengeId,
      email,
      otpHash: this.hashOtp(otp.trim()),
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

    // Invalidate any other outstanding password-change credentials, then
    // issue the single-use change authorization token.
    await this.store.deleteOtpChallengesByEmail(email);
    await this.store.deleteResetTokensByUserId(user.id);

    const token = this.generateToken();
    await this.store.createResetToken({
      tokenHash: this.hashToken(token),
      userId: user.id,
      email,
    });

    try {
      await this.supabase.createAuditLog({
        actorId: user.id,
        action: 'PASSWORD_CHANGE_OTP_VERIFIED',
        entity: 'User',
        entityId: user.id,
      });
    } catch {
      // audit failure must not break the response
    }

    this.logger.log(`Password-change authorization issued for user ${user.id}`);
    return {
      passwordChangeToken: token,
      expiresIn: this.changeTokenExpiryMinutes * 60,
    };
  }

  /**
   * Step 3 — consume the change token and set the new password.
   * The token is consumed BEFORE the database write: it is single-use even
   * if a later stage fails, and two concurrent confirmations can never both
   * succeed.
   */
  async confirm(
    userId: string,
    passwordChangeToken: string,
    newPassword: string,
  ): Promise<{ success: boolean; message: string }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const email = this.normalizeEmail(user.email ?? '');
    const tokenHash = this.hashToken(passwordChangeToken);

    const tokenRecord = await this.store.getResetToken(tokenHash);
    if (!tokenRecord) {
      throw new ForbiddenException(
        'Autorisation de modification invalide ou expirée',
      );
    }
    if (tokenRecord.consumed) {
      throw new ForbiddenException('Autorisation de modification déjà utilisée');
    }
    // The token is bound to THIS authenticated user and their CURRENT
    // registered email — it can never change another account's password or
    // survive an email change.
    if (tokenRecord.userId !== user.id || tokenRecord.email !== email) {
      throw new ForbiddenException('Autorisation de modification invalide');
    }

    this.validatePassword(newPassword);

    // Consume FIRST: single-use guarantee under concurrency. A failed DB
    // update simply forces the user to request a fresh OTP — never a replay.
    const consumed = await this.store.consumeResetToken(tokenHash);
    if (!consumed) {
      throw new ForbiddenException('Autorisation de modification déjà utilisée');
    }
    await this.store.deleteResetTokensByUserId(user.id);
    await this.store.deleteOtpChallengesByEmail(email);

    const passwordHash = await hashPassword(newPassword, this.argon2Opts);

    try {
      await this.supabase.updateAuthUserRecord(user.id, {
        password_hash: passwordHash,
        failed_logins: 0,
        locked_until: null,
        updated_at: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.error(
        `Password-change update failed for user ${user.id}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'La modification du mot de passe a échoué. Veuillez réessayer.',
      );
    }

    // Existing session policy: password changes revoke ALL sessions so the
    // user must log in fresh with the new password.
    await this.supabase.revokeAllAuthSessions(user.id);

    // Best-effort confirmation to the registered email. Never blocks.
    try {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.PASSWORD_CHANGED,
        language:
          user.locale ??
          this.config.get<string>('brevo.defaultLanguage', 'fr'),
        userId: user.id,
        relatedEntityType: 'password_change',
        relatedEntityId: user.id,
      });
    } catch (error) {
      this.logger.warn(
        `Password-change confirmation email failed for user ${user.id}: ${(error as Error).message}`,
      );
    }

    try {
      await this.supabase.createAuditLog({
        actorId: user.id,
        action: 'PASSWORD_CHANGE_SUCCEEDED',
        entity: 'User',
        entityId: user.id,
      });
    } catch {
      // audit failure must not break the response
    }

    this.logger.log(`Password changed for user ${user.id}`);
    return {
      success: true,
      message: 'Votre mot de passe a été modifié avec succès.',
    };
  }
}
