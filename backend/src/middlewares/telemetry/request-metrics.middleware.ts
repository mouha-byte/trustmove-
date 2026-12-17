import { Injectable, NestMiddleware } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import {
  runWithRequestMetrics,
  getRequestMetrics,
  type RequestMetrics,
} from '../../common/telemetry/request-metrics.js';

/**
 * Establishes the per-request performance/memo context (AsyncLocalStorage) for
 * the whole downstream chain (guards, interceptors, handlers, services).
 *
 * The same context object is attached to `req.requestMetrics` so that the
 * request logger can read it from its `res.on('finish')` handler, which runs
 * outside the ALS scope.
 *
 * Must be registered FIRST so every other middleware, guard and service runs
 * inside the context.
 */
@Injectable()
export class RequestMetricsMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    runWithRequestMetrics(() => {
      (req as Request & { requestMetrics?: RequestMetrics }).requestMetrics =
        getRequestMetrics();
      next();
    });
  }
}