import { registerAs } from '@nestjs/config';

const DEVELOPMENT_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:4200',
  'http://localhost:4201',
  'http://localhost:5173',
  'http://localhost:8100',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:4200',
  'http://127.0.0.1:4201',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8100',
];

// Canonical production frontend origin(s). These are ALWAYS trusted in
// production so that a missing or misconfigured CORS_ORIGIN env var can never
// take the production frontend offline (a rejected preflight falls through to
// the router and returns 404, which the browser reports as a CORS failure).
// Additional origins can be supplied via CORS_ORIGIN (comma-separated).
const PRODUCTION_CORS_ORIGINS = [
  'https://trustmove-frontend.onrender.com',
  'https://frontend-rflb2i357-takwa5laffet-4839.vercel.app',
];

// Canonical TEST frontend origin(s). Trusted when APP_ENV=test, or when the
// service's own Render hostname (RENDER_EXTERNAL_HOSTNAME, auto-injected)
// matches TEST_SERVICE_HOSTNAMES below — that path keeps the test backend in
// production runtime mode (NODE_ENV/APP_ENV untouched) while still allowing
// the test frontend. The production service hostname is intentionally absent
// so production never trusts the test frontend.
const TEST_CORS_ORIGINS = ['https://frontend-web-test.onrender.com'];
const TEST_SERVICE_HOSTNAMES = new Set([
  'test-backend-trustmove.onrender.com',
]);

/**
 * Normalizes an origin for comparison: lowercases scheme/host, trims
 * whitespace, and strips any trailing slashes. The browser `Origin` header
 * never carries a trailing slash, so a configured origin with one would
 * otherwise never match.
 */
function normalizeOrigin(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, '');
}

function parseOriginList(raw: string): string[] {
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const normalized = normalizeOrigin(part);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      origins.push(normalized);
    }
  }
  return origins;
}

export const appConfig = registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  // Deployed commit SHA, surfaced by /api/health. Render injects
  // RENDER_GIT_COMMIT automatically; APP_VERSION can override it.
  version:
    process.env.APP_VERSION ??
    process.env.RENDER_GIT_COMMIT ??
    '1.0.0',
  // Effective deployment environment (APP_ENV wins over NODE_ENV). Surfaced
  // by /api/health so the running environment is externally verifiable.
  environment:
    process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? '',
  frontendUrl: process.env.FRONTEND_URL ?? '',
  adminUrl: process.env.ADMIN_URL ?? '',
  // Public HTTPS base URL of THIS backend (e.g. https://api.example.com).
  // Used to expose assets that must be reachable from outside — currently
  // the email logo at `${publicUrl}/api/assets/logo.jpeg`.
  publicUrl:
    process.env.PUBLIC_API_URL ??
    process.env.API_PUBLIC_URL ??
    process.env.RENDER_EXTERNAL_URL ??
    '',
}));

// WhatsApp consultation settings are business configuration stored in
// Supabase (whatsapp_settings + app_settings whatsapp_* keys), managed via
// the SUPER_ADMIN Réglages API. They are intentionally NOT read from env —
// see WhatsAppConfigService.

export const paymentConfig = registerAs('payment', () => {
  const env = process.env;
  const webhookSecrets: Record<string, string> = {};
  for (const key of Object.keys(env)) {
    const match = /^PAYMENT_WEBHOOK_SECRET_(.+)$/.exec(key);
    if (match) {
      webhookSecrets[match[1].toLowerCase()] = env[key] ?? '';
    }
  }
  return {
    commissionPercent: parseInt(env.TRUSTMOVE_COMMISSION_PERCENT ?? '10', 10),
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET ?? '',
    webhookSecrets,
  };
});

export const supabaseConfig = registerAs('supabase', () => ({
  url: process.env.SUPABASE_URL ?? process.env.SUPABASE_PROJECT_URL ?? '',
  anonKey: process.env.SUPABASE_ANON_KEY ?? '',
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  storageBucket: process.env.SUPABASE_STORAGE_BUCKET ?? 'provider-documents',
}));

export const authConfig = registerAs('auth', () => ({
  secret: process.env.JWT_SECRET ?? '',
  accessSecret: process.env.JWT_ACCESS_SECRET ?? process.env.JWT_SECRET ?? '',
  accessIssuer: process.env.JWT_ACCESS_ISSUER ?? 'trustmove',
  accessAudience: process.env.JWT_ACCESS_AUDIENCE ?? 'trustmove-api',
  accessExpiration:
    process.env.JWT_ACCESS_EXPIRATION ?? process.env.JWT_EXPIRATION ?? '15m',
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? process.env.JWT_SECRET ?? '',
  refreshExpiration: process.env.JWT_REFRESH_EXPIRATION ?? '30d',
  resetTokenExpiration: '15m',
  argon2MemoryCost: parseInt(process.env.ARGON2_MEMORY_COST ?? '65536', 10),
  argon2TimeCost: parseInt(process.env.ARGON2_TIME_COST ?? '3', 10),
  argon2Parallelism: parseInt(process.env.ARGON2_PARALLELISM ?? '4', 10),
}));

