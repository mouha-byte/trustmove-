import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { ConfigService } from '@nestjs/config';

/**
 * Rate-limiting and client-IP trust middleware.
 *
 * Enforcement of rate limits is provided by the already-installed
 * `@nestjs/throttler` (configured globally in AppModule and per-endpoint on
 * auth routes via the `@Throttle()` decorator). This middleware owns the
 * middleware-appropriate concern: resolving the real client IP through the
 * trusted-proxy configuration so that the throttler, the request logger and
 * the audit trail all see the same, non-spoofable identity.
 *
 * It never treats a client-supplied header (X-Forwarded-For, X-Real-IP) as a
 * trusted identity unless the application is explicitly configured to run
 * behind a trusted proxy.
 */
@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RateLimitMiddleware.name);

  constructor(private readonly config: ConfigService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const cfg = this.config.get<{ enabled?: boolean }>('trustedProxy', {
      enabled: false,
    });
    const trustProxy = cfg?.enabled === true;

    // `req.ip` already reflects the trust-proxy setting Express was given
    // (via `app.set('trust proxy', ...)` in main.ts). When not behind a
    // trusted proxy it falls back to the direct socket address, so a
    // client-supplied X-Forwarded-For cannot be used to spoof an identity.
    const clientIp =
      req.ip ??
      (Array.isArray(req.ips) && req.ips.length > 0 ? req.ips[0] : null) ??
      req.socket?.remoteAddress ??
      null;

    (req as Request & { clientIp?: string | null }).clientIp = clientIp;

    if (!trustProxy && req.headers['x-forwarded-for']) {
      this.logger.debug(
        'Ignoring X-Forwarded-For: application is not behind a trusted proxy.',
      );
    }

    next();
  }
}
