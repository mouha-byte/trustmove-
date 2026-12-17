import type { Request } from 'express';

/**
 * Minimal, non-sensitive request context attached to every incoming request.
 * Populated by the request-id middleware and consumed by the request-logging
 * middleware. Never contains credentials, tokens or personal data.
 */
export interface RequestContext {
  /** Correlation id echoed back to the client in the `X-Request-ID` header. */
  readonly requestId: string;
  /** ISO-8601 timestamp when the request entered the middleware stack. */
  readonly timestamp: string;
  /** Real client IP resolved through the trusted-proxy configuration. */
  readonly clientIp?: string | null;
  /** Client user-agent (not considered sensitive). */
  readonly userAgent?: string | null;
  readonly method: string;
  /** Sanitized request URL (query string retained, sensitive params redacted). */
  readonly url: string;
}

/**
 * Express request augmented with the TrustMove request context.
 */
export interface TrustMoveRequest extends Request {
  requestId?: string;
  clientIp?: string | null;
  user?: {
    id?: string;
    role?: string;
    roles?: string[];
    email?: string;
  };
}
