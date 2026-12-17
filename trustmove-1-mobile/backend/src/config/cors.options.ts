import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface.js';

export interface CorsSettings {
  origins: string[];
  environment?: string;
  allowCredentials: boolean;
  allowWildcardWithCredentials: boolean;
}

/**
 * Deployed environments (production and the Render "test" service) get a
 * strict origin policy: no wildcard or localhost leniency. `nodeEnv` here is
 * the effective deployment environment (APP_ENV ?? NODE_ENV).
 */
function isStrictEnvironment(environment: string): boolean {
  return environment === 'production' || environment === 'test';
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Normalizes an origin for comparison: trims whitespace, lowercases, and
 * strips trailing slashes. The browser `Origin` header never includes a
 * trailing slash, so a configured origin with one must be normalized to match.
 */
export function normalizeOrigin(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, '');
}

export function isLocalOrigin(origin: string): boolean {
  try {
    return LOCAL_HOSTNAMES.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

export function isOriginAllowed(
  origin: string,
  settings: CorsSettings,
  nodeEnv: string,
): boolean {
  const normalizedOrigin = normalizeOrigin(origin);
  const normalizedOrigins = settings.origins.map(normalizeOrigin);

  if (normalizedOrigins.includes(normalizedOrigin)) {
    return true;
  }

  if (isStrictEnvironment(nodeEnv)) {
    return false;
  }

  return normalizedOrigins.includes('*') || isLocalOrigin(origin);
}

export function assertCorsConfiguration(
  settings: CorsSettings,
  nodeEnv: string,
): void {
  if (
    isStrictEnvironment(nodeEnv) &&
    settings.allowWildcardWithCredentials
  ) {
    throw new Error('CORS_ORIGIN must not be "*" in a deployed environment.');
  }
}

export function buildCorsOptions(
  settings: CorsSettings,
  nodeEnv: string,
): CorsOptions {
  return {
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }

      callback(
        null,
        isOriginAllowed(origin, settings, nodeEnv) ? origin : false,
      );
    },
    credentials: settings.allowCredentials,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Accept',
      'Accept-Language',
      'X-Requested-With',
      'X-Request-ID',
      'X-Idempotency-Key',
      'X-Timezone',
      'Cache-Control',
    ],
    exposedHeaders: [
      'X-Request-ID',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
    ],
    maxAge: 86400,
    optionsSuccessStatus: 204,
    preflightContinue: false,
  };
}
