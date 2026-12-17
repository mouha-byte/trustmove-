import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../database/redis.service.js';
import type {
  OtpVerification,
  OtpPurpose,
  OtpChannel,
} from './interfaces/otp.interface.js';

const OTP_KEY_PREFIX = 'trustmove:otp';
const CONSUMED_KEY_PREFIX = 'trustmove:otp:consumed';
const RATE_LIMIT_KEY_PREFIX = 'trustmove:otp:ratelimit';

@Injectable()
export class OtpRedisRepository {
  private readonly logger = new Logger(OtpRedisRepository.name);

  // Development-only in-memory fallback, used when Redis is disabled
  // (REDIS_ENABLED=false and NODE_ENV !== 'production'). Never used in production.
  private readonly memoryOtps = new Map<string, OtpVerification>();
  // Single-use markers for the dev memory store (Redis uses SET NX keys).
  private readonly memoryConsumed = new Set<string>();
  private readonly memoryRateLimits = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private redis: RedisService) {}

  private useMemoryStore(): boolean {
    return !this.redis.isAvailable() && process.env.NODE_ENV !== 'production';
  }

  private memoryGet(key: string): OtpVerification | null {
    const otp = this.memoryOtps.get(key);
    if (!otp) return null;
    if (new Date(otp.expiresAt).getTime() <= Date.now()) {
      this.memoryOtps.delete(key);
      return null;
    }
    return otp;
  }

  private memorySet(key: string, otp: OtpVerification): void {
    this.memoryOtps.set(key, otp);
  }

  private memoryDelete(key: string): void {
    this.memoryOtps.delete(key);
  }

  private getOtpKey(recipient: string, purpose: OtpPurpose): string {
    const normalized = recipient.trim().toLowerCase();
    return `${OTP_KEY_PREFIX}:${purpose}:${normalized}`;
  }

  private getRateLimitKey(recipient: string): string {
    const normalized = recipient.trim().toLowerCase();
    return `${RATE_LIMIT_KEY_PREFIX}:${normalized}`;
  }

  async findActiveOtp(
    recipient: string,
    purpose: OtpPurpose,
  ): Promise<OtpVerification | null> {
    const key = this.getOtpKey(recipient, purpose);

    if (this.useMemoryStore()) {
      const data = this.memoryGet(key);
      if (!data || data.consumedAt) return null;
      return data;
    }

    if (!this.redis.isAvailable()) {
      this.logger.warn('Redis not available - cannot find OTP');
      return null;
    }

    const data = await this.redis.getJson<OtpVerification>(key);

    if (!data) return null;

    // Check if expired
    if (new Date(data.expiresAt).getTime() <= Date.now()) {
      await this.redis.del(key);
      return null;
    }

    // Check if consumed
    if (data.consumedAt) {
      return null;
    }

    return data;
  }

  async findById(id: string): Promise<OtpVerification | null> {
    if (this.useMemoryStore()) {
      for (const otp of this.memoryOtps.values()) {
        if (otp.id === id && new Date(otp.expiresAt).getTime() > Date.now()) {
          return otp;
        }
      }
      return null;
    }

    if (!this.redis.isAvailable()) return null;

    // We need to scan for the OTP by ID - not efficient but IDs are not used as keys
    // In practice, we should store a reverse lookup or use the key pattern
    const pattern = `${OTP_KEY_PREFIX}:*`;
    const keys = await this.redis.keys(pattern);

    for (const key of keys) {
      const data = await this.redis.getJson<OtpVerification>(key);
      if (data && data.id === id) {
        return data;
      }
    }
    return null;
  }

  async create(params: {
    recipient: string;
    purpose: OtpPurpose;
    channel: OtpChannel;
    codeHash: string;
    expiresAt: string;
    maxAttempts: number;
    userId?: string;
  }): Promise<OtpVerification> {
    const key = this.getOtpKey(params.recipient, params.purpose);
    const otp: OtpVerification = {
      id: crypto.randomUUID(),
      recipient: params.recipient.trim().toLowerCase(),
      purpose: params.purpose,
      channel: params.channel,
      codeHash: params.codeHash,
      expiresAt: params.expiresAt,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      consumedAt: null,
      createdAt: new Date().toISOString(),
      userId: params.userId,
    };

    const ttlSeconds = Math.ceil(
      (new Date(params.expiresAt).getTime() - Date.now()) / 1000,
    );
    if (ttlSeconds > 0) {
      if (this.useMemoryStore()) {
        this.memorySet(key, otp);
      } else {
        if (!this.redis.isAvailable()) {
          throw new Error('Redis is not available');
        }
        await this.redis.setJson(key, otp, ttlSeconds);
      }
    }

    return otp;
  }

  async incrementAttempts(id: string): Promise<void> {
    const otp = await this.findById(id);
    if (!otp) return;

    otp.attempts += 1;
    const key = this.getOtpKey(otp.recipient, otp.purpose);

    if (this.useMemoryStore()) {
      this.memorySet(key, otp);
      return;
    }

    if (!this.redis.isAvailable()) return;

    const ttlSeconds = Math.ceil(
      (new Date(otp.expiresAt).getTime() - Date.now()) / 1000,
    );
    if (ttlSeconds > 0) {
      await this.redis.setJson(key, otp, ttlSeconds);
    }
  }

  /**
   * Atomically mark an OTP as consumed. Returns true only for the FIRST
   * caller — concurrent verifications of the same code cannot both succeed.
   *
   * Redis path: a `SET NX` marker key is the atomic gate (only one writer
   * can create it); the JSON record is then updated best-effort for
   * observability. If the marker exists the OTP is treated as consumed even
   * when the record update has not landed yet — fail closed.
   */
  async tryConsume(id: string): Promise<boolean> {
    const otp = await this.findById(id);
    if (!otp || otp.consumedAt) return false;

    const ttlSeconds = Math.max(
      1,
      Math.ceil((new Date(otp.expiresAt).getTime() - Date.now()) / 1000),
    );

    if (this.useMemoryStore()) {
      // Synchronous check+add: atomic within the single-threaded loop.
      if (this.memoryConsumed.has(id)) return false;
      this.memoryConsumed.add(id);
      otp.consumedAt = new Date().toISOString();
      this.memorySet(this.getOtpKey(otp.recipient, otp.purpose), otp);
      return true;
    }

    if (!this.redis.isAvailable()) return false;

    const acquired = await this.redis.setNxWithExpiry(
      `${CONSUMED_KEY_PREFIX}:${id}`,
      '1',
      ttlSeconds,
    );
    if (!acquired) return false;

    otp.consumedAt = new Date().toISOString();
    try {
      await this.redis.setJson(
        this.getOtpKey(otp.recipient, otp.purpose),
        otp,
        ttlSeconds,
      );
    } catch {
      // Marker already guarantees single-use; record update is best-effort.
    }
    return true;
  }

  async markConsumed(id: string): Promise<void> {
    const otp = await this.findById(id);
    if (!otp) return;

    otp.consumedAt = new Date().toISOString();
    const key = this.getOtpKey(otp.recipient, otp.purpose);

    if (this.useMemoryStore()) {
      this.memorySet(key, otp);
      return;
    }

    if (!this.redis.isAvailable()) return;

    const ttlSeconds = Math.ceil(
      (new Date(otp.expiresAt).getTime() - Date.now()) / 1000,
    );
    if (ttlSeconds > 0) {
      await this.redis.setJson(key, otp, ttlSeconds);
    }
  }

  async invalidatePrevious(
    recipient: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    const key = this.getOtpKey(recipient, purpose);

    if (this.useMemoryStore()) {
      this.memoryDelete(key);
      return;
    }

    if (!this.redis.isAvailable()) return;

    await this.redis.del(key);
  }

  async countRecentRequests(
    recipient: string,
    windowMinutes: number,
  ): Promise<number> {
    const key = this.getRateLimitKey(recipient);

    if (this.useMemoryStore()) {
      const now = Date.now();
      const windowMs = windowMinutes * 60 * 1000;
      const entry = this.memoryRateLimits.get(key);
      if (!entry || entry.resetAt <= now) {
        this.memoryRateLimits.set(key, { count: 1, resetAt: now + windowMs });
        return 1;
      }
      entry.count += 1;
      return entry.count;
    }

    if (!this.redis.isAvailable()) return 0;

    const count = await this.redis.incr(key);

    if (count === 1) {
      await this.redis.expire(key, windowMinutes * 60);
    }

    return count;
  }

  async deleteExpired(): Promise<number> {
    if (this.useMemoryStore()) {
      let deleted = 0;
      const now = Date.now();
      for (const [key, otp] of this.memoryOtps) {
        if (new Date(otp.expiresAt).getTime() <= now) {
          this.memoryOtps.delete(key);
          deleted++;
        }
      }
      return deleted;
    }

    if (!this.redis.isAvailable()) return 0;

    const pattern = `${OTP_KEY_PREFIX}:*`;
    const keys = await this.redis.keys(pattern);
    let deleted = 0;

    for (const key of keys) {
      const data = await this.redis.getJson<OtpVerification>(key);
      if (data && new Date(data.expiresAt).getTime() <= Date.now()) {
        await this.redis.del(key);
        deleted++;
      }
    }

    return deleted;
  }
}
