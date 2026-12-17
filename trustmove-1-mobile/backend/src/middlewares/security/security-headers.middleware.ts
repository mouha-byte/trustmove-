import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { ConfigService } from '@nestjs/config';

// Paths for which a restrictive Content-Security-Policy would break the
// served UI (Swagger). Those paths still receive every other security header.
const CSP_EXEMPT_PREFIXES = ['/docs', '/api/docs'];

interface SecurityHeaderConfig {
  enabled?: boolean;
  hstsEnabled?: string | boolean;
}

@Injectable()
export class SecurityHeadersMiddleware implements NestMiddleware {
  private readonly logger = new Logger(SecurityHeadersMiddleware.name);
  private readonly apiHandler: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => void;
  private readonly exemptHandler: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => void;

  constructor(private readonly config: ConfigService) {
    const isProduction =
      this.config.get<string>('app.nodeEnv', 'development') === 'production';
    const cfg = this.config.get<SecurityHeaderConfig>('securityHeaders', {
      enabled: true,
    });
    const enabled = cfg?.enabled !== false;
    const hstsEnabled =
      cfg?.hstsEnabled === true ||
      cfg?.hstsEnabled === 'true' ||
      (cfg?.hstsEnabled === undefined && isProduction);

    // @types/helmet is imprecise; helmet options are passed through as-is.
    const base: Record<string, unknown> = {
      crossOriginEmbedderPolicy: false,
      noSniff: true,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          imgSrc: ["'self'", 'data:'],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
        },
      },
      hsts: hstsEnabled
        ? { maxAge: 31536000, includeSubDomains: true, preload: true }
        : false,
    };

    // Full CSP applied to API routes.
    this.apiHandler = helmet(base as Parameters<typeof helmet>[0]) as (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => void;

    // CSP disabled for Swagger/docs (inline scripts/assets), headers kept.
    this.exemptHandler = helmet({
      ...base,
      contentSecurityPolicy: false,
    } as Parameters<typeof helmet>[0]) as (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => void;

    if (!enabled) {
      this.logger.warn(
        'Security headers middleware is disabled via configuration.',
      );
    }
  }

  use(req: Request, res: Response, next: NextFunction): void {
    const cfg = this.config.get<SecurityHeaderConfig>('securityHeaders', {
      enabled: true,
    });
    if (cfg?.enabled === false) {
      return next();
    }

    const isExempt = CSP_EXEMPT_PREFIXES.some((prefix) =>
      req.url.startsWith(prefix),
    );
    const handler = isExempt ? this.exemptHandler : this.apiHandler;

    // helmet v8 does not provide a Permissions-Policy middleware, so set it
    // manually (always, including on docs-exempt responses).
    res.setHeader(
      'permissions-policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=()',
    );

    handler(req, res, next);
  }
}
