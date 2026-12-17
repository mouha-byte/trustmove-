import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { ConfigService } from '@nestjs/config';

const JSON_CONTENT_TYPE = 'application/json';
const MULTIPART_CONTENT_TYPE = 'multipart/';

// Methods that never require a request body and must not be content-type
// checked.
const BODYLESS_METHODS = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS']);

// Routes that are allowed to define their own content-type requirements
// (public webhooks, health checks, etc.).
const EXEMPT_PREFIXES = ['/health', '/api/health', '/docs', '/api/docs'];

@Injectable()
export class ContentTypeMiddleware implements NestMiddleware {
  private readonly logger = new Logger(ContentTypeMiddleware.name);

  constructor(private readonly config: ConfigService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    // Bodyless methods never require a content type.
    if (BODYLESS_METHODS.has(req.method)) {
      return next();
    }

    // Exempt routes define their own requirements.
    if (EXEMPT_PREFIXES.some((prefix) => req.url.startsWith(prefix))) {
      return next();
    }

    // Only API routes are subject to JSON validation.
    if (!req.url.startsWith('/api/')) {
      return next();
    }

    const contentType = req.headers['content-type'] ?? '';
    const isJson = contentType.toLowerCase().includes(JSON_CONTENT_TYPE);
    const isMultipart = contentType
      .toLowerCase()
      .startsWith(MULTIPART_CONTENT_TYPE);

    // No body present: nothing to validate.
    const hasBody =
      req.headers['content-length'] !== '0' &&
      !req.headers['transfer-encoding'];

    if (!hasBody) {
      return next();
    }

    // Multipart uploads are handled by dedicated upload interceptors and
    // file validation; never force JSON on them.
    if (isMultipart) {
      return next();
    }

    if (!isJson) {
      this.logger.warn(
        `Unsupported content type ${contentType} for ${req.method} ${req.url}`,
      );
      res.status(415).json({
        success: false,
        statusCode: 415,
        timestamp: new Date().toISOString(),
        path: req.url,
        message: 'Type de média non supporté. application/json requis.',
      });
      return;
    }

    next();
  }
}
