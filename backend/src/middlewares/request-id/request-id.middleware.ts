import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import type { TrustMoveRequest } from '../types/request-context.interface.js';

const DEFAULT_HEADER = 'x-request-id';
const DEFAULT_MAX_LENGTH = 128;
// Only scheme-safe characters: alphanumerics plus dash, underscore, colon, dot.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9\-_:.]+$/;

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RequestIdMiddleware.name);

  constructor(private readonly config: ConfigService) {}

  use(req: TrustMoveRequest, res: Response, next: NextFunction): void {
    const cfg = this.config.get<requestIdConfigType>('requestId', {
      header: DEFAULT_HEADER,
      maxLength: DEFAULT_MAX_LENGTH,
    });
    const headerName = (cfg?.header ?? DEFAULT_HEADER).toLowerCase();

    const incoming = req.headers[headerName];
    const candidate = Array.isArray(incoming) ? incoming[0] : incoming;

    let requestId: string;
    const sanitized = this.sanitize(candidate, cfg?.maxLength);
    if (sanitized) {
      requestId = sanitized;
    } else {
      if (candidate && typeof candidate === 'string') {
        this.logger.warn(
          `Ignoring invalid X-Request-ID value (truncated or malformed)`,
        );
      }
      requestId = randomUUID();
    }

    req.requestId = requestId;
    res.setHeader(headerName, requestId);
    // Also expose on the standard lower-case header spelling for loggers.
    res.setHeader('x-request-id', requestId);

    next();
  }

  private sanitize(value: unknown, maxLength?: number): string | null {
    if (typeof value !== 'string' || value.length === 0) {
      return null;
    }
    const limit = maxLength ?? DEFAULT_MAX_LENGTH;
    if (value.length > limit) {
      return null;
    }
    if (!REQUEST_ID_PATTERN.test(value)) {
      return null;
    }
    return value;
  }
}

type requestIdConfigType = {
  header?: string;
  maxLength?: number;
  enabled?: boolean;
};
