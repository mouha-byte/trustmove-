import {
  Module,
  NestModule,
  MiddlewareConsumer,
  RequestMethod,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as express from 'express';
import { AuthController } from '../modules/auth/auth.controller.js';
import { RequestIdMiddleware } from './request-id/request-id.middleware.js';
import { RateLimitMiddleware } from './rate-limiting/rate-limit.middleware.js';
import { RequestLoggingMiddleware } from './logging/request-logging.middleware.js';
import { SecurityHeadersMiddleware } from './security/security-headers.middleware.js';
import { ContentTypeMiddleware } from './validation/content-type.middleware.js';
import { RequestSizeMiddleware } from './security/request-size.middleware.js';
import { RequestMetricsMiddleware } from './telemetry/request-metrics.middleware.js';

@Module({
  providers: [
    RequestMetricsMiddleware,
    RequestIdMiddleware,
    RateLimitMiddleware,
    RequestLoggingMiddleware,
    SecurityHeadersMiddleware,
    ContentTypeMiddleware,
    RequestSizeMiddleware,
  ],
  exports: [
    RequestMetricsMiddleware,
    RequestIdMiddleware,
    RateLimitMiddleware,
    RequestLoggingMiddleware,
    SecurityHeadersMiddleware,
    ContentTypeMiddleware,
    RequestSizeMiddleware,
  ],
})
export class MiddlewaresModule implements NestModule {
  private readonly authJsonLimit: string;
  private readonly authUrlencodedLimit: string;

  constructor(private readonly config: ConfigService) {
    const size = this.config.get<{
      jsonLimit?: string;
      urlencodedLimit?: string;
      authJsonLimit?: string;
      authUrlencodedLimit?: string;
    }>('requestSize', {});
    this.authJsonLimit = size?.authJsonLimit ?? '100kb';
    this.authUrlencodedLimit = size?.authUrlencodedLimit ?? '100kb';
  }

  configure(consumer: MiddlewareConsumer): void {
    // Execution order is significant:
    // 1. Request metrics   - establish ALS performance/memo context (runs first)
    // 2. Request ID        - correlation id for every request
    // 3. Rate limit trust  - resolve real client IP behind trusted proxy
    // 4. Request logging   - wraps the complete request lifecycle
    // 5. Security headers  - helmet-based response headers
    // 6. Content type      - reject unsupported payload types (415)
    // 7. Body parsers      - auth routes stricter (registered first), then global
    consumer
      .apply(RequestMetricsMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    consumer
      .apply(RequestIdMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    consumer
      .apply(RateLimitMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    consumer
      .apply(RequestLoggingMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    consumer
      .apply(SecurityHeadersMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    consumer
      .apply(ContentTypeMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });

    // Stricter payload limit on authentication endpoints, registered before
    // the global parser so it wins for /auth/* routes.
    consumer
      .apply(
        express.json({ limit: this.authJsonLimit }),
        express.urlencoded({ limit: this.authUrlencodedLimit, extended: true }),
      )
      .forRoutes(AuthController);

    // Global body parser with standard limits (DI-registered middleware).
    consumer
      .apply(RequestSizeMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
