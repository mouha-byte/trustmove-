import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service.js';

/**
 * Application-level distributed cache on top of RedisService (Upstash REST
 * in production, node-redis TCP locally). Supabase remains the source of
 * truth: every read falls through to the database on a miss or any Redis
 * failure, and mutations invalidate explicitly.
 *
 * Key namespace: `tm:cache:*` — disjoint from the OTP / password-reset /
 * rate-limit prefixes (`trustmove:*`) so cache entries can never collide
 * with credentials.
 */
export const APP_CACHE_TTL = {
  providerTypes: 3600,
  documentTypes: 600,
  settings: 300,
  rolePermissions: 300,
  userProfile: 30,
  dashboard: 45,
  adminDashboard: 15,
  adminUsersList: 60,
} as const;

@Injectable()
export class AppCacheService {
  private readonly logger = new Logger(AppCacheService.name);
  private readonly prefix = 'tm:cache';

  constructor(private readonly redis: RedisService) {}

  isAvailable(): boolean {
    return this.redis.isAvailable();
  }

  // ---------- key builders ----------

  userProfileKey(userId: string): string {
    return `${this.prefix}:user:profile:${userId}`;
  }

  providerProfileKey(providerProfileId: string): string {
    return `${this.prefix}:provider:profile:${providerProfileId}`;
  }

  settingsKey(key?: string): string {
    return key
      ? `${this.prefix}:settings:${key}`
      : `${this.prefix}:settings`;
  }

  rolePermissionsKey(role: string): string {
    return `${this.prefix}:permissions:role:${role}`;
  }

  providerTypesKey(): string {
    return `${this.prefix}:provider:types`;
  }

  documentTypesKey(): string {
    return `${this.prefix}:provider:document-types`;
  }

  documentRequirementsKey(providerType: string): string {
    return `${this.prefix}:provider:document-requirements:${providerType}`;
  }

  dashboardKey(userId: string): string {
    return `${this.prefix}:dashboard:client:${userId}`;
  }

  adminDashboardKey(userId: string, scope: 'super' | 'ops'): string {
    return `${this.prefix}:dashboard:admin:${userId}:${scope}`;
  }

  /**
   * Admin user directory (GET /users) — identical payload for every admin
   * role, so a single shared key is safe: both SUPER_ADMIN and
   * RESPONSABLE_OPERATIONS are authorized to read the full list. Writes to
   * any contributing table invalidate it via SupabaseService.
   */
  adminUsersListKey(): string {
    return `${this.prefix}:admin:users:list`;
  }

  referenceKey(name: string): string {
    return `${this.prefix}:ref:${name}`;
  }

  // ---------- reads ----------

  getOrSet<T>(
    key: string,
    ttlSeconds: number,
    factory: () => Promise<T>,
  ): Promise<T> {
    return this.redis.getOrSet(key, ttlSeconds, factory);
  }

  // ---------- invalidation (best-effort: never fails the mutation) ----------

  private async safeDel(keys: string[]): Promise<void> {
    try {
      await this.redis.delMultiple(keys);
    } catch (error) {
      this.logger.warn(
        `Cache invalidation failed for ${keys.length} key(s): ${(error as Error).message}`,
      );
    }
  }

  private async safeDeletePattern(pattern: string): Promise<void> {
    try {
      await this.redis.invalidateCache(pattern);
    } catch (error) {
      this.logger.warn(
        `Cache pattern invalidation failed for ${pattern}: ${(error as Error).message}`,
      );
    }
  }

  /** User profile payload (includes embedded provider profile + docs). */
  async invalidateUserProfile(userId: string): Promise<void> {
    await this.safeDel([
      this.userProfileKey(userId),
      this.dashboardKey(userId),
      this.adminDashboardKey(userId, 'super'),
      this.adminDashboardKey(userId, 'ops'),
    ]);
  }

  async invalidateAdminDashboards(): Promise<void> {
    await this.safeDeletePattern(`${this.prefix}:dashboard:admin:*`);
  }

  async invalidateAdminUsersList(): Promise<void> {
    await this.safeDel([this.adminUsersListKey()]);
  }

  /**
   * Provider verification decisions must drop BOTH the provider-scoped and
   * the user-scoped profile entries so a stale PENDING can never mask a
   * fresh APPROVED/REJECTED decision.
   */
  async invalidateProviderVerification(
    userId: string,
    providerProfileId?: string | null,
  ): Promise<void> {
    const keys = [this.userProfileKey(userId), this.dashboardKey(userId)];
    if (providerProfileId) keys.push(this.providerProfileKey(providerProfileId));
    await this.safeDel(keys);
    await this.safeDeletePattern(
      `${this.prefix}:provider:document-requirements:*`,
    );
  }

  /** Document upload/verify/delete changes the embedded provider documents. */
  async invalidateProviderDocuments(
    userId: string,
    providerProfileId?: string | null,
  ): Promise<void> {
    const keys = [this.userProfileKey(userId)];
    if (providerProfileId) keys.push(this.providerProfileKey(providerProfileId));
    await this.safeDel(keys);
    await this.safeDeletePattern(
      `${this.prefix}:provider:document-requirements:*`,
    );
  }

  async invalidateRolePermissions(role: string): Promise<void> {
    await this.safeDel([this.rolePermissionsKey(role)]);
  }

  async invalidateSettings(): Promise<void> {
    await this.safeDeletePattern(`${this.prefix}:settings*`);
  }

  async invalidateProviderCatalog(): Promise<void> {
    await this.safeDel([this.providerTypesKey(), this.documentTypesKey()]);
  }

  /** SCAN-based invalidation for a list of key patterns (bounded namespaces). */
  async invalidatePatterns(patterns: string[]): Promise<void> {
    for (const pattern of patterns) {
      await this.safeDeletePattern(pattern);
    }
  }
}
