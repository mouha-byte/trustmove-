import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Response, NextFunction } from 'express';
import { ConfigService } from '@nestjs/config';
import {
  redactQuery,
  redactBody,
  isSensitiveField,
  REDACTED_VALUE,
} from './sensitive-data-redaction.js';
import { TrustMoveRequest } from '../types/request-context.interface.js';
import type { RequestMetrics } from '../../common/telemetry/request-metrics.js';

interface LogEntry {
  timestamp: string;
  requestId: string | null;
  method: string;
  url: string;
  statusCode: number;
  durationMs: number;
  clientIp: string | null;
  userAgent: string | null;
  query?: Record<string, unknown>;
  body?: unknown;
  /**
   * Phase breakdown (all measured against the same request window as
   * durationMs). `dbMs` is the cumulative time spent awaiting Supabase
   * queries; `dbQueries` is the number of queries; `authMs` is time spent in
   * guards; `externalMs` is time spent in third-party HTTP calls; `redisMs`
   * is time spent awaiting Redis. `otherMs = durationMs - sum(phases)` covers
   * body parsing, routing and serialization.
   */
  metrics?: {
    dbMs: number;
    dbQueries: number;
    dbCriticalPathMs: number;
    authMs: number;
    externalMs: number;
    redisMs: number;
    cacheHits: number;
    cacheMisses: number;
    cacheErrors: number;
  };
}

@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RequestLoggingMiddleware.name);

  constructor(private readonly config: ConfigService) {}

  use(req: TrustMoveRequest, res: Response, next: NextFunction): void {
    const cfg = this.config.get<{ enabled?: boolean }>('httpLogging', {
      enabled: true,
    });
    if (cfg?.enabled === false) {
      return next();
    }

    const startTime = Date.now();
    const requestId = req.requestId ?? null;

    // Capture the response finish event to log the complete lifecycle.
    res.on('finish', () => {
      try {
        const durationMs = Date.now() - startTime;
        const entry: LogEntry = {
          timestamp: new Date().toISOString(),
          requestId,
          method: req.method,
          url: this.sanitizeUrl(req.url),
          statusCode: res.statusCode,
          durationMs,
          clientIp: req.clientIp ?? req.ip ?? req.socket?.remoteAddress ?? null,
          userAgent: req.headers['user-agent'] ?? null,
        };

        // Attach the phase breakdown collected by the ALS request context.
        const metrics = (req as { requestMetrics?: RequestMetrics })
          .requestMetrics;
        if (metrics) {
          entry.metrics = {
            dbMs: Math.round(metrics.dbMs * 10) / 10,
            dbQueries: metrics.dbQueries,
            dbCriticalPathMs: metrics.dbCriticalPathMs,
            authMs: Math.round(metrics.authMs * 10) / 10,
            externalMs: Math.round(metrics.externalMs * 10) / 10,
            redisMs: Math.round(metrics.redisMs * 10) / 10,
            cacheHits: metrics.cacheHits,
            cacheMisses: metrics.cacheMisses,
            cacheErrors: metrics.cacheErrors,
          };
        }

        // Only attach redacted body for mutating requests with a body.
        const hasBody =
          req.method !== 'GET' &&
          req.method !== 'HEAD' &&
          req.method !== 'DELETE' &&
          req.method !== 'OPTIONS';
        if (hasBody) {
          const ct = req.headers['content-type'] ?? '';
          const isMultipart = ct.toLowerCase().startsWith('multipart/');
          if (!isMultipart && req.body) {
            // Never log uploaded document/file contents; only redacted fields.
            entry.body = redactBody(req.body);
          }
        }

        // Redact sensitive query parameters on every request.
        if (req.query && Object.keys(req.query).length > 0) {
          entry.query = redactQuery(req.query as Record<string, unknown>);
        }

        this.logger.log(JSON.stringify(entry));
      } catch {
        // Logging must never break the request/response cycle.
      }
    });

    next();
  }

  /**
   * Strips the leading global API prefix for brevity and ensures the URL is
   * safe to log. Sensitive query parameter values (tokens, passwords, OTPs,
   * codes, …) are replaced with [REDACTED] using the same field rules as
   * `redactQuery`, so the `url` field can never leak credentials that the
   * `query` field already hides. Non-sensitive parameters are preserved
   * verbatim when no redaction is needed.
   */
  private sanitizeUrl(url: string): string {
    try {
      const u = new URL(url, 'http://localhost');
      const params = new URLSearchParams(u.search);
      let changed = false;
      for (const key of [...new Set(params.keys())]) {
        if (isSensitiveField(key)) {
          params.set(key, REDACTED_VALUE);
          changed = true;
        }
      }
      if (!changed) {
        return u.pathname + (u.search ?? '');
      }
      const qs = params.toString();
      return u.pathname + (qs ? `?${qs}` : '');
    } catch {
      return String(url);
    }
  }
}
