import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createClient,
  SupabaseClient,
  PostgrestError,
} from '@supabase/supabase-js';
import {
  recordDb,
  clearMemo,
  memoGet,
  memoSet,
} from '../common/telemetry/request-metrics.js';
import type { UserRole } from '../common/auth/roles.js';
import {
  AppCacheService,
  APP_CACHE_TTL,
} from './app-cache.service.js';

// ============================================
// TYPES - mirror the public schema (supabase/migrations)
// ============================================

export type RoleCode = UserRole;
export type AccountStatus =
  'ACTIVE' | 'PENDING_VERIFICATION' | 'SUSPENDED' | 'DISABLED';
export type VerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type TransitStep =
  | 'CREATED'
  | 'DOCUMENTS_SUBMITTED'
  | 'DOCUMENTS_VERIFIED'
  | 'VISIT_SCHEDULED'
  | 'VISIT_COMPLETED'
  | 'ADMISSIBLE_CONFORME'
  | 'DUTIES_CALCULATED'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_COMPLETED'
  | 'RELEASED'
  | 'CLOSED';
export type OfferStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
export type PaymentType = 'ONLINE' | 'LOCAL';
export type RequestType = 'TRANSIT';
export type ExecutionDossierStatus =
  'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'CLOSED';
export type ExecutionStageStatus =
  'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'BLOCKED';

// ============================================
// QUERY RESULT TYPES
// ============================================

export interface PaginatedResult<T> {
  data: T[];
  count: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface QueryOptions {
  select?: string;
  filter?: Record<string, any>;
  orderBy?: { column: string; ascending?: boolean }[];
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
  /**
   * Request an exact COUNT(*) alongside the rows. Exact counts are expensive
   * on large tables, so they are opt-in: pass `withCount: true` only when the
   * caller actually consumes `result.count` / `result.totalPages`.
   */
  withCount?: boolean;
  /**
   * Case-insensitive substring search across the given columns. Each column
   * is matched with `ilike '%term%'`; multiple columns are OR-ed together.
   * The term is sanitized (PostgREST `or()` metacharacters stripped) so it
   * cannot inject additional filters. Use PostgREST json operators in column
   * names when needed, e.g. `name_i18n->>fr`.
   */
  search?: { term: string; columns: string[] };
}

// ============================================
// SUPABASE SERVICE
// ============================================
import { sendPush } from '../common/push.js';

@Injectable()
export class SupabaseService implements OnModuleInit {
  private readonly logger = new Logger(SupabaseService.name);
  private supabase: SupabaseClient;
  private supabaseAdmin: SupabaseClient;
  private initialized = false;
  private readonly storageBucket: string;
  // Short-TTL cache for global commission settings (rarely changes).
  private readonly commissionCache = new Map<
    string,
    { data: any | null; expiresAt: number }
  >();
  /**
   * Process-level short-TTL cache for read-only reference data (locations,
   * service types). These tables have no write path in the application —
   * they change only via migrations/manual SQL — so a 60s TTL is a safe
   * invalidation strategy and saves a PostgREST round trip per request.
   */
  private readonly refCache = new Map<
    string,
    { data: unknown; expiresAt: number }
  >();
  private static readonly REF_CACHE_TTL_MS = 60_000;
  private static readonly REF_CACHE_MAX = 500;

  constructor(
    private config: ConfigService,
    // Optional: unit tests construct SupabaseService without the Redis
    // module. When absent (or Redis down), reads go straight to Supabase.
    @Optional() private appCache?: AppCacheService,
  ) {
    this.storageBucket = this.config.get<string>(
      'supabase.storageBucket',
      'provider-documents',
    );
  }

  get client(): SupabaseClient {
    this.ensureInitialized();
    return this.supabase;
  }

  get admin(): SupabaseClient {
    this.ensureInitialized();
    return this.supabaseAdmin;
  }

