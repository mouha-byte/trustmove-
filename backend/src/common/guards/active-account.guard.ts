import {
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { CanActivate } from '@nestjs/common';

@Injectable()
export class ActiveAccountGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user;
    if (!user) {
      throw new ForbiddenException('Non authentifié');
    }
    if (!user.isActive || user.status !== 'ACTIVE') {
      throw new ForbiddenException('Compte inactif ou suspendu');
    }
    return true;
  }
}
