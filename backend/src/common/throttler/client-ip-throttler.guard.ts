import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

const PRIVATE = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^f[cd]/i;

/** Render is behind Cloudflare, which always overwrites cf-connecting-ip. */
const clientIp = (req: any): string => req.headers['cf-connecting-ip'] ?? req.ip ?? '';

@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: any): Promise<string> {
    return clientIp(req);
  }

  /** Without a real client IP every user would share one limit: do not limit. */
  protected async shouldSkip(context: any): Promise<boolean> {
    const ip = clientIp(context.switchToHttp().getRequest());
    return !ip || PRIVATE.test(ip);
  }
}