export const otpConfig = registerAs('otp', () => ({
  expirationMinutes: parseInt(process.env.OTP_EXPIRATION_MINUTES ?? '5', 10),
  maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS ?? '5', 10),
  resendCooldownSeconds: parseInt(
    process.env.OTP_RESEND_COOLDOWN_SECONDS ?? '60',
    10,
  ),
  maxRequestsPerHour: parseInt(
    process.env.OTP_MAX_REQUESTS_PER_HOUR ?? '10',
    10,
  ),
}));

export const rateLimitConfig = registerAs('rateLimit', () => ({
  authWindow: parseInt(process.env.AUTH_RATE_LIMIT_WINDOW ?? '60', 10),
  authMax: parseInt(process.env.AUTH_RATE_LIMIT_MAX ?? '10', 10),
}));

export const cookieConfig = registerAs('cookie', () => ({
  secure: process.env.COOKIE_SECURE === 'true',
  sameSite: (process.env.COOKIE_SAMESITE ?? 'lax') as 'lax' | 'strict' | 'none',
}));

export const corsConfig = registerAs('cors', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  // APP_ENV distinguishes deployments that share NODE_ENV=production (e.g.
  // the Render "test" service). It defaults to NODE_ENV when unset, so
  // existing production behavior is unchanged.
  const environment = process.env.APP_ENV ?? nodeEnv;
  const configured = parseOriginList((process.env.CORS_ORIGIN ?? '').trim());
  const hasWildcard = configured.includes('*');
  const strictEnvironment =
    nodeEnv === 'production' ||
    environment === 'production' ||
    environment === 'test';

  // Deployed environments must declare their trusted origins explicitly. The
  // canonical frontend origin(s) are always merged in so a missing or
  // misconfigured CORS_ORIGIN can never reject the real frontend's preflight.
  // Outside deployed environments, localhost defaults keep local frontends
  // working without requiring CORS_ORIGIN to be set.
  let origins: string[];
  if (environment === 'test') {
    origins = parseOriginList(
      [...TEST_CORS_ORIGINS, ...configured].join(','),
    );
  } else if (environment === 'production' || nodeEnv === 'production') {
    // Production-mode services additionally trust the test frontend when
    // they ARE the test backend (identified by Render's own hostname env
    // var). Existing origins are preserved — this only appends.
    const serviceHostname = (
      process.env.RENDER_EXTERNAL_HOSTNAME ?? ''
    )
      .trim()
      .toLowerCase();
    const testOrigins = TEST_SERVICE_HOSTNAMES.has(serviceHostname)
      ? TEST_CORS_ORIGINS
      : [];
    origins = parseOriginList(
      [...PRODUCTION_CORS_ORIGINS, ...testOrigins, ...configured].join(','),
    );
  } else {
    origins =
      configured.length > 0 ? configured : [...DEVELOPMENT_CORS_ORIGINS];
  }

  return {
    origins,
    environment,
    allowCredentials: process.env.CORS_ALLOW_CREDENTIALS !== 'false',
    allowWildcardWithCredentials: strictEnvironment && hasWildcard,
  };
});

export const requestIdConfig = registerAs('requestId', () => ({
  header: process.env.REQUEST_ID_HEADER ?? 'X-Request-ID',
  maxLength: parseInt(process.env.REQUEST_ID_MAX_LENGTH ?? '128', 10),
  enabled: process.env.REQUEST_ID_ENABLED !== 'false',
}));

export const httpLoggingConfig = registerAs('httpLogging', () => ({
  enabled: process.env.HTTP_LOGGING_ENABLED !== 'false',
}));

export const requestSizeConfig = registerAs('requestSize', () => ({
  jsonLimit: process.env.HTTP_JSON_BODY_LIMIT ?? '1mb',
  urlencodedLimit: process.env.HTTP_URLENCODED_BODY_LIMIT ?? '1mb',
  authJsonLimit: process.env.HTTP_AUTH_JSON_BODY_LIMIT ?? '100kb',
  authUrlencodedLimit: process.env.HTTP_AUTH_URLENCODED_BODY_LIMIT ?? '100kb',
}));

export const securityHeadersConfig = registerAs('securityHeaders', () => ({
  enabled: process.env.SECURITY_HEADERS_ENABLED !== 'false',
  hstsEnabled:
    process.env.SECURITY_HSTS_ENABLED ??
    (process.env.NODE_ENV === 'production' ? 'true' : 'false'),
}));

