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
  ConflictException,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'crypto';
import { SupabaseService } from '../../database/supabase.service.js';
import { EmailService } from '../email/email.service.js';
import { EmailTemplateKey } from '../email/email.types.js';
import type { PasswordResetStore } from './password-reset-otp.service.js';
import { PasswordResetRedisService } from '../../database/redis.module.js';
import { InMemoryAccountDeletionStore } from '../../database/in-memory-account-deletion.store.js';

const TOKEN_LENGTH = 32;
const DEFAULT_DELETION_TOKEN_EXPIRY_MINUTES = 10;
const OTP_LENGTH_MIN = 100000;
const OTP_LENGTH_MAX = 1000000;
const CHALLENGE_ID_BYTES = 16;

/**
 * Secure account-deletion workflow:
 *
 *   requestOtp  → OTP challenge bound to the AUTHENTICATED user (userId is
 *                 always resolved server-side; the client can never choose
 *                 whose account is deleted or which email is used).
 *   verifyOtp   → consumes the challenge atomically and issues a short-lived,
 *                 single-use deletion authorization token.
 *   confirm     → consumes the token atomically, deletes owned storage
 *                 objects, then runs the `delete_user_account` Postgres RPC
 *                 which performs the whole database deletion in ONE
 *                 transaction.
 *
 * The OTP/token store uses the dedicated `trustmove:account-deletion` key
 * prefix, so deletion credentials can never be replayed as password-reset
 * credentials (and vice versa).
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private config: ConfigService,
    private supabase: SupabaseService,
    private emailService: EmailService,
    @Inject('DELETION_REDIS_SERVICE')
    private redis: PasswordResetRedisService,
    private inMemoryStore: InMemoryAccountDeletionStore,
  ) {}

  private get isProduction(): boolean {
    return this.config.get<string>('app.nodeEnv') === 'production';
  }

  private get store(): PasswordResetStore {
    if (this.redis.client && !this.isProduction) {
      return this.redis;
    }
    if (this.isProduction) {
      return this.redis;
    }
    return this.inMemoryStore;
  }

  private get deletionTokenExpiryMinutes(): number {
    return this.config.get<number>(
      'auth.resetTokenExpiryMinutes',
      DEFAULT_DELETION_TOKEN_EXPIRY_MINUTES,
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
   * Step 1 — request a deletion OTP for the authenticated user.
   * The recipient email always comes from the users table, never the client.
   */
  async requestDeletionOtp(
    userId: string,
  ): Promise<{ challengeId: string; expiresIn: number }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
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
        purpose: 'ACCOUNT_DELETION',
        expirationMinutes: otpExpiryMinutes,
        language,
        userId: user.id,
      });
    } catch (error) {
      await this.store.deleteOtpChallenge(challengeId);
      this.logger.error(
        `Deletion OTP email failed for user ${user.id}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Service de messagerie temporairement indisponible',
      );
    }

    this.logger.log(`Account-deletion OTP sent for user ${user.id}`);
    return {
      challengeId,
      expiresIn: this.config.get<number>(
        'redis.passwordResetOtpTtlSeconds',
        300,
      ),
    };
  }

  /**
   * Step 2 — verify the OTP and issue a short-lived deletion token.
   * The challenge must belong to the authenticated user AND their current
   * account email; OTPs issued for other purposes live in a different store
   * namespace and can never satisfy this check.
   */
  async verifyDeletionOtp(
    userId: string,
    challengeId: string,
    otp: string,
  ): Promise<{ deletionToken: string; expiresIn: number }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const email = this.normalizeEmail(user.email);

    const challenge = await this.store.getOtpChallenge(challengeId);
    if (!challenge) {
      throw new UnauthorizedException('Code invalide ou expiré');
    }
    // Bind the challenge to THIS authenticated account — a challengeId
    // issued to another user (or another email) must never authorize
    // deleting this account.
    if (challenge.userId !== user.id || challenge.email !== email) {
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

    // Invalidate any other outstanding deletion credentials, then issue the
    // single-use deletion authorization token.
    await this.store.deleteOtpChallengesByEmail(email);
    await this.store.deleteResetTokensByUserId(user.id);

    const deletionToken = this.generateToken();
    await this.store.createResetToken({
      tokenHash: this.hashToken(deletionToken),
      userId: user.id,
      email,
    });

    this.logger.log(`Deletion authorization issued for user ${user.id}`);
    return {
      deletionToken,
      expiresIn: this.deletionTokenExpiryMinutes * 60,
    };
  }

  /**
   * Step 3 — confirm and execute the deletion.
   * Storage objects are removed BEFORE the database transaction so a storage
   * failure aborts cleanly with the account still intact; the RPC then
   * performs every remaining DB change atomically.
   */
  async confirmDeletion(
    userId: string,
    deletionToken: string,
  ): Promise<{ success: boolean; message: string }> {
    if (!(await this.checkStoreHealth())) {
      throw new ServiceUnavailableException(
        'Service temporairement indisponible. Veuillez réessayer plus tard.',
      );
    }

    const user = await this.getActiveUser(userId);
    const email = this.normalizeEmail(user.email);
    const tokenHash = this.hashToken(deletionToken);

    const tokenRecord = await this.store.getResetToken(tokenHash);
    if (!tokenRecord) {
      throw new ForbiddenException(
        'Autorisation de suppression invalide ou expirée',
      );
    }
    if (tokenRecord.consumed) {
      throw new ForbiddenException('Autorisation de suppression déjà utilisée');
    }
    // The token is bound to the authenticated user and their account email.
    if (tokenRecord.userId !== user.id || tokenRecord.email !== email) {
      throw new ForbiddenException('Autorisation de suppression invalide');
    }

    // Consume FIRST: single-use even if a later stage fails (a retry requires
    // a fresh OTP — safe, never replayable).
    const consumed = await this.store.consumeResetToken(tokenHash);
    if (!consumed) {
      throw new ForbiddenException('Autorisation de suppression déjà utilisée');
    }
    await this.store.deleteResetTokensByUserId(user.id);

    // Phase A — storage cleanup. Collect every owned file path, delete the
    // objects, and abort BEFORE touching the database if anything fails so
    // the operation stays retryable and no private file is left claimed-deleted.
    const storagePaths = await this.collectOwnedStoragePaths(user.id);
    await this.deleteStorageObjects(storagePaths);

    // Phase B — atomic database deletion.
    let result: any;
    try {
      result = await this.supabase.rpc('delete_user_account', {
        p_user_id: user.id,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/PGRST202|Could not find the function/i.test(msg)) {
        this.logger.error(
          `delete_user_account RPC missing in schema cache — ` +
            `apply supabase/migrations/018_account_deletion.sql to the ` +
            `production database. (${msg})`,
        );
        throw new ServiceUnavailableException(
          'La suppression du compte est temporairement indisponible.',
        );
      }
      if (/already_deleted/i.test(msg)) {
        throw new ConflictException('Ce compte a déjà été supprimé');
      }
      if (/user_not_found/i.test(msg)) {
        throw new NotFoundException('Compte introuvable');
      }
      this.logger.error(
        `delete_user_account RPC failed for user ${user.id}: ${msg}`,
      );
      throw new ServiceUnavailableException(
        'La suppression du compte a échoué. Veuillez réessayer.',
      );
    }

    this.logger.log(
      `Account deletion completed for user ${user.id} ` +
        `(provider_profile=${result?.provider_profile_id ?? 'none'}, ` +
        `deleted_requests=${(result?.deleted_request_ids ?? []).length})`,
    );

    // Phase C — best-effort confirmation email to the ORIGINAL address
    // (captured before anonymization). Never blocks the response.
    try {
      await this.emailService.sendBusinessEmail({
        to: email,
        templateKey: EmailTemplateKey.ACCOUNT_DELETED,
        language:
          user.locale ??
          this.config.get<string>('brevo.defaultLanguage', 'fr'),
        userId: user.id,
        relatedEntityType: 'account_deletion',
        relatedEntityId: user.id,
      });
    } catch (error) {
      this.logger.warn(
        `Deletion confirmation email failed for user ${user.id}: ${(error as Error).message}`,
      );
    }

    try {
      await this.supabase.createAuditLog({
        actorId: null,
        action: 'ACCOUNT_DELETION_CONFIRMED',
        entity: 'User',
        entityId: user.id,
        afterData: { deleted: true },
      });
    } catch {
      // audit failure must not break the response
    }

    return {
      success: true,
      message: 'Votre compte a été définitivement supprimé.',
    };
  }

  /**
   * PostgREST raises PGRST205/42P01 when a table is absent from the schema
   * cache. The production database has confirmed schema drift (e.g.
   * password_reset_tokens, possibly user_documents were never migrated), so
   * storage-path discovery must tolerate missing tables: a table that does
   * not exist cannot contain this user's files — there is nothing to clean.
   * Any OTHER error still propagates and aborts the deletion.
   */
  private isMissingRelationError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    return /PGRST205|42P01|schema cache|does not exist|Could not find the table/i.test(
      msg,
    );
  }

  private async findManyTolerant(
    table: string,
    options: Parameters<SupabaseService['findMany']>[1],
  ): Promise<{ data: any[] }> {
    try {
      const result = await this.supabase.findMany<any>(table, options);
      return { data: result.data ?? [] };
    } catch (error) {
      if (this.isMissingRelationError(error)) {
        this.logger.warn(
          `Table "${table}" absent from database schema; treating as empty during account deletion`,
        );
        return { data: [] };
      }
      throw error;
    }
  }

  // ------------------------------------------------------------------
  // Storage cleanup
  // ------------------------------------------------------------------

  /**
   * Collect storage object paths owned by the deleting account:
   *  - user_documents (staged uploads)
   *  - provider_documents of their provider profile, EXCLUDING paths still
   *    referenced by offer_documents of retained offers (shared objects)
   *  - request_documents of requests that will be deleted by the RPC
   *    (commercially inert: no offers, no execution file)
   */
  private async collectOwnedStoragePaths(userId: string): Promise<string[]> {
    const paths = new Set<string>();
    const addPaths = (rows: any[]) => {
      for (const row of rows ?? []) {
        if (row?.file_path) paths.add(String(row.file_path));
      }
    };

    // Staged user documents.
    const userDocs = await this.findManyTolerant('user_documents', {
      filter: { uploaded_by: userId },
      pageSize: 1000,
    });
    addPaths(userDocs.data);

    // Provider documents (minus paths shared with retained offer_documents).
    let profile: any = null;
    try {
      profile = await this.supabase.findProviderProfileByUserId(userId);
    } catch (error) {
      if (!this.isMissingRelationError(error)) throw error;
      this.logger.warn(
        'Table "provider_profiles" absent from database schema; skipping provider document cleanup',
      );
    }
    if (profile?.id) {
      const providerDocs = await this.findManyTolerant('provider_documents', {
        filter: { provider_profile_id: profile.id },
        pageSize: 1000,
      });
      const providerPaths = (providerDocs.data ?? [])
        .map((d: any) => d.file_path)
        .filter(Boolean)
        .map(String);
      if (providerPaths.length) {
        const shared = await this.findManyTolerant('offer_documents', {
          filter: { file_path: { in: providerPaths } },
          pageSize: 5000,
        });
        const sharedPaths = new Set(
          (shared.data ?? []).map((d: any) => String(d.file_path)),
        );
        for (const p of providerPaths) {
          if (!sharedPaths.has(p)) paths.add(p);
        }
      }
    }

    // request_documents of requests the RPC will delete (same predicate:
    // client-owned, not soft-deleted, no offers, no execution file).
    const requests = await this.findManyTolerant('requests', {
      filter: { client_id: userId, deleted_at: null },
      pageSize: 1000,
    });
    const candidateIds = (requests.data ?? []).map((r: any) => r.id);
    if (candidateIds.length) {
      const [offers, execFiles] = await Promise.all([
        this.findManyTolerant('offers', {
          filter: { request_id: { in: candidateIds } },
          pageSize: 5000,
        }),
        this.findManyTolerant('execution_files', {
          filter: { request_id: { in: candidateIds } },
          pageSize: 1000,
        }),
      ]);
      const commercial = new Set<string>();
      for (const o of offers.data ?? []) commercial.add(o.request_id);
      for (const e of execFiles.data ?? []) commercial.add(e.request_id);
      const deletableIds = candidateIds.filter((id) => !commercial.has(id));
      if (deletableIds.length) {
        const docs = await this.findManyTolerant('request_documents', {
          filter: { request_id: { in: deletableIds } },
          pageSize: 5000,
        });
        addPaths(docs.data);
      }
    }

    return [...paths];
  }

  /**
   * Delete every collected storage object. Any failure aborts the whole
   * deletion BEFORE the database phase so private files are never orphaned
   * behind a "deleted" account and the operation remains retryable.
   */
  private async deleteStorageObjects(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const bucket = this.supabase.getStorageBucket();
    const failures: string[] = [];
    for (const path of paths) {
      try {
        await this.supabase.deleteFile(bucket, path);
      } catch (error) {
        failures.push(path);
        this.logger.warn(
          `Storage delete failed during account deletion (${path}): ${(error as Error).message}`,
        );
      }
    }
    if (failures.length) {
      throw new ServiceUnavailableException(
        'La suppression des fichiers associés a échoué. Veuillez réessayer.',
      );
    }
  }
}
