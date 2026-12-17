import {
  ExecutionContext,
  Injectable,
  CanActivate,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles) {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const allowed = requiredRoles.some(
      (role) => user?.roles?.includes(role) || user?.role === role,
    );
    if (!allowed) {
      // Safe diagnostics only — never log tokens, passwords or headers.
      const method = request?.method ?? 'UNKNOWN';
      const route: string =
        request?.originalUrl?.split('?')[0] ?? request?.route?.path ?? 'unknown';
      const userRole = user?.role ?? user?.roles?.join('|') ?? 'anonymous';
      this.logger.warn(
        `RolesGuard DENIED ${method} ${route} user=${user?.id ?? 'none'} ` +
          `role=${userRole} required=[${requiredRoles.join(',')}]`,
      );
    }
    return allowed;
  }
}