export const trustedProxyConfig = registerAs('trustedProxy', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  // Render (and most cloud platforms) sit behind a load balancer that sets
  // X-Forwarded-For. Default to trusting 1 hop in production so clientIp
  // reflects the real caller instead of the proxy's 127.0.0.1. Outside
  // production, default to trusting nothing (direct exposure).
  const raw = (
    process.env.TRUST_PROXY ?? (nodeEnv === 'production' ? '1' : 'false')
  )
    .trim()
    .toLowerCase();
  // TRUST_PROXY accepts:
  //  - 'true'  -> trust all proxies (only safe if the platform overwrites
  //               client-supplied forwarding headers, e.g. a single LB hop)
  //  - 'false' -> trust nothing (default, safe for direct exposure)
  //  - a number -> trust that many hops from the socket (e.g. '1' for a
  //               single reverse proxy such as Render's load balancer)
  //  - a comma-separated list of IPs/CIDRs -> trust only those proxies
  let value: boolean | number | string[] = false;
  if (raw === 'true') {
    value = true;
  } else if (raw !== 'false' && raw !== '') {
    if (/^\d+$/.test(raw)) {
      value = parseInt(raw, 10);
    } else {
      value = raw
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
    }
  }
  return {
    enabled: value !== false,
    value,
  };
});

export const clictopayConfig = registerAs('clictopay', () => ({
  apiUrl: process.env.CLICTOPAY_API_URL ?? '',
  userName: process.env.CLICTOPAY_USERNAME ?? '',
  password: process.env.CLICTOPAY_PASSWORD ?? '',
}));

export const konnectConfig = registerAs('konnect', () => ({
  apiBaseUrl: process.env.KONNECT_API_BASE_URL ?? '',
  apiKey: process.env.KONNECT_API_KEY ?? '',
  walletId: process.env.KONNECT_WALLET_ID ?? '',
  webhookSecret: process.env.KONNECT_WEBHOOK_SECRET ?? '',
  environment: process.env.KONNECT_ENVIRONMENT ?? 'test',
}));

export const oneSignalConfig = registerAs('onesignal', () => ({
  appId: process.env.ONESIGNAL_APP_ID ?? '',
  restApiKey: process.env.ONESIGNAL_REST_API_KEY ?? '',
}));

export const brevoConfig = registerAs('brevo', () => ({
  apiKey: process.env.BREVO_API_KEY ?? '',
  apiUrl: process.env.BREVO_API_URL ?? 'https://api.brevo.com/v3',
  senderEmail: process.env.BREVO_SENDER_EMAIL ?? '',
  senderName: process.env.BREVO_SENDER_NAME ?? 'TrustMove',
  replyToEmail: process.env.BREVO_REPLY_TO_EMAIL ?? '',
  webhookSecret: process.env.BREVO_WEBHOOK_SECRET ?? '',
  webhookAuthType: process.env.BREVO_WEBHOOK_AUTH_TYPE ?? 'hmac', // 'hmac', 'bearer', 'custom', 'auto', 'none'
  // OTP Configuration
  otpExpiryMinutes: parseInt(process.env.EMAIL_OTP_EXPIRY_MINUTES ?? '5', 10),
  otpLength: parseInt(process.env.EMAIL_OTP_LENGTH ?? '6', 10),
  otpMaxAttempts: parseInt(process.env.EMAIL_OTP_MAX_ATTEMPTS ?? '5', 10),
  otpResendCooldownSeconds: parseInt(
    process.env.EMAIL_OTP_RESEND_COOLDOWN_SECONDS ?? '60',
    10,
  ),
  otpMaxRequestsPerHour: parseInt(
    process.env.EMAIL_OTP_MAX_REQUESTS_PER_HOUR ?? '5',
    10,
  ),
  // Email Verification
  verificationTokenExpiryHours: parseInt(
    process.env.EMAIL_VERIFICATION_TOKEN_EXPIRY_HOURS ?? '24',
    10,
  ),
  // Password Reset
  resetTokenExpiryMinutes: parseInt(
    process.env.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES ?? '15',
    10,
  ),
  // Frontend URL
  frontendUrl: process.env.APP_FRONTEND_URL ?? '',
  // Public HTTPS URL of the TrustMove logo used in email headers.
  // Falls back to `${frontendUrl}/logo.jpg` when unset.
  logoUrl: process.env.EMAIL_LOGO_URL ?? '',
  // Email Security
  verificationRequired: process.env.EMAIL_VERIFICATION_REQUIRED === 'true',
  otpEnabled: process.env.EMAIL_OTP_ENABLED === 'true',
  deliveryEnabled: process.env.EMAIL_DELIVERY_ENABLED === 'true',
  defaultLanguage: process.env.EMAIL_DEFAULT_LANGUAGE ?? 'fr',
}));

// Smart request → provider matching / opportunity email notifications.
export const matchingConfig = registerAs('matching', () => ({
  // Maximum number of providers emailed per submitted request (top-scored
  // matches only). All eligible matches are still persisted.
  maxEmailRecipients: parseInt(
    process.env.MATCHING_MAX_EMAIL_RECIPIENTS ?? '50',
    10,
  ),
}));

// Canonical Redis configuration lives in ./redis.config.js (shared with
// RedisModule's ConfigModule.forFeature). Re-exported here so the global
// ConfigModule registers the exact same namespace shape.
export { redisConfig } from './redis.config.js';
