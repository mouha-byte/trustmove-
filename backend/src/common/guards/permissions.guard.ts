import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SupabaseService } from '../../database/supabase.service.js';

export const PERMISSIONS_KEY = 'permissions';
export const Permissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private supabase: SupabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Utilisateur non authentifié');
    }

    // Super admins have all permissions
    if (user.role === 'SUPER_ADMIN') {
      return true;
    }

    // Check role-based permissions from database
    const rolePermissions = await this.getRolePermissions(user.role);
    if (rolePermissions.some((p) => requiredPermissions.includes(p))) {
      return true;
    }

    // Check user-specific permissions (if any)
    // For transitaires, check provider profile permissions
    if (user.role === 'TRANSITAIRE') {
      const profilePermissions = await this.getProviderProfilePermissions(
        user.id,
      );
      if (profilePermissions.some((p) => requiredPermissions.includes(p))) {
        return true;
      }
    }

    throw new ForbiddenException('Permissions insuffisantes');
  }

  private async getRolePermissions(role: string): Promise<string[]> {
    try {
      const permissions = await this.supabase.findPermissionsByRole(role);
      return permissions;
    } catch {
      return [];
    }
  }

  private async getProviderProfilePermissions(
    userId: string,
  ): Promise<string[]> {
    try {
      // Get user's provider profile permissions
      const providerProfileId =
        await this.supabase.findProviderProfileIdByUserId(userId);
      if (!providerProfileId) {
        return [];
      }

      const profile =
        await this.supabase.findProviderProfileRecordById(providerProfileId);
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
