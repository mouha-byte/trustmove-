import { Injectable, Optional } from '@nestjs/common';
import { USER_ROLES } from '../../common/auth/roles.js';
import {
  APP_CACHE_TTL,
  AppCacheService,
} from '../../database/app-cache.service.js';
import { SupabaseService } from '../../database/supabase.service.js';
import { resolveUserName } from '../../common/utils/user-name.js';

// provider_profiles has TWO foreign keys to users (user_id and decided_by),
// so the embed must name the intended one-to-one relationship explicitly —
// PostgREST otherwise rejects it with PGRST201 and the whole endpoint 500s.
const USER_SELECT =
  'id, email, first_name, last_name, role, status, provider_profiles!provider_profiles_user_id_fkey(id, user_id, legal_name, trade_name, verification_status, verification_status_id)';
const REQUEST_SELECT =
  'id, reference_number, client_id, request_type, status, goods_description, commercial_value, currency, created_at, updated_at, selected_offer_id';
const OFFER_SELECT =
  'id, request_id, provider_profile_id, status, total_price, currency, contact_name, submitted_at, expires_at, selected_at, created_at';
const PAYMENT_SELECT =
  'id, reference_number, execution_file_id, client_id, provider_profile_id, status, amount, currency, payment_method, payment_type, paid_at, created_at, updated_at';

@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly supabase: SupabaseService,
    @Optional() private readonly appCache?: AppCacheService,
  ) {}

  async getDashboard(userId: string, role: string) {
    const includePayments = role === USER_ROLES.SUPER_ADMIN;
    const load = () => this.loadDashboard(userId, includePayments);
    if (!this.appCache?.isAvailable()) return load();

    return this.appCache.getOrSet(
      this.appCache.adminDashboardKey(
        userId,
        includePayments ? 'super' : 'ops',
      ),
      APP_CACHE_TTL.adminDashboard,
      load,
    );
  }

  private async loadDashboard(userId: string, includePayments: boolean) {
    const [users, requests, offers, payments, notifications] =
      await Promise.all([
        this.supabase.findAuthUsers({
          select: USER_SELECT,
          pageSize: 500,
        }),
        this.supabase.findRequests({
          select: REQUEST_SELECT,
          filter: { request_type: 'customs', deleted_at: null },
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 500,
        }),
        this.supabase.findOffers({
          select: OFFER_SELECT,
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 500,
        }),
        includePayments
          ? this.supabase.findMany<any>('payments', {
              select: PAYMENT_SELECT,
              orderBy: [{ column: 'created_at', ascending: false }],
              pageSize: 500,
            })
          : Promise.resolve({ data: [] }),
        this.supabase.findNotificationsByUserId(userId, {
          pageSize: 5,
        }),
      ]);

    const normalizedUsers = (users.data ?? []).map((u: any) => {
      const providerProfile = Array.isArray(u.provider_profiles)
        ? (u.provider_profiles[0] ?? null)
        : (u.provider_profiles ?? null);
      const name = resolveUserName(u, providerProfile);
      return {
        id: u.id,
        email: u.email ?? null,
        first_name: u.first_name ?? null,
        last_name: u.last_name ?? null,
        firstName: name.firstName,
        lastName: name.lastName,
        fullName: name.fullName,
        role: u.role,
        status: u.status,
        providerProfile,
      };
    });

    return {
      users: normalizedUsers,
      requests: requests.data ?? [],
      offers: offers.data ?? [],
      payments: payments.data ?? [],
      notifications: notifications.data ?? [],
      serverTimestamp: new Date(),
    };
  }
}
