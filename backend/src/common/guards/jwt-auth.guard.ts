import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import jwt from 'jsonwebtoken';
import { SupabaseService } from '../../database/supabase.service.js';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator.js';
import type { Request } from 'express';
import { recordAuth } from '../telemetry/request-metrics.js';
import { USER_ROLES } from '../auth/roles.js';
import { resolveUserName } from '../utils/user-name.js';

const IS_PUBLIC_KEY = 'isPublic';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Verifies self-managed access JWTs (signed with JWT_ACCESS_SECRET) and loads
 * the application profile from public.users (+ client/provider profile).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private supabase: SupabaseService,
    private config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const authStart = performance.now();
    const token = this.extractToken(request);
    if (!token) {
      recordAuth(performance.now() - authStart);
      throw new UnauthorizedException('Non authentifié');
    }

    const secret = this.config.get<string>('auth.accessSecret', '');
    const issuer = this.config.get<string>('auth.accessIssuer', 'trustmove');
    const audience = this.config.get<string>(
      'auth.accessAudience',
      'trustmove-api',
    );
    let payload: any;
    try {
      payload = jwt.verify(token, secret, { issuer, audience });
    } catch {
      recordAuth(performance.now() - authStart);
      throw new UnauthorizedException('Jeton invalide ou expiré');
    }
    if (payload?.purpose && payload.purpose !== 'access') {
      recordAuth(performance.now() - authStart);
      throw new UnauthorizedException('Jeton invalide');
    }

    const userId = payload?.sub;
    if (!userId) {
      recordAuth(performance.now() - authStart);
      throw new UnauthorizedException('Jeton invalide');
    }

    // The access token carries the role, so the profile lookup can run in
    // parallel with the user lookup instead of sequentially. The DB user row
    // remains the source of truth; on a rare role mismatch the correct profile
    // is fetched below.
    const tokenRole: string | undefined = payload?.role;
    const profilePromise = tokenRole
      ? tokenRole === USER_ROLES.CLIENT
        ? this.supabase.findClientProfileByUserId(userId)
        : this.supabase.findProviderProfileByUserId(userId)
      : null;
    // On routes guarded by @Permissions, warm the request-scoped
    // role_permissions memo in parallel with the user/profile lookups so
    // PermissionGuard resolves permissions without an extra PostgREST
    // round trip. Only the token role is prefetched; if the authoritative
    // DB role differs, PermissionGuard fetches permissions for that role.
    const requiresPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const permissionsPrefetch =
      requiresPermissions?.length && tokenRole
        ? this.supabase
            .findPermissionsByRole(tokenRole)
            .catch(() => [] as string[])
        : null;
    const [user, prefetchedProfile] = await Promise.all([
      this.supabase.findAuthUserById(userId),
      profilePromise,
      permissionsPrefetch ?? Promise.resolve(null),
    ]);
    if (!user || user.deleted_at) {
      throw new UnauthorizedException('Utilisateur introuvable');
    }

    // Access tokens live 15 minutes: an account that became suspended or
    // locked AFTER issuance must lose API access immediately, not at token
    // expiry. Login and refresh already enforce the same rules — the guard
    // mirrors them so stale tokens cannot bypass them.
    const lockedNow =
      user.locked_until &&
      new Date(user.locked_until).getTime() > Date.now();
    if (user.status !== 'ACTIVE' || lockedNow) {
      throw new ForbiddenException({
        success: false,
        code: 'ACCOUNT_INACTIVE',
        message: 'Compte inactif ou suspendu',
      });
    }

    // Load profile name (shared resolution: profile display name first,
    // users.first_name/last_name as fallback — never derived from email).
    let companyName: string | null = null;
    const profile =
      user.role === USER_ROLES.CLIENT
        ? tokenRole === USER_ROLES.CLIENT
          ? prefetchedProfile
          : await this.supabase.findClientProfileByUserId(user.id)
        : tokenRole && tokenRole !== USER_ROLES.CLIENT
          ? prefetchedProfile
          : await this.supabase.findProviderProfileByUserId(user.id);
    if (user.role === USER_ROLES.CLIENT) {
      companyName = profile?.company_name ?? null;
    } else {
      companyName = profile?.legal_name ?? null;
    }
    const { firstName, lastName, fullName } = resolveUserName(user, profile);
    const locked =
      user.locked_until && new Date(user.locked_until).getTime() > Date.now();

    (request as any).user = {
      id: user.id,
      email: user.email,
      phone: user.phone ?? null,
      firstName,
      lastName,
      fullName,
      avatarUrl: user.avatar_url ?? null,
      companyName,
      role: user.role,
      roles: [user.role],
      status: user.status,
      isActive: !user.deleted_at && user.status === 'ACTIVE' && !locked,
      preferredLanguage: user.locale ?? 'fr',
      lastLoginAt: user.last_login_at ?? null,
      emailVerifiedAt: user.email_verified_at ?? null,
      phoneVerifiedAt: user.phone_verified_at ?? null,
    };
    (request as any).accessToken = token;

    recordAuth(performance.now() - authStart);
    return true;
  }

  private extractToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      return header.slice(7);
    }
    return null;
  }
}
