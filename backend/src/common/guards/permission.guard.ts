import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SupabaseService } from '../../database/supabase.service.js';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator.js';
import { recordAuth } from '../telemetry/request-metrics.js';
import { USER_ROLES } from '../auth/roles.js';

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  [USER_ROLES.CLIENT]: [
    'auth:register',
    'auth:login',
    'auth:refresh',
    'auth:logout',
    'auth:logout-all',
    'auth:forgot-password',
    'auth:reset-password',
    'auth:me',
    'users:read:own',
    'users:update:own',
    'transits:read:own',
    'transits:create',
    'offers:read:own',
    'offers:select:own',
    'payments:read:own',
    'notifications:read:own',
  ],
  [USER_ROLES.TRANSITAIRE]: [
    'auth:register',
    'auth:login',
    'auth:refresh',
    'auth:logout',
    'auth:logout-all',
    'auth:forgot-password',
    'auth:reset-password',
    'auth:me',
    'users:read:own',
    'users:update:own',
    'professional:profile:complete',
    'professional:documents:submit',
    'professional:verification:read:own',
    'transits:read:compatible',
    'offers:create',
    'offers:manage:own',
    'offers:read:own',
    'payments:read:own',
    'notifications:read:own',
  ],
  [USER_ROLES.RESPONSABLE_OPERATIONS]: [
    'auth:me',
    'users:read:own',
    'users:update:own',
    'transits:read:operational',
    'transits:monitor',
    'payments:read:operational',
    'offers:read:operational',
    // Read access to provider verification data (documents, requirements,
    // verification queue). Write/decision permissions stay SUPER_ADMIN-only
    // unless the DB role_permissions table explicitly grants them.
    'admin:providers:read',
    // professional:approve / professional:reject are intentionally NOT in
    // the static fallback: they must come from role_permissions so the
    // decision can be revoked without a redeploy.
  ],
  [USER_ROLES.SUPER_ADMIN]: [
    'auth:me',
    'users:read:own',
    'users:update:own',
    'users:read:all',
    'users:update:status',
    'users:update:roles',
    'users:suspend',
    'users:reactivate',
    'roles:manage',
    'settings:read',
    'settings:write',
    'audit-logs:read',
    'payments:confirm:local',
    'payments:reconcile',
    'payments:verify:gateway',
    'payments:read:all',
    'transits:read:all',
    'transits:monitor',
    'offers:read:all',
    'professional:approve',
    'professional:reject',
    'documents:validate',
    'admin:providers:read',
    'admin:documents:verify',
  ],
};

@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(
    private reflector: Reflector,
    private supabase: SupabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const authStart = performance.now();
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredPermissions) {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    if (!user) {
      recordAuth(performance.now() - authStart);
      throw new ForbiddenException('Non authentifié');
    }
    const userRoles: string[] = user.roles ?? [user.role];
    const { permissions: userPermissions, source } =
      await this.resolvePermissions(userRoles, user.id);
    // @Permissions lists alternatives (any-of): e.g. read:own / read:compatible / read:all.
    const hasAny = requiredPermissions.some((p) => userPermissions.has(p));
    const method = request?.method ?? 'UNKNOWN';
    const route: string =
      request?.originalUrl?.split('?')[0] ?? request?.route?.path ?? 'unknown';
    // Temporary diagnostics: never logs tokens, passwords or auth headers.
    this.logger.debug(
      `PermissionGuard ${method} ${route} role=${userRoles.join('|')} source=${source} required=[${requiredPermissions.join(',')}] matched=${hasAny}`,
    );
    recordAuth(performance.now() - authStart);
    if (!hasAny) {
      this.logger.warn(
        `PermissionGuard DENIED ${method} ${route} role=${userRoles.join('|')} source=${source} required=[${requiredPermissions.join(',')}] resolved=[${[...userPermissions].sort().join(',')}]`,
      );
      throw new ForbiddenException('Permissions insuffisantes');
    }
    return true;
  }

  /**
   * Permissions come from the role_permissions table so DB changes are
   * reflected without a redeploy. The static map remains as a fallback when
   * the lookup table is unreachable or empty.
   * Also includes provider profile-level permissions for transitaires.
   */
  private async resolvePermissions(
    roles: string[],
    userId: string,
  ): Promise<{ permissions: Set<string>; source: 'db' | 'static' | 'db+static' }> {
    const permissions = new Set<string>();
    let dbRows = 0;
    const roleResults = await Promise.all(
      roles.map((role) =>
        this.supabase.findPermissionsByRole(role).catch(() => [] as string[]),
      ),
    );
    for (const codes of roleResults) {
      dbRows += codes.length;
      codes.forEach((c) => permissions.add(c));
    }
    // SUPER_ADMIN is the established superuser role (see the legacy
    // PermissionsGuard bypass): partial role_permissions rows must never
    // shrink its access below the static policy. For every other role the
    // DB remains authoritative whenever it returns at least one row.
    const isSuperAdmin = roles.includes(USER_ROLES.SUPER_ADMIN);
    let source: 'db' | 'static' | 'db+static' = 'db';
    if (dbRows === 0 || isSuperAdmin) {
      source = dbRows === 0 ? 'static' : 'db+static';
      for (const role of roles) {
        for (const perm of ROLE_PERMISSIONS[role] ?? []) {
          permissions.add(perm);
        }
      }
    }

    // Add provider profile-level permissions for transitaires
    if (roles.includes(USER_ROLES.TRANSITAIRE)) {
      const profilePermissions =
        await this.getProviderProfilePermissions(userId);
      profilePermissions.forEach((p) => permissions.add(p));
    }

    return { permissions, source };
  }

  private async getProviderProfilePermissions(
    userId: string,
  ): Promise<string[]> {
    try {
      // Single query: fetch the provider profile by user_id directly instead of
      // a two-step lookup (profile ID then profile by ID).
      const profile =
        await this.supabase.findProviderProfileByUserId(userId);
      if (!profile) {
        return [];
      }

      const permissions = new Set<string>();

      // Add role-based permissions based on verification status. A profile
      // whose varchar/FK status fields disagree is treated as inconsistent
      // and fails closed — it grants nothing until reconciled.
      if (
        profile.verification_status === 'APPROVED' &&
        profile.verification_status_consistent !== false
      ) {
        permissions.add('offers:create');
        permissions.add('offers:manage:own');
        permissions.add('offers:read:own');
        permissions.add('transits:read:compatible');
        permissions.add('payments:read:own');
        permissions.add('professional:profile:complete');
        permissions.add('professional:documents:submit');
        permissions.add('professional:verification:read:own');
      }

      return Array.from(permissions);
    } catch {
      return [];
    }
  }
}
