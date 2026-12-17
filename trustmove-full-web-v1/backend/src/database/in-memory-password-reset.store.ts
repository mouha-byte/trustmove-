import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface OtpChallenge {
  userId: string;
  email: string;
  otpHash: string;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
}

interface ResetToken {
  userId: string;
  email: string;
  consumed: boolean;
  createdAt: string;
}

@Injectable()
export class InMemoryPasswordResetStore implements OnModuleDestroy {
  private readonly logger = new Logger(InMemoryPasswordResetStore.name);
  private readonly otpChallenges = new Map<string, OtpChallenge>();
  private readonly resetTokens = new Map<string, ResetToken>();
  private readonly rateLimits = new Map<
    string,
    { count: number; expiresAt: number }
  >();
  private readonly cooldowns = new Map<string, number>();
  /** Key namespace; subclasses may override for purpose isolation. */
  protected keyPrefix = 'trustmove:password-reset';
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private config: ConfigService) {
    // Cleanup expired entries every 5 minutes
    this.cleanupTimer = setInterval(() => this.cleanup(), 5 * 60 * 1000);
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private get passwordResetOtpTtlSeconds(): number {
    return this.config.get<number>('redis.passwordResetOtpTtlSeconds', 300);
  }

  private get passwordResetAuthTokenTtlSeconds(): number {
    return this.config.get<number>(
      'redis.passwordResetAuthTokenTtlSeconds',
      600,
    );
  }

  private get passwordResetMaxAttempts(): number {
    return this.config.get<number>('redis.passwordResetMaxAttempts', 5);
  }

  private get passwordResetResendCooldownSeconds(): number {
    return this.config.get<number>(
      'redis.passwordResetResendCooldownSeconds',
      60,
    );
  }

  private get passwordResetRateLimitPerHour(): number {
    return this.config.get<number>('redis.passwordResetRateLimitPerHour', 10);
  }

  private cleanup(): void {
    const now = Date.now();
    let otpCleaned = 0;
    let tokenCleaned = 0;
    let rateLimitCleaned = 0;
    let cooldownCleaned = 0;

    for (const [key, challenge] of this.otpChallenges.entries()) {
      const expiresAt =
        new Date(challenge.createdAt).getTime() +
        this.passwordResetOtpTtlSeconds * 1000;
      if (now > expiresAt) {
        this.otpChallenges.delete(key);
        otpCleaned++;
      }
    }

    for (const [key, token] of this.resetTokens.entries()) {
      const expiresAt =
        new Date(token.createdAt).getTime() +
        this.passwordResetAuthTokenTtlSeconds * 1000;
      if (now > expiresAt) {
        this.resetTokens.delete(key);
        tokenCleaned++;
      }
    }

    for (const [key, rl] of this.rateLimits.entries()) {
      if (now > rl.expiresAt) {
        this.rateLimits.delete(key);
        rateLimitCleaned++;
      }
    }

    for (const [key, expiresAt] of this.cooldowns.entries()) {
      if (now > expiresAt) {
        this.cooldowns.delete(key);
        cooldownCleaned++;
      }
    }

    if (otpCleaned || tokenCleaned || rateLimitCleaned || cooldownCleaned) {
      this.logger.debug(
        `In-memory store cleanup: ${otpCleaned} OTP, ${tokenCleaned} tokens, ${rateLimitCleaned} rate limits, ${cooldownCleaned} cooldowns removed`,
      );
    }
  }

  // ============================================
  // OTP CHALLENGE OPERATIONS
  // ============================================

  async createOtpChallenge(params: {
    challengeId: string;
    userId: string;
    email: string;
    otpHash: string;
    maxAttempts: number;
  }): Promise<void> {
    const key = `${this.keyPrefix}:otp:${params.challengeId}`;
    this.otpChallenges.set(key, {
      userId: params.userId,
      email: params.email,
      otpHash: params.otpHash,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      createdAt: new Date().toISOString(),
    });
  }

  async getOtpChallenge(challengeId: string): Promise<OtpChallenge | null> {
    const key = `${this.keyPrefix}:otp:${challengeId}`;
    const challenge = this.otpChallenges.get(key);
    if (!challenge) return null;

    // Check expiration
    const expiresAt =
      new Date(challenge.createdAt).getTime() +
      this.passwordResetOtpTtlSeconds * 1000;
    if (Date.now() > expiresAt) {
      this.otpChallenges.delete(key);
      return null;
    }
    return challenge;
  }

  async verifyOtpChallenge(params: {
    challengeId: string;
    email: string;
    otpHash: string;
  }): Promise<{
    success: boolean;
    consumed: boolean;
    remainingAttempts: number;
  }> {
    const key = `${this.keyPrefix}:otp:${params.challengeId}`;
    const challenge = this.otpChallenges.get(key);

    if (!challenge) {
      return { success: false, consumed: false, remainingAttempts: 0 };
    }

    // Check expiration
    const expiresAt =
      new Date(challenge.createdAt).getTime() +
      this.passwordResetOtpTtlSeconds * 1000;
    if (Date.now() > expiresAt) {
      this.otpChallenges.delete(key);
      return { success: false, consumed: false, remainingAttempts: 0 };
    }

    if (challenge.email !== params.email) {
      return { success: false, consumed: false, remainingAttempts: 0 };
    }

    if (challenge.otpHash !== params.otpHash) {
      challenge.attempts += 1;
      if (challenge.attempts >= challenge.maxAttempts) {
        this.otpChallenges.delete(key);
        return { success: false, consumed: false, remainingAttempts: 0 };
      }
      return {
        success: false,
        consumed: false,
        remainingAttempts: challenge.maxAttempts - challenge.attempts,
      };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      this.otpChallenges.delete(key);
      return { success: false, consumed: false, remainingAttempts: 0 };
    }

    // Success - consume the challenge
    this.otpChallenges.delete(key);
    return { success: true, consumed: true, remainingAttempts: 0 };
  }

  async deleteOtpChallenge(challengeId: string): Promise<void> {
    const key = `${this.keyPrefix}:otp:${challengeId}`;
    this.otpChallenges.delete(key);
  }

  async deleteOtpChallengesByEmail(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    for (const [key, challenge] of this.otpChallenges.entries()) {
      if (challenge.email === normalizedEmail) {
        this.otpChallenges.delete(key);
      }
    }
  }

  // ============================================
  // RESET TOKEN OPERATIONS
  // ============================================

  async createResetToken(params: {
    tokenHash: string;
    userId: string;
    email: string;
  }): Promise<void> {
    const key = `${this.keyPrefix}:token:${params.tokenHash}`;
    this.resetTokens.set(key, {
      userId: params.userId,
      email: params.email,
      consumed: false,
      createdAt: new Date().toISOString(),
    });
  }

  async getResetToken(tokenHash: string): Promise<ResetToken | null> {
    const key = `${this.keyPrefix}:token:${tokenHash}`;
    const token = this.resetTokens.get(key);
    if (!token) return null;

    // Check expiration
    const expiresAt =
      new Date(token.createdAt).getTime() +
      this.passwordResetAuthTokenTtlSeconds * 1000;
    if (Date.now() > expiresAt) {
      this.resetTokens.delete(key);
      return null;
    }
    return token;
  }

  async consumeResetToken(tokenHash: string): Promise<boolean> {
    const key = `${this.keyPrefix}:token:${tokenHash}`;
    const token = this.resetTokens.get(key);
    if (!token) return false;

    const expiresAt =
      new Date(token.createdAt).getTime() +
      this.passwordResetAuthTokenTtlSeconds * 1000;
    if (Date.now() > expiresAt) {
      this.resetTokens.delete(key);
      return false;
    }

    if (token.consumed) return false;

    token.consumed = true;
    return true;
  }

  async deleteResetTokensByUserId(userId: string): Promise<void> {
    for (const [key, token] of this.resetTokens.entries()) {
      if (token.userId === userId) {
        this.resetTokens.delete(key);
      }
    }
  }

  // ============================================
  // RATE LIMITING
  // ============================================

  async checkRateLimit(
    email: string,
  ): Promise<{ allowed: boolean; count: number }> {
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:ratelimit:${normalizedEmail}`;
    const now = Date.now();

    let rl = this.rateLimits.get(key);
    if (!rl || now > rl.expiresAt) {
      rl = { count: 0, expiresAt: now + 3600 * 1000 }; // 1 hour window
      this.rateLimits.set(key, rl);
    }

    rl.count += 1;
    return {
      allowed: rl.count <= this.passwordResetRateLimitPerHour,
      count: rl.count,
    };
  }

  async checkResendCooldown(
    email: string,
  ): Promise<{ allowed: boolean; remainingSeconds: number }> {
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:cooldown:${normalizedEmail}`;
    const expiresAt = this.cooldowns.get(key);

    if (expiresAt && Date.now() < expiresAt) {
      return {
        allowed: false,
        remainingSeconds: Math.ceil((expiresAt - Date.now()) / 1000),
      };
    }
    return { allowed: true, remainingSeconds: 0 };
  }

  async setResendCooldown(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const key = `${this.keyPrefix}:cooldown:${normalizedEmail}`;
    this.cooldowns.set(
      key,
      Date.now() + this.passwordResetResendCooldownSeconds * 1000,
    );
  }

  // ============================================
  // HEALTH CHECK
  // ============================================

  async healthCheck(): Promise<{
    healthy: boolean;
    latencyMs?: number;
    error?: string;
  }> {
    return { healthy: true, latencyMs: 0 };
  }
}
