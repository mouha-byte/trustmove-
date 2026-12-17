import {
  Injectable,
  Logger,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  Inject,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, createHash } from 'crypto';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailTemplateKey } from '../email/email.types.js';
import type { PasswordResetStore } from './password-reset-otp.service.js';
import { PasswordResetRedisService } from '../../database/redis.module.js';
import { AppCacheService } from '../../database/app-cache.service.js';
import { InMemoryEmailChangeStore } from '../../database/in-memory-email-change.store.js';

const OTP_LENGTH_MIN = 100000;
const OTP_LENGTH_MAX = 1000000;
const CHALLENGE_ID_BYTES = 16;

/**
 * Secure authenticated email-change workflow:
 *
 *   request → validates the NEW address, binds it to `users.pending_email`
 *             (single source of truth — last request wins), stores a
 *             user-bound OTP challenge under the dedicated
 *             `trustmove:email-change` key prefix and emails the code to the
 *             NEW address. `users.email` is NEVER touched here.
 *   verify  → requires a pending_email, binds the challenge to BOTH the
 *             authenticated user and that pending address, consumes the OTP
 *             atomically (Redis Lua / in-memory equivalent), re-checks
 *             uniqueness, then performs ONE UPDATE that swaps `email`,
 *             stamps `email_verified_at` (the OTP proves ownership of the
 *             new address) and clears the pending state.
 *
 * Resend is the same `request` endpoint: the per-user resend cooldown and
 * hourly rate limit are enforced by the shared OTP store mechanisms, and a
 * new request simply overwrites pending_email + issues a fresh challenge.
 *
 * An OTP issued for another purpose lives in a different store namespace and
 * can never satisfy an email-change verification, and vice versa.
 */
@Injectable()
export class EmailChangeService {
  private readonly logger = new Logger(EmailChangeService.name);