  getStorageBucket(): string {
    return this.storageBucket;
  }

  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error(
        'SupabaseService not initialized. Call onModuleInit first or check environment variables.',
      );
    }
  }

  onModuleInit(): void {
    const url = this.config.get<string>('supabase.url');
    const anonKey = this.config.get<string>('supabase.anonKey');
    const serviceRoleKey = this.config.get<string>('supabase.serviceRoleKey');
    const isProduction =
      this.config.get<string>('app.nodeEnv') === 'production';

    const isPlaceholder =
      !url ||
      !anonKey ||
      url.includes('sb_publishable') ||
      url.includes('XXX') ||
      !url.startsWith('http');

    if (isPlaceholder) {
      const msg =
        'SUPABASE_URL / SUPABASE_ANON_KEY is not configured (placeholder detected). Supabase client is disabled. Set a real Supabase project URL (https://...) and anon key to enable Supabase operations.';
      if (isProduction) {
        this.logger.error(msg);
        throw new Error(msg);
      } else {
        this.logger.warn(msg);
        return;
      }
    }

    this.supabase = createClient(url, anonKey);

    if (serviceRoleKey) {
      this.supabaseAdmin = createClient(url, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
    } else {
      const msg =
        'SUPABASE_SERVICE_ROLE_KEY is missing. Admin client falls back to the anon client. Storage operations requiring service role will fail.';
      if (isProduction) {
        this.logger.error(msg);
        throw new Error(msg);
      } else {
        this.logger.warn(msg);
        this.supabaseAdmin = this.supabase;
      }
    }

    this.initialized = true;
    this.logger.log('Supabase client initialized');
    this.logger.log(`Storage bucket configured: ${this.storageBucket}`);

    // Validate bucket exists in production (non-blocking, logs warning)
    if (isProduction && this.supabaseAdmin) {
      this.validateStorageBucket().catch((err) => {
        this.logger.warn(
          `Storage bucket validation failed: ${err.message}. Bucket may not exist or credentials may be invalid.`,
        );
      });
    }
  }

  /**
   * Validates that the configured storage bucket exists and is accessible.
   * Called during startup in production; logs warning on failure but doesn't block startup.
   */
  private async validateStorageBucket(): Promise<void> {
    const { data, error } = await this.supabaseAdmin.storage
      .from(this.storageBucket)
      .list('', { limit: 1 });
    if (error) {
      // Check if it's a "bucket not found" error
      if (
        error.message.includes('not found') ||
        error.message.includes('Bucket not found') ||
        error.message.includes('404')
      ) {
        throw new Error(
          `Storage bucket "${this.storageBucket}" does not exist. Please create it in Supabase Dashboard or run the bucket creation SQL.`,
        );
      }
      throw new Error(
        `Storage bucket validation failed: ${error.message}`,
      );
    }
    this.logger.log(`Storage bucket "${this.storageBucket}" validated successfully.`);
  }

  private refCacheGet<T>(key: string): T | undefined {
    const hit = this.refCache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.refCache.delete(key);
      return undefined;
    }
    return hit.data as T;
  }

  private refCacheSet(key: string, data: unknown): void {
    if (this.refCache.size >= SupabaseService.REF_CACHE_MAX) {
      // Simple bound: drop expired entries, then oldest-first if still full.
      const now = Date.now();
      for (const [k, v] of this.refCache) {
        if (v.expiresAt <= now) this.refCache.delete(k);
      }
      if (this.refCache.size >= SupabaseService.REF_CACHE_MAX) {
        this.refCache.clear();
      }
    }
    this.refCache.set(key, {
      data,
      expiresAt: Date.now() + SupabaseService.REF_CACHE_TTL_MS,
    });
  }

  /**
   * Two-level read for slowly-changing reference data: callers check the
   * L1 in-memory refCache first; on a miss this resolves L2 (Upstash via
   * AppCacheService.getOrSet, with stampede protection) or the DB loader,
   * then repopulates L1 either way. Redis errors degrade to a plain DB
   * read — Supabase stays the source of truth.
   */
  private async refData<T>(
    redisKey: string | undefined,
    ttlSeconds: number,
    l1Key: string,
    loader: () => Promise<T>,
  ): Promise<T> {
    const store = async (value: T): Promise<T> => {
      this.refCacheSet(l1Key, value);
      return value;
    };
    if (redisKey && this.appCache?.isAvailable()) {
      const value = await this.appCache.getOrSet(redisKey, ttlSeconds, () =>
        loader().then(store),
      );
      this.refCacheSet(l1Key, value);
      return value;
    }
    return store(await loader());
  }

  /**
   * Cache-key prefixes per table for the process-level reference cache.
   * Generic writes (insert/update/upsert/delete) invalidate matching keys so
   * admin edits to catalog/reference data are visible immediately instead of
   * waiting out the 60s TTL. Keys are namespaced per finder; a prefix list
   * covers parameterized keys (`allLocations:{...}`, `exchangeRate:USD`, ...).
   */
  private static readonly REF_CACHE_TABLE_PREFIXES: Record<string, string[]> = {
    statuses: ['allStatuses'],
    client_types: ['allClientTypes'],
    provider_types: ['allProviderTypes'],
    verification_statuses: ['allVerificationStatuses'],
    kinds: ['allKinds'],
    update_modes: ['allUpdateModes'],
    regions: ['allRegions'],
    locations: ['allLocations:', 'locationsByIds:'],
    service_types: ['allServiceTypes:', 'serviceTypeByCode:'],
    document_types: ['allDocumentTypes'],
    provider_document_requirements: ['providerDocRequirements:'],
    inclusion_items: ['allInclusionItems'],
    stage_templates: ['allStageTemplates:'],
    app_settings: ['publicAppSettings', 'appSetting:'],
    notification_templates: ['notificationTemplates:'],
    exchange_rates: ['exchangeRate:', 'latestExchangeRates'],
    execution_stage_templates: ['execStageTemplates:'],
  };

  /**
   * Upstash (L2) key patterns matching the same tables. Keys are produced by
   * AppCacheService (`tm:cache:` prefix); patterns are SCAN-based and bounded
   * to the reference namespace — never a full-keyspace scan.
   */
  private static readonly REF_CACHE_REDIS_PATTERNS: Record<string, string[]> = {
    statuses: ['tm:cache:ref:statuses'],
    client_types: ['tm:cache:ref:client-types'],
    provider_types: ['tm:cache:provider:types'],
    verification_statuses: ['tm:cache:ref:verification-statuses'],
    kinds: ['tm:cache:ref:kinds'],
    update_modes: ['tm:cache:ref:update-modes'],
    regions: ['tm:cache:ref:regions'],
    locations: ['tm:cache:ref:locations*'],
    service_types: ['tm:cache:ref:allServiceTypes*', 'tm:cache:ref:serviceTypeByCode*'],
    document_types: ['tm:cache:provider:document-types'],
    provider_document_requirements: ['tm:cache:ref:providerDocRequirements*'],
    inclusion_items: ['tm:cache:ref:inclusion-items'],
    stage_templates: ['tm:cache:ref:allStageTemplates*'],
    app_settings: ['tm:cache:settings*'],
    notification_templates: ['tm:cache:ref:notificationTemplates*'],
    exchange_rates: ['tm:cache:ref:exchangeRate*', 'tm:cache:ref:latestExchangeRates'],
    execution_stage_templates: ['tm:cache:ref:execStageTemplates*'],
    role_permissions: ['tm:cache:permissions:role:*'],
  };

  /**
   * Tables feeding the cached admin user directory (GET /users →
   * UsersService.findAll). Any successful write to one of them drops the
   * shared list entry so admins never see a stale directory. Auth user
   * writes funnel through the generic update/insert helpers, so this hook
   * covers registrations, status changes and profile edits; the few raw
   * writes bypassing it call refCacheInvalidateTable explicitly.
   */
  private static readonly ADMIN_USERS_LIST_TABLES = new Set([
    'users',
    'client_profiles',
    'provider_profiles',
    'provider_services',
    'provider_documents',
    'professional_locations',
    'locations',
    'document_types',
  ]);

  private refCacheInvalidateTable(table: string): void {
    const prefixes = SupabaseService.REF_CACHE_TABLE_PREFIXES[table];
    if (prefixes?.length) {
      for (const key of [...this.refCache.keys()]) {
        if (prefixes.some((p) => key.startsWith(p))) {
          this.refCache.delete(key);
        }
      }
    }
    const redisPatterns =
      SupabaseService.REF_CACHE_REDIS_PATTERNS[table];
    if (redisPatterns?.length && this.appCache) {
      // Fire-and-forget: a failed invalidation must never fail the write;
      // worst case the L2 entry expires on its TTL.
      void this.appCache.invalidatePatterns(redisPatterns);
    }
    if (
      SupabaseService.ADMIN_USERS_LIST_TABLES.has(table) &&
      this.appCache
    ) {
      void this.appCache.invalidateAdminUsersList();
    }
  }

  // ============================================
  // GENERIC CRUD HELPERS
  // ============================================

  private handleError<T>(
    error: { message?: string } | null,
    operation: string,
  ): T | null {
    if (error) {
      this.logger.error(`${operation} failed: ${error.message}`, error);
      throw new Error(`Database error: ${error.message}`);
    }
    return null;
  }

  /**
   * Awaits a Supabase query builder while recording its duration and increment
   * the per-request DB query counter. Outside a request context (tests, cron
   * jobs) it simply awaits the operation. `op` is a thenable (PostgrestBuilder)
   * or a promise.
   */
  private async timed<T>(op: PromiseLike<T> | Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await op;
    } finally {
      recordDb(performance.now() - start);
    }
  }

  async findOne<T>(
    table: string,
    filter: Record<string, any>,
    select = '*',
  ): Promise<T | null> {
    // Request-scoped memo: guards and handlers frequently re-read the same
    // row (auth user, profiles) within a single request. Reuse the first
    // result instead of issuing duplicate round trips. The memo is cleared on
    // any write, so it never serves stale data after a mutation.
    const memoKey = `findOne:${table}:${JSON.stringify(filter)}:${select}`;
    const cached = memoGet<T | null>(memoKey);
    if (cached !== undefined) {
      return cached;
    }
    const { data, error } = await this.timed(
      this.admin.from(table).select(select).match(filter).maybeSingle(),
    );
    this.handleError(error, `findOne ${table}`);
    const result = (data as T | null) ?? null;
    memoSet(memoKey, result);
    return result;
  }

  async findMany<T>(
    table: string,
    options: QueryOptions = {},
  ): Promise<PaginatedResult<T>> {
    const {
      select = '*',
      filter = {},
      orderBy = [],
      page = 1,
      pageSize = 20,
      limit,
      offset,
      withCount = false,
      search,
    } = options;

    let query = this.admin
      .from(table)
      .select(select, withCount ? { count: 'exact' } : {});

    for (const [column, value] of Object.entries(filter)) {
      if (value === undefined) continue;
      if (value === null) {
        query = query.is(column, null);
      } else if (Array.isArray(value)) {
        query = query.in(column, value);
      } else if (
        typeof value === 'object' &&
        value !== null &&
        'in' in (value as any)
      ) {
        query = query.in(column, (value as any).in);
      } else if (typeof value === 'object' && value !== null) {
        const ops = value as Record<string, any>;
        if (ops.gte !== undefined) query = query.gte(column, ops.gte);
        if (ops.lte !== undefined) query = query.lte(column, ops.lte);
        if (ops.gt !== undefined) query = query.gt(column, ops.gt);
        if (ops.lt !== undefined) query = query.lt(column, ops.lt);
        if (ops.neq !== undefined) query = query.neq(column, ops.neq);
      } else {
        query = query.eq(column, value);
      }
    }

    if (search?.term && search.columns.length > 0) {
      const safeTerm = search.term.replace(/[%_(),.\\"']/g, ' ').trim();
      if (safeTerm) {
        const pattern = `%${safeTerm}%`;
        const orFilter = search.columns
          .map((col) => `${col}.ilike.${pattern}`)
          .join(',');
        query = query.or(orFilter);
      }
    }

    if (orderBy.length > 0) {
      orderBy.forEach(({ column, ascending = false }) => {
        query = query.order(column, { ascending });
      });
    }

    if (limit) {
      query = query.limit(limit);
    } else if (offset !== undefined) {
      query = query.range(offset, offset + (pageSize || 20) - 1);
    } else {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      query = query.range(from, to);
    }

    const { data, error, count } = await this.timed(query);
    this.handleError(error, `findMany ${table}`);

    const totalPages = Math.ceil((count || 0) / pageSize);

    return {
      data: data as T[],
      count: count || 0,
      page,
      pageSize,
      totalPages,
    };
  }

  /**
   * Chunk size for `IN (...)` id lists. PostgREST filters travel in the URL
   * query string; a few hundred UUIDs can exceed proxy/server URL limits.
   * 200 ids ≈ 7.5KB of filter text — safely below common ~8–16KB limits.
   */
  private static readonly IN_CHUNK_SIZE = 200;

  private chunkIds(ids: string[]): string[][] {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += SupabaseService.IN_CHUNK_SIZE) {
      chunks.push(ids.slice(i, i + SupabaseService.IN_CHUNK_SIZE));
    }
    return chunks;
  }

  /**
   * Lightweight batch lookup by primary key. Unlike findMany() this does not
   * issue a `count: 'exact'` query, so it is safe to use for joining
   * sub-resources in memory (e.g. resolving provider profiles/users for a page
   * of offers) without paying for an extra count round trip. Id lists are
   * chunked so large batches cannot overflow URL length limits.
   */
  async findManyByIds<T = any>(
    table: string,
    ids: string[],
    select = '*',
  ): Promise<T[]> {
    if (!ids.length) return [];
    const results = await Promise.all(
      this.chunkIds([...new Set(ids)]).map((chunk) =>
        this.timed(this.admin.from(table).select(select).in('id', chunk)),
      ),
    );
    const out: T[] = [];
    for (const { data, error } of results) {
      this.handleError(error, `findManyByIds ${table}`);
      out.push(...((data as T[]) ?? []));
    }
    return out;
  }

  async insert<T = any>(
    table: string,
    data: any,
    returning = '*',
  ): Promise<any> {
    const isArray = Array.isArray(data);
    const { data: result, error } = await this.timed(
      this.admin.from(table).insert(data).select(returning),
    );
    this.handleError(error, `insert ${table}`);
    if (table === 'notifications') void sendPush(isArray ? data : [data]);
    clearMemo();
    this.refCacheInvalidateTable(table);
    return isArray ? result : result?.[0];
  }

  async update<T = any>(
    table: string,
    filter: Record<string, any>,
    data: any,
    returning = '*',
  ): Promise<any> {
    const { data: result, error } = await this.timed(
      this.admin.from(table).update(data).match(filter).select(returning),
    );
    this.handleError(error, `update ${table}`);
    clearMemo();
    this.refCacheInvalidateTable(table);
    return result;
  }

  async upsert<T = any>(
    table: string,
    data: any,
    onConflict: string,
    returning = '*',
  ): Promise<any> {
    const isArray = Array.isArray(data);
    const { data: result, error } = await this.timed(
      this.admin.from(table).upsert(data, { onConflict }).select(returning),
    );
    this.handleError(error, `upsert ${table}`);
    clearMemo();
    this.refCacheInvalidateTable(table);
    return isArray ? result : result?.[0];
  }

  async delete(table: string, filter: Record<string, any>): Promise<number> {
    const { error, count } = await this.timed(
      this.admin.from(table).delete({ count: 'exact' }).match(filter),
    );
    this.handleError(error, `delete ${table}`);
    clearMemo();
    this.refCacheInvalidateTable(table);
    return count || 0;
  }

  async rpc<T>(
    functionName: string,
    params: Record<string, any> = {},
  ): Promise<T> {
    const { data, error } = await this.timed(this.admin.rpc(functionName, params));
    this.handleError(error, `rpc ${functionName}`);
    return data as T;
  }

  // ============================================
  // USER OPERATIONS
  // ============================================

  // ============================================
  // SESSION OPERATIONS
  // ============================================

  // ============================================
  // PASSWORD RESET OPERATIONS
  // ============================================

  async insertPasswordResetToken(data: Record<string, any>): Promise<any> {
    return this.insert('password_reset_tokens', data);
  }

  async findPasswordResetTokenByHash(tokenHash: string): Promise<any | null> {
    return this.findOne('password_reset_tokens', { token_hash: tokenHash });
  }

  async findActivePasswordResetTokenByUserId(
    userId: string,
  ): Promise<any | null> {
    const now = new Date().toISOString();
    const { data, error } = await this.timed(
      this.admin
        .from('password_reset_tokens')
        .select('*')
        .eq('user_id', userId)
        .is('consumed_at', null)
        .gt('expires_at', now)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    this.handleError(error, 'findActivePasswordResetTokenByUserId');
    return data as any | null;
  }

  async consumePasswordResetToken(id: string): Promise<void> {
    await this.update(
      'password_reset_tokens',
      { id },
      { consumed_at: new Date().toISOString() },
    );
  }

  async invalidatePasswordResetTokens(userId: string): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await this.timed(
      this.admin
        .from('password_reset_tokens')
        .update({ consumed_at: now })
        .eq('user_id', userId)
        .is('consumed_at', null)
        .gt('expires_at', now),
    );
    this.handleError(error, 'invalidatePasswordResetTokens');
  }

  // ============================================
  // PROFESSIONAL PROFILE OPERATIONS
  // ============================================

  // ============================================
  // TRANSIT OPERATIONS
  // ============================================

  // ============================================
  // OFFER OPERATIONS
  // ============================================

  // ============================================
  // PAYMENT OPERATIONS
  // ============================================

  // ============================================
  // DOCUMENT OPERATIONS
  // ============================================

  // ============================================
  // NOTIFICATION OPERATIONS
  // ============================================

  // ============================================
  // OFFER FEE OPERATIONS
  // ============================================

  // ============================================
  // OFFER INCLUSION OPERATIONS
  // ============================================

  // ============================================
  // OFFER WITH DETAILS
  // ============================================

  // ============================================
  // CUSTOMS TARIFF OPERATIONS (legacy)
  // ============================================

  // ============================================
  // ADMIN SETTINGS OPERATIONS
  // ============================================

  async getAdminSetting(key: string): Promise<any | null> {
    return this.findOne<any>('app_settings', { key });
  }

  async setAdminSetting(
    key: string,
    value: string,
    description?: string,
    updatedBy?: string,
  ): Promise<any> {
    // app_settings.value is jsonb and has no dedicated description column in
    // the live schema; the string scalar is stored as a jsonb string so
    // consumers (e.g. whatsapp_number) read it back unchanged.
    return this.upsert<any>(
      'app_settings',
      {
        key,
        value,
        is_public: false,
        updated_by: updatedBy ?? null,
        updated_at: new Date().toISOString(),
      },
      'key',
    );
  }

  // ============================================
  // AUDIT LOG OPERATIONS
  // ============================================

  async createAuditLog(data: Record<string, any>): Promise<any> {
    // Live schema: public.audit_logs (user_id, action, entity_type, entity_id,
    // old_values, new_values, ip_address, user_agent). Accepts both the legacy
    // camelCase shape (actorId/entity/afterData) and snake_case columns.
    return this.insert<any>('audit_logs', {
      user_id: data.userId ?? data.actorId ?? data.user_id ?? null,
      action: data.action,
      entity_type: data.entityType ?? data.entity ?? data.entity_type,
      entity_id: String(data.entityId ?? data.entity_id ?? ''),
      old_values: data.oldValues ?? data.oldData ?? data.old_values ?? null,
      new_values: data.newValues ?? data.afterData ?? data.new_values ?? null,
      ip_address: data.ipAddress ?? data.ip_address ?? null,
      user_agent: data.userAgent ?? data.user_agent ?? null,
    });
  }

  async findAuditLogs(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany<any>('audit_logs', {
      ...options,
      orderBy: options.orderBy?.length
        ? options.orderBy
        : [{ column: 'created_at', ascending: false }],
    });
  }

  // ============================================
  // EXECUTION DOSSIER OPERATIONS
  // ============================================

  // ============================================
  // REFERENCE DATA OPERATIONS
  // ============================================

  // ============================================
  // STORAGE OPERATIONS
  // ============================================

  async uploadFile(
    bucket: string,
    path: string,
    file: Buffer | Blob,
    contentType: string,
  ): Promise<{ path: string; fullPath: string } | null> {
    try {
      const { data, error } = await this.admin.storage
        .from(bucket)
        .upload(path, file, { contentType, upsert: false });
      if (error) {
        this.logger.error(`uploadFile failed: ${error.message}`, {
          bucket,
          path,
          contentType,
        });
        // Check for bucket not found
        if (
          error.message.includes('not found') ||
          error.message.includes('Bucket not found') ||
          error.message.includes('404')
        ) {
          throw new Error(
            `Storage bucket "${bucket}" not found. Please create bucket "${this.storageBucket}" in Supabase.`,
          );
        }
        throw new Error(`Upload failed: ${error.message}`);
      }
      return data;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`uploadFile exception: ${message}`, {
        bucket,
        path,
      });
      throw err;
    }
  }

  async deleteFile(bucket: string, path: string): Promise<void> {
    try {
      const { error } = await this.admin.storage.from(bucket).remove([path]);
      if (error) {
        this.logger.error(`deleteFile failed: ${error.message}`, {
          bucket,
          path,
        });
        throw new Error(`Delete failed: ${error.message}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`deleteFile exception: ${message}`, {
        bucket,
        path,
      });
      throw err;
    }
  }

  // ============================================
  // AUTH HELPERS
  // ============================================

  /** Ephemeral anon client — safe for concurrent per-request auth operations. */
  private ephemeralClient() {
    const url = this.config.get<string>('supabase.url');
    const anonKey = this.config.get<string>('supabase.anonKey');
    if (!url || !anonKey) {
      throw new Error('SUPABASE_URL / SUPABASE_ANON_KEY are not configured');
    }
    return createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  // ============================================
  // FAILED LOGIN ATTEMPTS
  // ============================================

  // ============================================
  // DOCUMENTS (metadata)
  // ============================================

  // ============================================
  // EXECUTION DOSSIERS / STAGES
  // ============================================

  // ============================================
  // NOTIFICATIONS
  // ============================================

  // ============================================
  // PAYMENTS (admin listing / events)
  // ============================================

  // ============================================
  // EMAIL LOG
  // ============================================

  // ============================================
  // DEVICE SUBSCRIPTIONS
  // ============================================

  // ============================================
  // STORAGE (files + signed URLs)
  // ============================================

  async createSignedUrl(
    bucket: string,
    path: string,
    expiresInSeconds = 300,
  ): Promise<string | null> {
    try {
      const { data, error } = await this.admin.storage
        .from(bucket)
        .createSignedUrl(path, expiresInSeconds);
      if (error) {
        this.logger.error(`createSignedUrl failed: ${error.message}`, {
          bucket,
          path,
        });
        // Check for bucket not found or object not found
        if (
          error.message.includes('not found') ||
          error.message.includes('Bucket not found') ||
          error.message.includes('404')
        ) {
          throw new Error(
            `Storage object not found: ${path} in bucket "${bucket}".`,
          );
        }
        throw new Error(`Signed URL generation failed: ${error.message}`);
      }
      return data?.signedUrl ?? null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`createSignedUrl exception: ${message}`, {
        bucket,
        path,
      });
      throw err;
    }
  }

  // ============================================
  // AUTH (Supabase Auth admin + user operations)
  // ============================================

  // ============================================
  // SELF-MANAGED AUTH (snake_case schema)
  // Tables: users, client_profiles, provider_profiles,
  // auth_sessions, statuses, *_types, audit_logs
  // ============================================

  async findAuthUserByEmail(email: string): Promise<any | null> {
    return this.findOne('users', { email: email.trim().toLowerCase() });
  }

  /**
   * Return ALL rows matching an email (up to 2) so callers can detect
   * ambiguous/duplicate matches instead of letting `.maybeSingle()` throw
   * when legacy data contains the same email twice. Soft-deleted rows are
   * returned too — callers decide whether they count as conflicts.
   */
  async findAuthUsersByEmail(email: string): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin
        .from('users')
        .select('*')
        .eq('email', email.trim().toLowerCase())
        .limit(2),
    );
    this.handleError(error, 'findAuthUsersByEmail');
    return data ?? [];
  }

  async findAuthUserByPhone(phone: string): Promise<any | null> {
    return this.findOne('users', { phone: phone.replace(/\s/g, '') });
  }

  /**
   * Return ALL active-candidate rows for a phone (up to 2) so callers can
   * detect ambiguous/duplicate matches instead of letting `.maybeSingle()`
   * throw. Phone has no DB unique constraint, so duplicates are possible.
   */
  async findAuthUsersByPhone(phone: string): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin
        .from('users')
        .select('*')
        .eq('phone', phone.replace(/\s/g, ''))
        .limit(2),
    );
    this.handleError(error, 'findAuthUsersByPhone');
    return data ?? [];
  }

  async findAuthUserById(id: string): Promise<any | null> {
    return this.findOne('users', { id });
  }

  async insertAuthUser(data: Record<string, any>): Promise<any> {
    return this.insert('users', data);
  }

  async updateAuthUserRecord(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('users', { id }, data);
  }

  async findClientProfileByUserId(userId: string): Promise<any | null> {
    return this.findOne('client_profiles', { user_id: userId });
  }

  async insertClientProfile(data: Record<string, any>): Promise<any> {
    return this.insert('client_profiles', data);
  }

  async updateClientProfile(
    userId: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('client_profiles', { user_id: userId }, data);
  }

  /**
   * provider_profiles stores the verification code twice: verification_status
   * (varchar mirror) and verification_status_id (FK to verification_statuses).
   * The varchar has drifted in production (e.g. 'ACTIVE' — a statuses code —
   * stored instead of 'APPROVED'), which made every `=== 'APPROVED'` check
   * fail. The FK is authoritative: resolve the canonical code from the
   * (60s-cached) catalog and normalize the varchar on read. Write paths are
   * unchanged; migration 024 repairs the stored rows.
   */
  private async normalizeProviderVerificationStatus<T>(
    profile: T | null,
  ): Promise<T | null> {
    const p = profile as any;
    if (!p || typeof p !== 'object') {
      return profile;
    }
    const stored =
      typeof p.verification_status === 'string'
        ? p.verification_status.trim().toUpperCase()
        : null;
    try {
      const statuses = (await this.findAllVerificationStatuses()) as any[];
      const domain = new Set(
        (statuses as any[])
          .map((s) => String(s?.code ?? '').trim().toUpperCase())
          .filter(Boolean),
      );
      if (p.verification_status_id == null) {
        // No FK to resolve against: consistent only when the stored varchar
        // is itself a known domain code.
        const consistent = stored != null && domain.has(stored);
        if (!consistent) {
          this.logger.warn(
            `provider_profiles ${p.id ?? '?'}: verification_status "${p.verification_status}" has no resolvable verification_status_id`,
          );
        }
        return { ...p, verification_status_consistent: consistent };
      }
      const match = (statuses as any[]).find(
        (s) => Number(s.id) === Number(p.verification_status_id),
      );
      if (!match?.code) {
        this.logger.warn(
          `provider_profiles ${p.id ?? '?'}: unknown verification_status_id=${p.verification_status_id}`,
        );
        return { ...p, verification_status_consistent: false };
      }
      const canonical = String(match.code).trim().toUpperCase();
      const consistent = stored === canonical;
      if (!consistent) {
        // Contradictory fields: the FK stays authoritative for display, but
        // callers must treat the record as inconsistent (fail closed).
        this.logger.warn(
          `provider_profiles ${p.id ?? '?'}: verification_status "${p.verification_status}" inconsistent with verification_status_id=${p.verification_status_id} ("${match.code}")`,
        );
      }
      return {
        ...p,
        verification_status: match.code,
        verification_status_consistent: consistent,
      };
    } catch {
      // Catalog lookup is best-effort: never fail a profile read because the
      // reference table is unreachable — return the row as stored.
      return profile;
    }
  }

  async findProviderProfileByUserId(userId: string): Promise<any | null> {
    return this.normalizeProviderVerificationStatus(
      await this.findOne('provider_profiles', { user_id: userId }),
    );
  }

  async findProviderProfileById(id: string): Promise<any | null> {
    return this.normalizeProviderVerificationStatus(
      await this.findOne('provider_profiles', { id }),
    );
  }

  async insertProviderProfile(data: Record<string, any>): Promise<any> {
    return this.insert('provider_profiles', data);
  }

  async updateProviderProfile(
    userId: string,
    data: Record<string, any>,
  ): Promise<any> {
    const profile = await this.findProviderProfileByUserId(userId);
    if (!profile) return null;
    return this.update('provider_profiles', { id: profile.id }, data);
  }

  async findStatusByCode(code: string): Promise<any | null> {
    return this.findOne('statuses', { code, is_active: true });
  }

  async findClientTypeByCode(code: string): Promise<any | null> {
    return this.findOne('client_types', { code, is_active: true });
  }

  async findProviderTypeByCode(code: string): Promise<any | null> {
    return this.findOne('provider_types', { code, is_active: true });
  }

  async findVerificationStatusByCode(code: string): Promise<any | null> {
    return this.findOne('verification_statuses', { code, is_active: true });
  }

  async findAuthSessionByTokenHash(tokenHash: string): Promise<any | null> {
    return this.findOne('auth_sessions', { refresh_token_hash: tokenHash });
  }

  async insertAuthSession(data: Record<string, any>): Promise<any> {
    return this.insert('auth_sessions', data);
  }

  async revokeAuthSession(id: string): Promise<void> {
    await this.update(
      'auth_sessions',
      { id },
      { revoked_at: new Date().toISOString() },
    );
  }

  async revokeAllAuthSessions(
    userId: string,
    exceptSessionId?: string,
  ): Promise<void> {
    const { data } = await this.timed(
      this.admin
        .from('auth_sessions')
        .select('id')
        .eq('user_id', userId)
        .is('revoked_at', null),
    );
    const ids = (data ?? [])
      .map((s: any) => s.id)
      .filter((id: string) => id !== exceptSessionId);
    if (ids.length === 0) return;
    const { error } = await this.timed(
      this.admin.from('auth_sessions').update({
        revoked_at: new Date().toISOString(),
      }).in('id', ids),
    );
    this.handleError(error, 'revokeAllAuthSessions');
  }

  async insertAuditLogEntry(data: {
    userId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    oldValues?: unknown;
    newValues?: unknown;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<void> {
    await this.insert('audit_logs', {
      user_id: data.userId ?? null,
      action: data.action,
      entity_type: data.entityType,
      entity_id: data.entityId,
      old_values: data.oldValues ?? null,
      new_values: data.newValues ?? null,
      ip_address: data.ipAddress ?? null,
      user_agent: data.userAgent ?? null,
    });
  }

  // ============================================
  // LIVE SCHEMA COVERAGE (snake_case public tables)
  // ============================================

  // ---------- users ----------

  // NOTE: findMany() skips null filter values, so deleted_at filtering is
  // done with an explicit .is() query here.
  async findAuthUsers(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    const {
      select = '*',
      orderBy = [],
      page = 1,
      pageSize = 20,
      withCount = false,
    } = options;
    const from = (page - 1) * pageSize;
    let query = this.admin
      .from('users')
      .select(select, withCount ? { count: 'exact' } : {})
      .is('deleted_at', null);
    for (const { column, ascending = false } of orderBy.length
      ? orderBy
      : [{ column: 'created_at', ascending: false }]) {
      query = query.order(column, { ascending });
    }
    const { data, error, count } = await this.timed(
      query.range(from, from + pageSize - 1),
    );
    this.handleError(error, 'findAuthUsers');
    return {
      data: data ?? [],
      count: count || 0,
      page,
      pageSize,
      totalPages: Math.ceil((count || 0) / pageSize),
    };
  }

  async findAuthUsersByRole(
    role: string,
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    const {
      select = '*',
      orderBy = [],
      page = 1,
      pageSize = 20,
      withCount = false,
    } = options;
    const from = (page - 1) * pageSize;
    let query = this.admin
      .from('users')
      .select(select, withCount ? { count: 'exact' } : {})
      .eq('role', role)
      .is('deleted_at', null);
    for (const { column, ascending = false } of orderBy.length
      ? orderBy
      : [{ column: 'created_at', ascending: false }]) {
      query = query.order(column, { ascending });
    }
    const { data, error, count } = await this.timed(
      query.range(from, from + pageSize - 1),
    );
    this.handleError(error, 'findAuthUsersByRole');
    return {
      data: data ?? [],
      count: count || 0,
      page,
      pageSize,
      totalPages: Math.ceil((count || 0) / pageSize),
    };
  }

  /** Update users.status together with its statuses FK so both stay consistent. */
  async setAuthUserStatus(userId: string, statusCode: string): Promise<any> {
    const status = await this.findStatusByCode(statusCode);
    if (!status) {
      throw new Error(
        `Statut "${statusCode}" introuvable dans la table statuses`,
      );
    }
    return this.updateAuthUserRecord(userId, {
      status: status.code,
      status_id: status.id,
    });
  }

  async softDeleteAuthUser(userId: string): Promise<any> {
    return this.updateAuthUserRecord(userId, {
      deleted_at: new Date().toISOString(),
    });
  }

  // ---------- auth_sessions ----------

  async findAuthSessionsByUser(userId: string): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin
        .from('auth_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    );
    this.handleError(error, 'findAuthSessionsByUser');
    return data ?? [];
  }

  async deleteAuthSession(id: string): Promise<void> {
    const { error } = await this.timed(
      this.admin.from('auth_sessions').delete().eq('id', id),
    );
    this.handleError(error, 'deleteAuthSession');
  }

  // ---------- client_profiles ----------

  async findClientProfiles(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany<any>('client_profiles', options);
  }

  // ---------- provider_profiles ----------

  async findProviderProfiles(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany<any>('provider_profiles', options);
  }

  /** Admin decision on a provider account: status + verification fields. */
  async decideProviderVerification(params: {
    providerProfileId: string;
    verificationStatusCode: string;
    reason?: string | null;
    decidedBy?: string | null;
  }): Promise<any> {
    const verification = await this.findVerificationStatusByCode(
      params.verificationStatusCode,
    );
    if (!verification) {
      throw new Error(
        `Statut de vérification "${params.verificationStatusCode}" introuvable`,
      );
    }
    return this.update(
      'provider_profiles',
      { id: params.providerProfileId },
      {
        verification_status: verification.code,
        verification_status_id: verification.id,
        verification_reason: params.reason ?? null,
        decided_at: new Date().toISOString(),
        decided_by: params.decidedBy ?? null,
      },
    );
  }

  // ---------- professional_locations ----------

  async insertProfessionalLocation(data: Record<string, any>): Promise<any> {
    return this.insert('professional_locations', data);
  }

  async insertProfessionalLocations(
    rows: Record<string, any>[],
  ): Promise<any[]> {
    if (rows.length === 0) return [];
    return this.insert('professional_locations', rows);
  }

  async findProfessionalLocationsByProvider(
    providerProfileId: string,
  ): Promise<any[]> {
    const memoKey = `proLocations:${providerProfileId}`;
    const cached = memoGet<any[]>(memoKey);
    if (cached !== undefined) return cached;
    const { data, error } = await this.timed(
      this.admin
        .from('professional_locations')
        .select('*')
        .eq('provider_profile_id', providerProfileId)
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true }),
    );
    this.handleError(error, 'findProfessionalLocationsByProvider');
    const rows = data ?? [];
    memoSet(memoKey, rows);
    return rows;
  }

  async deleteProfessionalLocation(id: string): Promise<void> {
    const { error } = await this.timed(
      this.admin.from('professional_locations').delete().eq('id', id),
    );
    this.handleError(error, 'deleteProfessionalLocation');
    this.refCacheInvalidateTable('professional_locations');
  }

  /**
   * Resolve free-text zone names to locations rows and link them to a
   * provider profile. Zones that match no location are skipped.
   */
  async syncProfessionalLocations(
    providerProfileId: string,
    zones: string[],
  ): Promise<number> {
    if (!zones?.length) return 0;
    const locations = await this.findAllLocations();
    const wanted = new Set(
      zones.map((z) => z.trim().toLowerCase()).filter(Boolean),
    );
    const matched = locations.filter((loc: any) => {
      const names = Object.values(loc.name_i18n ?? {}).map((n) =>
        String(n).toLowerCase(),
      );
      return (
        wanted.has(String(loc.code).toLowerCase()) ||
        names.some((n) => wanted.has(n))
      );
    });
    if (matched.length === 0) return 0;
    await this.insertProfessionalLocations(
      matched.map((loc: any, i: number) => ({
        provider_profile_id: providerProfileId,
        location_id: loc.id,
        is_primary: i === 0,
      })),
    );
    return matched.length;
  }

  // ---------- statuses / client_types / provider_types / verification_statuses / kinds / update_modes ----------

  async findAllStatuses(): Promise<any[]> {
    const cacheKey = 'allStatuses';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('statuses'),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('statuses')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllStatuses');
        return data ?? [];
      },
    );
  }

  async findAllClientTypes(): Promise<any[]> {
    const cacheKey = 'allClientTypes';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('client-types'),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('client_types')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllClientTypes');
        return data ?? [];
      },
    );
  }

  async findAllProviderTypes(): Promise<any[]> {
    const cacheKey = 'allProviderTypes';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.providerTypesKey(),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('provider_types')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllProviderTypes');
        return data ?? [];
      },
    );
  }

  async findAllVerificationStatuses(): Promise<any[]> {
    const cacheKey = 'allVerificationStatuses';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('verification-statuses'),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('verification_statuses')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllVerificationStatuses');
        return data ?? [];
      },
    );
  }

  async findAllKinds(): Promise<any[]> {
    const cacheKey = 'allKinds';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('kinds'),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('kinds')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllKinds');
        return data ?? [];
      },
    );
  }

  async findKindByCode(code: string): Promise<any | null> {
    return this.findOne('kinds', { code, is_active: true });
  }

  async findAllUpdateModes(): Promise<any[]> {
    const cacheKey = 'allUpdateModes';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('update-modes'),
      APP_CACHE_TTL.providerTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('update_modes')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findAllUpdateModes');
        return data ?? [];
      },
    );
  }

  async findUpdateModeByCode(code: string): Promise<any | null> {
    return this.findOne('update_modes', { code, is_active: true });
  }

  // ---------- permissions / role_permissions ----------

  async findAllPermissions(): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin.from('permissions').select('*').order('code', { ascending: true }),
    );
    this.handleError(error, 'findAllPermissions');
    return data ?? [];
  }

  /** Permission codes granted to a role (role is stored as varchar). */
  async findPermissionsByRole(role: string): Promise<string[]> {
    const memoKey = `permissionsByRole:${role}`;
    const cached = memoGet<string[]>(memoKey);
    if (cached !== undefined) {
      return cached;
    }
    const load = async (): Promise<string[]> => {
      const { data, error } = await this.timed(
        this.admin
          .from('role_permissions')
          .select('permission_code')
          .eq('role', role),
      );
      this.handleError(error, 'findPermissionsByRole');
      return (data ?? []).map((r: any) => r.permission_code);
    };
    const codes =
      this.appCache?.isAvailable() && this.appCache.rolePermissionsKey
        ? await this.appCache.getOrSet(
            this.appCache.rolePermissionsKey(role),
            APP_CACHE_TTL.rolePermissions,
            load,
          )
        : await load();
    memoSet(memoKey, codes);
    return codes;
  }

  async findAllRolePermissions(): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin.from('role_permissions').select('*'),
    );
    this.handleError(error, 'findAllRolePermissions');
    return data ?? [];
  }

  // ---------- geographic / catalog reference data ----------

  async findAllRegions(): Promise<any[]> {
    const cacheKey = 'allRegions';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('regions'),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('regions')
            .select('*')
            .eq('active', true)
            .order('code', { ascending: true }),
        );
        this.handleError(error, 'findAllRegions');
        return data ?? [];
      },
    );
  }

  async findRegionByCode(code: string): Promise<any | null> {
    return this.findOne('regions', { code, active: true });
  }

  async findAllLocations(
    options: { regionId?: number; kindId?: number } = {},
  ): Promise<any[]> {
    const cacheKey = `allLocations:${JSON.stringify(options)}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(`locations:${JSON.stringify(options)}`),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        let query = this.admin
          .from('locations')
          .select('*')
          .eq('active', true)
          .order('code', { ascending: true });
        if (options.regionId !== undefined)
          query = query.eq('region_id', options.regionId);
        if (options.kindId !== undefined)
          query = query.eq('kind_id', options.kindId);
        const { data, error } = await this.timed(query);
        this.handleError(error, 'findAllLocations');
        return data ?? [];
      },
    );
  }

  /**
   * Fetches only the requested active locations by id. Avoids a full-table
   * scan when callers only need to resolve a handful of location codes.
   */
  async findLocationsByIds(ids: number[]): Promise<any[]> {
    if (!ids.length) return [];
    const cacheKey = `locationsByIds:${[...ids].sort((a, b) => a - b).join(',')}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin.from('locations').select('*').in('id', ids).eq('active', true),
        );
        this.handleError(error, 'findLocationsByIds');
        return data ?? [];
      },
    );
  }

  async findLocationByCode(code: string): Promise<any | null> {
    return this.findOne('locations', { code, active: true });
  }

  async findLocationById(id: number): Promise<any | null> {
    return this.findOne('locations', { id });
  }

  async findAllServiceTypes(options: { kindId?: number } = {}): Promise<any[]> {
    const cacheKey = `allServiceTypes:${JSON.stringify(options)}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        let query = this.admin
          .from('service_types')
          .select('*')
          .eq('active', true)
          .order('code', { ascending: true });
        if (options.kindId !== undefined)
          query = query.eq('kind_id', options.kindId);
        const { data, error } = await this.timed(query);
        this.handleError(error, 'findAllServiceTypes');
        return data ?? [];
      },
    );
  }

  async findServiceTypeByCode(code: string): Promise<any | null> {
    const cacheKey = `serviceTypeByCode:${code}`;
    const cached = this.refCacheGet<any | null>(cacheKey);
    if (cached !== undefined) return cached;
    const row = await this.findOne('service_types', { code, active: true });
    this.refCacheSet(cacheKey, row);
    return row;
  }

  async findAllDocumentTypes(): Promise<any[]> {
    const cacheKey = 'allDocumentTypes';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.documentTypesKey(),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('document_types')
            .select('*')
            .eq('active', true)
            .order('code', { ascending: true }),
        );
        this.handleError(error, 'findAllDocumentTypes');
        return data ?? [];
      },
    );
  }

  async findDocumentTypeByCode(code: string): Promise<any | null> {
    return this.findOne('document_types', { code, active: true });
  }

  async findDocumentTypeById(id: number): Promise<any | null> {
    return this.findOne('document_types', { id });
  }

  /**
   * Per-provider-type document requirements (provider_document_requirements).
   * This is the authoritative source for which document types are mandatory
   * for a given provider type; document_types.required_for is only the
   * fallback for provider types without configured rows.
   */
  async findProviderDocumentRequirements(
    providerTypeId: number,
  ): Promise<any[]> {
    const cacheKey = `providerDocRequirements:${providerTypeId}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('provider_document_requirements')
            .select('*')
            .eq('provider_type_id', providerTypeId)
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        );
        this.handleError(error, 'findProviderDocumentRequirements');
        return data ?? [];
      },
    );
  }

  async findAllInclusionItems(): Promise<any[]> {
    const cacheKey = 'allInclusionItems';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey('inclusion-items'),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('inclusion_items')
            .select('*')
            .eq('active', true)
            .order('code', { ascending: true }),
        );
        this.handleError(error, 'findAllInclusionItems');
        return data ?? [];
      },
    );
  }

  async findAllStageTemplates(
    options: { kind?: string; kindId?: number } = {},
  ): Promise<any[]> {
    const cacheKey = `allStageTemplates:${JSON.stringify(options)}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        let query = this.admin
          .from('stage_templates')
          .select('*')
          .order('kind', { ascending: true })
          .order('seq', { ascending: true });
        if (options.kind) query = query.eq('kind', options.kind);
        if (options.kindId !== undefined)
          query = query.eq('kind_id', options.kindId);
        const { data, error } = await this.timed(query);
        this.handleError(error, 'findAllStageTemplates');
        return data ?? [];
      },
    );
  }

  // ---------- app_settings ----------

  async getAppSetting(key: string): Promise<any | null> {
    const cacheKey = `appSetting:${key}`;
    const cached = this.refCacheGet<any | null>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.settingsKey(key),
      APP_CACHE_TTL.settings,
      cacheKey,
      () => this.findOne<any>('app_settings', { key }),
    );
  }

  async setAppSetting(params: {
    key: string;
    value: unknown;
    isPublic?: boolean;
    updatedBy?: string | null;
  }): Promise<any> {
    return this.upsert<any>(
      'app_settings',
      {
        key: params.key,
        value: params.value,
        is_public: params.isPublic ?? false,
        updated_by: params.updatedBy ?? null,
        updated_at: new Date().toISOString(),
      },
      'key',
    );
  }

  async findPublicAppSettings(): Promise<any[]> {
    const cacheKey = 'publicAppSettings';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.settingsKey('public'),
      APP_CACHE_TTL.settings,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('app_settings')
            .select('key,value,is_public,updated_at')
            .eq('is_public', true),
        );
        this.handleError(error, 'findPublicAppSettings');
        return data ?? [];
      },
    );
  }

  // ---------- notification_templates ----------

  async findNotificationTemplate(
    code: string,
    locale: string,
  ): Promise<any | null> {
    return this.findOne('notification_templates', { code, locale });
  }

  async findNotificationTemplates(code?: string): Promise<any[]> {
    const cacheKey = `notificationTemplates:${code ?? ''}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    const filter = code ? { code } : {};
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('notification_templates')
            .select('*')
            .match(filter)
            .order('code', { ascending: true }),
        );
        this.handleError(error, 'findNotificationTemplates');
        return data ?? [];
      },
    );
  }

  // ---------- exchange_rates ----------

  async findExchangeRate(currency: string): Promise<any | null> {
    const cacheKey = `exchangeRate:${currency}`;
    const cached = this.refCacheGet<any | null>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('exchange_rates')
            .select('*')
            .eq('currency', currency)
            .order('as_of', { ascending: false })
            .limit(1)
            .maybeSingle(),
        );
        this.handleError(error, 'findExchangeRate');
        return data ?? null;
      },
    );
  }

  async findLatestExchangeRates(): Promise<any[]> {
    const cacheKey = 'latestExchangeRates';
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const { data, error } = await this.timed(
          this.admin
            .from('exchange_rates')
            .select('*')
            .order('as_of', { ascending: false }),
        );
        this.handleError(error, 'findLatestExchangeRates');
        // Keep only the most recent row per currency.
        const seen = new Set<string>();
        return (data ?? []).filter((r: any) => {
          if (seen.has(r.currency)) return false;
          seen.add(r.currency);
          return true;
        });
      },
    );
  }

  async upsertExchangeRate(data: {
    currency: string;
    rateToTnd: number;
    asOf?: string;
    source?: string | null;
  }): Promise<any> {
    return this.upsert(
      'exchange_rates',
      {
        currency: data.currency,
        rate_to_tnd: data.rateToTnd,
        as_of: data.asOf ?? new Date().toISOString().slice(0, 10),
        source: data.source ?? null,
      },
      'currency,as_of',
    );
  }

  // ---------- audit_logs (read) ----------

  async findAuditLogEntries(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findAuditLogs(options);
  }

  // ======================================================================
  // Business schema (snake_case): requests, offers, payments, execution,
  // documents, notifications, customs estimates, provider operations.
  // ======================================================================

  // ---------- requests ----------

  async createRequest(data: Record<string, any>): Promise<any> {
    return this.insert('requests', data);
  }

  async findRequestById(id: string): Promise<any | null> {
    return this.findOne('requests', { id });
  }

  async findRequestByReference(reference: string): Promise<any | null> {
    return this.findOne('requests', { reference_number: reference });
  }

  async findRequests(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany('requests', options);
  }

  async updateRequest(id: string, data: Record<string, any>): Promise<any> {
    return this.update('requests', { id }, data);
  }

  async insertRequestStatusHistory(data: Record<string, any>): Promise<any> {
    return this.insert('request_status_history', data);
  }

  async findRequestStatusHistory(requestId: string): Promise<any[]> {
    const r = await this.timed(
      this.supabase
        .from('request_status_history')
        .select('*')
        .eq('request_id', requestId)
        .order('created_at', { ascending: true }),
    );
    this.handleError(r.error, 'findRequestStatusHistory');
    return r.data ?? [];
  }

  async insertRequestGoods(data: Record<string, any>): Promise<any> {
    return this.insert('request_goods', data);
  }

  // ---------- offers ----------

  async createOfferRecord(data: Record<string, any>): Promise<any> {
    return this.insert('offers', data);
  }

  async findOfferRecordById(id: string): Promise<any | null> {
    return this.findOne('offers', { id });
  }

  async updateOfferRecord(id: string, data: Record<string, any>): Promise<any> {
    return this.update('offers', { id }, data);
  }

  async findOffers(options: QueryOptions = {}): Promise<PaginatedResult<any>> {
    return this.findMany('offers', options);
  }

  async expirePendingOffers(): Promise<number> {
    const now = new Date().toISOString();
    const { data, error } = await this.timed(
      this.supabase
        .from('offers')
        .update({ status: 'expired', updated_at: now })
        .eq('status', 'pending')
        .lt('expires_at', now)
        .select('id'),
    );
    this.handleError(error, 'expirePendingOffers');
    return data?.length ?? 0;
  }

  async findOfferCharges(offerId: string): Promise<any[]> {
    return this.findMany('offer_charges', {
      filter: { offer_id: offerId },
    }).then((r) => r.data);
  }

  async findOfferInclusions(offerId: string): Promise<any[]> {
    return this.findMany('offer_inclusions', {
      filter: { offer_id: offerId },
    }).then((r) => r.data);
  }

  async findOfferExclusions(offerId: string): Promise<any[]> {
    return this.findMany('offer_exclusions', {
      filter: { offer_id: offerId },
    }).then((r) => r.data);
  }

  async findOfferDocuments(offerId: string): Promise<any[]> {
    return this.findMany('offer_documents', {
      filter: { offer_id: offerId },
      orderBy: [{ column: 'created_at', ascending: false }],
      pageSize: 500,
    }).then((r) => r.data);
  }

  async findOfferWithDetailsById(id: string): Promise<any | null> {
    const offer = await this.findOfferRecordById(id);
    if (!offer) return null;
    const [charges, inclusions, exclusions, documents] = await Promise.all([
      this.findOfferCharges(id),
      this.findOfferInclusions(id),
      this.findOfferExclusions(id),
      this.findOfferDocuments(id),
    ]);
    return { ...offer, charges, inclusions, exclusions, documents };
  }

  async insertOfferCharge(data: Record<string, any>): Promise<any> {
    return this.insert('offer_charges', data);
  }

  async insertOfferInclusion(data: Record<string, any>): Promise<any> {
    return this.insert('offer_inclusions', data);
  }

  async insertOfferExclusion(data: Record<string, any>): Promise<any> {
    return this.insert('offer_exclusions', data);
  }

  async insertOfferSelectionHistory(data: Record<string, any>): Promise<any> {
    return this.insert('offer_selection_history', data);
  }

  // ---------- provider profile lookup ----------

  async findRolesRecords(): Promise<any[]> {
    return this.findMany('roles', { filter: { is_active: true } }).then(
      (r) => r.data,
    );
  }

  async findProviderProfileIdByUserId(userId: string): Promise<string | null> {
    const profile = await this.findOne<any>('provider_profiles', {
      user_id: userId,
    });
    return profile?.id ?? null;
  }

  async findProviderProfileRecordById(id: string): Promise<any | null> {
    return this.normalizeProviderVerificationStatus(
      await this.findOne('provider_profiles', { id }),
    );
  }

  // ---------- payments ----------

  async createPaymentRecord(data: Record<string, any>): Promise<any> {
    return this.insert('payments', data);
  }

  async findPaymentRecordById(id: string): Promise<any | null> {
    return this.findOne('payments', { id });
  }

  async findPaymentByReferenceNumber(reference: string): Promise<any | null> {
    return this.findOne('payments', { reference_number: reference });
  }

  async findPaymentsByClient(
    clientId: string,
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany('payments', {
      ...options,
      filter: { ...options.filter, client_id: clientId },
    });
  }

  async updatePaymentRecord(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('payments', { id }, data);
  }

  async insertPaymentTransaction(data: Record<string, any>): Promise<any> {
    return this.insert('payment_transactions', data);
  }

  async findPaymentTransactions(paymentId: string): Promise<any[]> {
    return this.findMany('payment_transactions', {
      filter: { payment_id: paymentId },
    }).then((r) => r.data);
  }

  async findPaymentWithTransactions(id: string): Promise<any | null> {
    // The transactions filter only needs the payment id (the route param),
    // not the payment row — fetch both in parallel. On the 404 path this
    // issues one extra (empty) query, which is cheaper than a guaranteed
    // second round trip on every successful read.
    const [payment, transactions] = await Promise.all([
      this.findPaymentRecordById(id),
      this.findPaymentTransactions(id),
    ]);
    if (!payment) return null;
    return { ...payment, transactions };
  }

  async findPaymentByInternalReference(
    internalReference: string,
  ): Promise<any | null> {
    return this.findOne('payments', { internal_reference: internalReference });
  }

  async findPaymentsByExecutionFile(executionFileId: string): Promise<any[]> {
    const r = await this.findMany('payments', {
      filter: { execution_file_id: executionFileId },
    });
    return r.data;
  }

  async findPaymentWebhookEvent(webhookEventId: string): Promise<any | null> {
    const { data, error } = await this.timed(
      this.admin
        .from('PaymentEvent')
        .select('id')
        .eq('metadata->>webhookEventId', webhookEventId)
        .limit(1),
    );
    this.handleError(error, 'findPaymentWebhookEvent');
    return data?.[0] ?? null;
  }

  // ---------- execution files / stages ----------

  async createExecutionFile(data: Record<string, any>): Promise<any> {
    return this.insert('execution_files', data);
  }

  async findExecutionFileById(id: string): Promise<any | null> {
    return this.findOne('execution_files', { id });
  }

  async findExecutionFileByRequestId(requestId: string): Promise<any | null> {
    const r = await this.findMany('execution_files', {
      filter: { request_id: requestId },
      orderBy: [{ column: 'created_at', ascending: false }],
      pageSize: 1,
    });
    return r.data[0] ?? null;
  }

  async findExecutionFiles(
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany('execution_files', options);
  }

  async updateExecutionFile(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('execution_files', { id }, data);
  }

  async findExecutionStageTemplates(executionType: string): Promise<any[]> {
    const cacheKey = `execStageTemplates:${executionType}`;
    const cached = this.refCacheGet<any[]>(cacheKey);
    if (cached !== undefined) return cached;
    return this.refData(
      this.appCache?.referenceKey(cacheKey),
      APP_CACHE_TTL.documentTypes,
      cacheKey,
      async () => {
        const r = await this.timed(
          this.admin
            .from('execution_stage_templates')
            .select('*')
            .eq('execution_type', executionType)
            .eq('is_active', true)
            .order('sequence_number', { ascending: true }),
        );
        this.handleError(r.error, 'findExecutionStageTemplates');
        return r.data ?? [];
      },
    );
  }

  async insertExecutionStages(rows: Record<string, any>[]): Promise<any[]> {
    const { data, error } = await this.timed(
      this.admin.from('execution_stages').insert(rows).select('*'),
    );
    this.handleError(error, 'insertExecutionStages');
    return data ?? [];
  }

  /**
   * Service-role client on purpose: with row-level security the anon client
   * gets an empty list instead of an error, which made every stage "introuvable".
   */
  async findExecutionStages(executionFileId: string): Promise<any[]> {
    const r = await this.timed(
      this.admin
        .from('execution_stages')
        .select(
          '*, execution_stage_templates(name_i18n, is_payment_stage, allows_outcome)',
        )
        .eq('execution_file_id', executionFileId)
        .order('sequence_number', { ascending: true }),
    );
    this.handleError(r.error, 'findExecutionStages');
    return r.data ?? [];
  }

  async findExecutionStageById(id: string): Promise<any | null> {
    return this.findOne('execution_stages', { id });
  }

  async updateExecutionStageRecord(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('execution_stages', { id }, data);
  }

  async insertExecutionStageHistory(data: Record<string, any>): Promise<any> {
    return this.insert('execution_stage_history', data);
  }

  async findExecutionFileStageHistory(executionFileId: string): Promise<any[]> {
    const stages = await this.findExecutionStages(executionFileId);
    const stageIds = stages.map((s: any) => s.id);
    if (!stageIds.length) return [];
    const r = await this.timed(
      this.admin
        .from('execution_stage_history')
        .select('*')
        .in('execution_stage_id', stageIds)
        .order('created_at', { ascending: true }),
    );
    this.handleError(r.error, 'findExecutionStageHistory');
    return r.data ?? [];
  }

  // ---------- request documents ----------

  async createRequestDocument(data: Record<string, any>): Promise<any> {
    return this.insert('request_documents', data);
  }

  async findRequestDocumentById(id: string): Promise<any | null> {
    return this.findOne('request_documents', { id });
  }

  async findRequestDocuments(requestId: string): Promise<any[]> {
    return this.findMany('request_documents', {
      filter: { request_id: requestId },
      orderBy: [{ column: 'created_at', ascending: false }],
      pageSize: 500,
    }).then((r) => r.data);
  }

  async deleteRequestDocument(id: string): Promise<void> {
    const { error } = await this.timed(
      this.supabase.from('request_documents').delete().eq('id', id),
    );
    this.handleError(error, 'deleteRequestDocument');
  }

  // ---------- provider documents ----------

  async createProviderDocument(data: Record<string, any>): Promise<any> {
    return this.insert('provider_documents', data);
  }

  /**
   * All provider documents for a profile, newest first. pageSize is raised
   * well above the findMany default so a professional's document history is
   * never silently truncated at 20 rows.
   */
  async findProviderDocuments(providerProfileId: string): Promise<any[]> {
    return this.findMany('provider_documents', {
      filter: { provider_profile_id: providerProfileId },
      orderBy: [
        { column: 'created_at', ascending: false },
        { column: 'id', ascending: false },
      ],
      pageSize: 500,
    }).then((r) => r.data);
  }

  /**
   * Filtered/paginated variant for the admin document review screen.
   * Returns the full PaginatedResult (data + count) so callers can expose
   * real pagination metadata.
   */
  async findProviderDocumentsPage(
    providerProfileId: string,
    options: {
      verificationStatus?: string;
      documentTypeId?: number;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<PaginatedResult<any>> {
    const filter: Record<string, any> = {
      provider_profile_id: providerProfileId,
    };
    if (options.verificationStatus) {
      filter.verification_status = options.verificationStatus;
    }
    if (options.documentTypeId != null) {
      filter.document_type_id = options.documentTypeId;
    }
    return this.findMany('provider_documents', {
      filter,
      orderBy: [
        { column: 'created_at', ascending: false },
        { column: 'id', ascending: false },
      ],
      page: options.page ?? 1,
      pageSize: options.pageSize ?? 50,
      withCount: true,
    });
  }

  async findProviderDocumentById(id: string): Promise<any | null> {
    return this.findOne('provider_documents', { id });
  }

  async updateProviderDocument(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('provider_documents', { id }, data);
  }

  async deleteProviderDocument(id: string): Promise<void> {
    const { error } = await this.timed(
      this.supabase.from('provider_documents').delete().eq('id', id),
    );
    this.handleError(error, 'deleteProviderDocument');
    this.refCacheInvalidateTable('provider_documents');
  }

  // ---------- user documents (pre-request staging) ----------
  // Created by migration 014_user_documents.sql. Client uploads made before
  // a request exists are staged here and copied into request_documents when
  // the transit request is created (TransitsService.attachStagedDocuments).

  async createUserDocument(data: Record<string, any>): Promise<any> {
    return this.insert('user_documents', data);
  }

  async findUserDocumentById(id: string): Promise<any | null> {
    return this.findOne('user_documents', { id });
  }

  async findUserDocumentsByUserId(userId: string): Promise<any[]> {
    return this.findMany('user_documents', {
      filter: { uploaded_by: userId, deleted_at: null },
      orderBy: [{ column: 'created_at', ascending: false }],
      pageSize: 500,
    }).then((r) => r.data);
  }

  async softDeleteUserDocument(id: string): Promise<void> {
    await this.update('user_documents', { id }, {
      deleted_at: new Date().toISOString(),
    });
  }

  // ---------- offer documents ----------

  async createOfferDocument(data: Record<string, any>): Promise<any> {
    return this.insert('offer_documents', data);
  }

  async findOfferDocumentById(id: string): Promise<any | null> {
    return this.findOne('offer_documents', { id });
  }

  async deleteOfferDocument(id: string): Promise<void> {
    const { error } = await this.timed(
      this.supabase.from('offer_documents').delete().eq('id', id),
    );
    this.handleError(error, 'deleteOfferDocument');
  }

  // ---------- provider document verification ----------

  async findProviderDocumentsByVerification(
    verificationStatus: string,
    providerProfileId?: string,
  ): Promise<any[]> {
    const filter: Record<string, any> = {
      verification_status: verificationStatus,
    };
    if (providerProfileId) filter.provider_profile_id = providerProfileId;
    return this.findMany('provider_documents', {
      filter,
      orderBy: [{ column: 'created_at', ascending: true }],
      pageSize: 500,
    }).then((r) => r.data);
  }

  // ---------- notifications ----------

  async createNotificationRecord(data: Record<string, any>): Promise<any> {
    return this.insert('notifications', data);
  }

  async findNotificationsByUserId(
    userId: string,
    options: QueryOptions = {},
  ): Promise<PaginatedResult<any>> {
    return this.findMany('notifications', {
      ...options,
      filter: { ...options.filter, user_id: userId },
      orderBy: options.orderBy ?? [{ column: 'created_at', ascending: false }],
    });
  }

  async markNotificationReadRecord(id: string, userId: string): Promise<any> {
    return this.update(
      'notifications',
      { id, user_id: userId },
      { is_read: true, read_at: new Date().toISOString() },
    );
  }

  async countUnreadNotificationsForUser(userId: string): Promise<number> {
    const r = await this.findMany('notifications', {
      filter: { user_id: userId, is_read: false },
      pageSize: 1,
      withCount: true,
    });
    return r.count ?? r.data.length;
  }

  // ---------- customs estimates / tariff rules ----------

  async findCustomsTariffRules(
    filter: Record<string, any> = {},
  ): Promise<any[]> {
    return this.findMany('customs_tariff_rules', {
      filter,
      pageSize: 500,
    }).then((r) => r.data);
  }

  async findCustomsTariffRuleById(id: string): Promise<any | null> {
    return this.findOne('customs_tariff_rules', { id });
  }

  async createCustomsEstimate(data: Record<string, any>): Promise<any> {
    return this.insert('customs_estimates', data);
  }

  async insertCustomsEstimateLine(data: Record<string, any>): Promise<any> {
    return this.insert('customs_estimate_lines', data);
  }

  // ---------- provider operations ----------

  async findProviderServices(providerProfileId: string): Promise<any[]> {
    const memoKey = `providerServices:${providerProfileId}`;
    const cached = memoGet<any[]>(memoKey);
    if (cached !== undefined) return cached;
    const rows = await this.findMany('provider_services', {
      filter: { provider_profile_id: providerProfileId },
    }).then((r) => r.data ?? []);
    memoSet(memoKey, rows);
    return rows;
  }

  async insertProviderService(data: Record<string, any>): Promise<any> {
    return this.insert('provider_services', data);
  }

  async insertProviderServices(
    rows: Record<string, any>[],
  ): Promise<any[]> {
    if (rows.length === 0) return [];
    return this.insert('provider_services', rows);
  }

  async findProfessionalLocations(providerProfileId: string): Promise<any[]> {
    return this.findProfessionalLocationsByProvider(providerProfileId);
  }

  async findEligibleProviderProfiles(): Promise<any[]> {
    // Eligibility requires BOTH representations to agree: the varchar
    // mirror AND the FK resolved from verification_statuses.code. Filtering
    // on the FK id as well makes drifted rows (e.g. varchar 'APPROVED'
    // pointing at a PENDING id) fail closed instead of leaking into
    // matching. If the catalog lookup fails we degrade to the varchar
    // filter rather than breaking matching entirely.
    const approved = await this.findVerificationStatusByCode('APPROVED')
      .catch(() => null);
    const filter: Record<string, any> = { verification_status: 'APPROVED' };
    if (approved?.id != null) {
      filter.verification_status_id = approved.id;
    }
    const r = await this.findMany('provider_profiles', {
      filter,
      pageSize: 500,
    });
    return r.data;
  }

  async findUsersByIds(ids: string[]): Promise<any[]> {
    if (!ids.length) return [];
    const uniqueIds = [...new Set(ids)];
    const results = await Promise.all(
      this.chunkIds(uniqueIds).map((chunk) =>
        this.timed(
          this.supabase
            .from('users')
            .select('id, email, first_name, last_name, role, status, locale, deleted_at')
            .in('id', chunk),
        ),
      ),
    );
    const out: any[] = [];
    for (const r of results) {
      this.handleError(r.error, 'findUsersByIds');
      out.push(...(r.data ?? []));
    }
    return out.filter((u: any) => !u.deleted_at);
  }

  async findLocationNamesByIds(ids: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (!ids.length) return map;
    const r = await this.timed(
      this.supabase.from('locations').select('id, name_i18n').in('id', ids),
    );
    this.handleError(r.error, 'findLocationNamesByIds');
    for (const loc of r.data ?? []) {
      const i18n = loc.name_i18n ?? {};
      map.set(loc.id, i18n.fr ?? i18n.en ?? Object.values(i18n)[0] ?? '');
    }
    return map;
  }

  async findProfessionalLocationsWithNames(
    providerProfileId: string,
  ): Promise<any[]> {
    const rows = await this.findProfessionalLocations(providerProfileId);
    const locationIds = rows.map((r: any) => r.location_id).filter(Boolean);
    const names = await this.findLocationNamesByIds(locationIds);
    return rows.map((r: any) => ({
      ...r,
      location_name: names.get(r.location_id) ?? null,
    }));
  }

  // ---------- misc config tables ----------

  async findCommissionSetting(serviceType: string): Promise<any | null> {
    // Commission settings are global, rarely-changing config. Cache briefly on
    // the (singleton) service instance so list endpoints (transits) that embed
    // the rate do not re-query on every call. Changes propagate within the TTL.
    const cacheKey = serviceType;
    const cached = this.commissionCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    const now = new Date().toISOString();
    const r = await this.timed(
      this.supabase
        .from('commission_settings')
        .select('*')
        .eq('service_type', serviceType)
        .eq('is_active', true)
        .lte('effective_from', now)
        .or(`effective_until.is.null,effective_until.gte.${now}`)
        .order('effective_from', { ascending: false })
        .limit(1),
    );
    this.handleError(r.error, 'findCommissionSetting');
    const data = r.data?.[0] ?? null;
    this.commissionCache.set(cacheKey, {
      data,
      expiresAt: Date.now() + 5 * 60_000,
    });
    return data;
  }

  async findPlatformFeature(featureCode: string): Promise<any | null> {
    return this.findOne('platform_features', { feature_code: featureCode });
  }

  async findFormFieldDefinitions(formCode: string): Promise<any[]> {
    return this.findMany('form_field_definitions', {
      filter: { form_code: formCode, is_active: true },
      orderBy: [{ column: 'display_order', ascending: true }],
    }).then((r) => r.data);
  }

  async findNotificationPreferences(userId: string): Promise<any[]> {
    return this.findMany('notification_preferences', {
      filter: { user_id: userId },
    }).then((r) => r.data);
  }

  async upsertNotificationPreference(
    userId: string,
    channel: string,
    isEnabled: boolean,
  ): Promise<any> {
    return this.upsert(
      'notification_preferences',
      { user_id: userId, channel, is_enabled: isEnabled },
      'user_id,channel',
    );
  }

  // ---------- request → provider matching ----------

  async findRequestProviderMatches(requestId: string): Promise<any[]> {
    const r = await this.findMany('request_provider_matches', {
      filter: { request_id: requestId },
      pageSize: 1000,
    });
    return r.data;
  }

  async insertRequestProviderMatch(data: Record<string, any>): Promise<any> {
    return this.insert('request_provider_matches', data);
  }

  async updateRequestProviderMatch(
    id: string,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('request_provider_matches', { id }, data);
  }

  /** Batch lookup of active provider_services rows for many profiles. */
  async findProviderServicesForProfiles(
    providerProfileIds: string[],
  ): Promise<any[]> {
    if (!providerProfileIds.length) return [];
    const r = await this.findMany('provider_services', {
      filter: {
        provider_profile_id: { in: providerProfileIds },
        is_active: true,
      },
      pageSize: 5000,
    });
    return r.data;
  }

  /** Batch lookup of professional_locations rows for many profiles. */
  async findProfessionalLocationsForProfiles(
    providerProfileIds: string[],
  ): Promise<any[]> {
    const ids = [...new Set(providerProfileIds.filter(Boolean))];
    if (!ids.length) return [];
    const results = await Promise.all(
      this.chunkIds(ids).map((chunk) =>
        this.findMany('professional_locations', {
          filter: { provider_profile_id: { in: chunk } },
          pageSize: 5000,
        }),
      ),
    );
    return results.flatMap((r) => r.data ?? []);
  }

  /** Batch lookup of notification_preferences for many users on one channel. */
  async findNotificationPreferencesForUsers(
    userIds: string[],
    channel = 'email',
  ): Promise<any[]> {
    if (!userIds.length) return [];
    const r = await this.findMany('notification_preferences', {
      filter: { user_id: { in: userIds }, channel },
      pageSize: 5000,
    });
    return r.data;
  }

  async findWhatsappSettings(): Promise<any | null> {
    const r = await this.findMany('whatsapp_settings', { pageSize: 1 });
    return r.data[0] ?? null;
  }

  async updateWhatsappSettings(
    id: number,
    data: Record<string, any>,
  ): Promise<any> {
    return this.update('whatsapp_settings', { id }, data);
  }
}