  constructor(
    private config: ConfigService,
    private supabase: SupabaseService,
    private emailService: EmailService,
    @Inject('EMAIL_CHANGE_REDIS_SERVICE')
    private redis: PasswordResetRedisService,
    private inMemoryStore: InMemoryEmailChangeStore,
    // Optional: pending_email is part of the cached /users/me payload.
    @Optional() private appCache?: AppCacheService,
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

  private get otpPepper(): string {
    return this.config.get<string>('redis.otpPepper', '');
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private generateOtp(): string {
    return randomInt(OTP_LENGTH_MIN, OTP_LENGTH_MAX).toString();
  }

  private generateChallengeId(): string {
    return randomBytes(CHALLENGE_ID_BYTES).toString('hex');
  }

  private hashOtp(otp: string): string {
    return createHash('sha256')
      .update(otp + this.otpPepper)
      .digest('hex');
  }

  /**
   * Rate limiting / resend cooldown are keyed per USER (not per target
   * address) so a single account cannot spray OTP emails at arbitrary
   * addresses, and the limits survive switching between target emails.
   */
  private rateLimitKey(userId: string): string {
    return `user:${userId}`;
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
   * Returns the active account currently holding `email`, excluding
   * soft-deleted rows. Returns null when the address is free.
   */
  private async findActiveEmailOwner(
    email: string,
    excludeUserId: string,
  ): Promise<any | null> {
    const existing = await this.supabase.findAuthUserByEmail(email);
    if (existing && !existing.deleted_at && existing.id !== excludeUserId) {
      return existing;
    }
    return null;
  }

  private isDuplicateEmailError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    return /duplicate key|23505|users_active_email_key/i.test(msg);
  }

  private isMissingPendingColumnError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    return /pending_email|PGRST204|column .* does not exist|schema cache/i.test(
      msg,
    );
  }

  /**
   * Step 1 — request an email-change OTP for the NEW address.
   * The target email comes from the request body (validated), the account
   * identity always comes from the JWT — clients cannot choose whose email
   * is changed.
   */
  async requestEmailChange(
    userId: string,
    rawNewEmail: string,
  ): Promise<{ challengeId: string; expiresIn: number }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const newEmail = this.normalizeEmail(rawNewEmail);

    if (newEmail === this.normalizeEmail(user.email ?? '')) {
      throw new BadRequestException(
        "La nouvelle adresse email est identique à l'adresse actuelle",
      );
    }

    if (await this.findActiveEmailOwner(newEmail, user.id)) {
      // Generic conflict — does not confirm account details beyond the
      // fact that the address cannot be used for this change.
      throw new ConflictException(
        'Cette adresse email est déjà associée à un autre compte',
      );
    }

    const rateKey = this.rateLimitKey(user.id);
    const rateLimit = await this.store.checkRateLimit(rateKey);
    if (!rateLimit.allowed) {
      throw new HttpException(
        'Trop de demandes. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const cooldown = await this.store.checkResendCooldown(rateKey);
    if (!cooldown.allowed) {
      throw new HttpException(
        `Veuillez attendre ${cooldown.remainingSeconds} secondes avant de renvoyer le code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Only the newest challenge for this target address stays usable.
    await this.store.deleteOtpChallengesByEmail(newEmail);

    const otp = this.generateOtp();
    const challengeId = this.generateChallengeId();

    await this.store.createOtpChallenge({
      challengeId,
      userId: user.id,
      email: newEmail,
      otpHash: this.hashOtp(otp),
      maxAttempts: this.config.get<number>('redis.passwordResetMaxAttempts', 5),
    });

    // Persist the pending target so GET /users/me can expose it and so
    // verify can bind the challenge to exactly one address. Last request
    // wins; any older challenge for a different address stops matching.
    try {
      await this.supabase.updateAuthUserRecord(user.id, {
        pending_email: newEmail,
        pending_email_requested_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId).catch(() => {});
      if (this.isMissingPendingColumnError(error)) {
        this.logger.error(
          'users.pending_email missing — apply supabase/migrations/020_email_change.sql',
        );
        throw new ServiceUnavailableException(
          'Le changement d\'adresse email est temporairement indisponible.',
        );
      }
      throw error;
    }
    await this.appCache?.invalidateUserProfile(user.id);

    await this.store.setResendCooldown(rateKey);

    const language =
      user.locale ?? this.config.get<string>('brevo.defaultLanguage', 'fr');
    const otpExpiryMinutes =
      this.config.get<number>('redis.passwordResetOtpTtlSeconds', 300) / 60;

    try {
      await this.emailService.sendOtpEmail({
        to: newEmail,
        otp,
        purpose: 'EMAIL_CHANGE',
        expirationMinutes: otpExpiryMinutes,
        language,
        userId: user.id,
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId).catch(() => {});
      await this.clearPendingEmail(user.id).catch(() => {});
      this.logger.error(
        `Email-change OTP email failed for user ${user.id}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Service de messagerie temporairement indisponible',
      );
    }

    try {
      await this.supabase.createAuditLog({
        actorId: user.id,
        action: 'EMAIL_CHANGE_REQUESTED',
        entity: 'User',
        entityId: user.id,
        afterData: { pendingEmail: newEmail },
      });
    } catch {
      // audit failure must not break the response
    }

    this.logger.log(`Email-change OTP sent for user ${user.id}`);
    return {
      challengeId,
      expiresIn: this.config.get<number>(
        'redis.passwordResetOtpTtlSeconds',
        300,
      ),
    };
  }

  /**
   * Step 2 — verify the OTP and atomically apply the email change.
   * The challenge must belong to the authenticated user AND match the
   * address currently stored in users.pending_email; a challenge issued for
   * a superseded request (or another account) can never verify.
   */
  async verifyEmailChange(
    userId: string,
    challengeId: string,
    otp: string,
  ): Promise<{ success: boolean; email: string; emailVerifiedAt: string }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const pendingEmail = user.pending_email
      ? this.normalizeEmail(user.pending_email)
      : null;
    if (!pendingEmail) {
      throw new BadRequestException(
        "Aucune vérification d'adresse email n'est en cours",
      );
    }

    const challenge = await this.store.getOtpChallenge(challengeId);
    if (
      !challenge ||
      challenge.userId !== user.id ||
      challenge.email !== pendingEmail
    ) {
      throw new UnauthorizedException('Code invalide ou expiré');
    }

    // Atomic verify + consume — single-use even under concurrency.
    const verification = await this.store.verifyOtpChallenge({
      challengeId,
      email: pendingEmail,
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

    // Re-check uniqueness: another account may have claimed the address
    // between request and verify.
    if (await this.findActiveEmailOwner(pendingEmail, user.id)) {
      await this.clearPendingEmail(user.id).catch(() => {});
      throw new ConflictException(
        'Cette adresse email est déjà associée à un autre compte',
      );
    }

    const now = new Date().toISOString();
    try {
      await this.supabase.updateAuthUserRecord(user.id, {
        email: pendingEmail,
        // The OTP proves ownership of the new address → verified.
        email_verified_at: now,
        pending_email: null,
        pending_email_requested_at: null,
        updated_at: now,
      });
    } catch (error) {
      if (this.isDuplicateEmailError(error)) {
        // Unique index (users_active_email_key) caught a concurrent claim.
        await this.clearPendingEmail(user.id).catch(() => {});
        throw new ConflictException(
          'Cette adresse email est déjà associée à un autre compte',
        );
      }
      if (this.isMissingPendingColumnError(error)) {
        this.logger.error(
          'users.pending_email missing — apply supabase/migrations/020_email_change.sql',
        );
        throw new ServiceUnavailableException(
          'Le changement d\'adresse email est temporairement indisponible.',
        );
      }
      this.logger.error(
        `Email-change update failed for user ${user.id}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Le changement d\'adresse email a échoué. Veuillez réessayer.',
      );
    }
    await this.appCache?.invalidateUserProfile(user.id);

    // Best-effort confirmation to the NEW address. Never blocks the response.
    try {
      await this.emailService.sendBusinessEmail({
        to: pendingEmail,
        templateKey: EmailTemplateKey.EMAIL_CHANGED,
        language:
          user.locale ??
          this.config.get<string>('brevo.defaultLanguage', 'fr'),
        userId: user.id,
        relatedEntityType: 'email_change',
        relatedEntityId: user.id,
      });
    } catch (error) {
      this.logger.warn(
        `Email-change confirmation failed for user ${user.id}: ${(error as Error).message}`,
      );
    }

    try {
      await this.supabase.createAuditLog({
        actorId: user.id,
        action: 'EMAIL_CHANGE_COMPLETED',
        entity: 'User',
        entityId: user.id,
        afterData: { email: pendingEmail },
      });
    } catch {
      // audit failure must not break the response
    }

    this.logger.log(`Email changed for user ${user.id}`);
    return { success: true, email: pendingEmail, emailVerifiedAt: now };
  }

  private async clearPendingEmail(userId: string): Promise<void> {
    await this.supabase.updateAuthUserRecord(userId, {
      pending_email: null,
      pending_email_requested_at: null,
      updated_at: new Date().toISOString(),
    });
    await this.appCache?.invalidateUserProfile(userId);
  }
}
