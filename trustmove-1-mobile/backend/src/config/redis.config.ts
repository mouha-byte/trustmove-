import { registerAs } from '@nestjs/config';

function parseRedisUrl(url?: string): Partial<{
  host: string;
  port: number;
  password: string;
  username: string;
  db: number;
  tlsEnabled: boolean;
}> {
  if (!url) return {};

  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const port = parsed.port
      ? parseInt(parsed.port, 10)
      : parsed.protocol === 'rediss:'
        ? 6380
        : 6379;
    const password = parsed.password || undefined;
    const username = parsed.username || undefined;
    const db = parsed.pathname ? parseInt(parsed.pathname.slice(1), 10) : 0;
    const tlsEnabled = parsed.protocol === 'rediss:';

    return { host, port, password, username, db, tlsEnabled };
  } catch {
    return {};
  }
}

export const redisConfig = registerAs('redis', () => {
  // Upstash Redis REST is the preferred transport: providing both
  // UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN enables Redis
  // automatically, no separate REDIS_ENABLED flag required.
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL ?? '';
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN ?? '';
  const hasUpstash = upstashUrl.length > 0 && upstashToken.length > 0;

  const urlConfig = parseRedisUrl(process.env.REDIS_URL);
  const redisUrlSet = Boolean(process.env.REDIS_URL);

  const provider: 'upstash' | 'tcp' = hasUpstash ? 'upstash' : 'tcp';
  const enabled =
    hasUpstash ||
    process.env.REDIS_ENABLED === 'true' ||
    (provider === 'tcp' && redisUrlSet);

  return {
    enabled,
    provider,
    upstashUrl: hasUpstash ? upstashUrl : undefined,
    upstashToken: hasUpstash ? upstashToken : undefined,
    host: urlConfig.host ?? process.env.REDIS_HOST ?? '127.0.0.1',
    port: urlConfig.port ?? parseInt(process.env.REDIS_PORT ?? '6379', 10),
    username: urlConfig.username ?? process.env.REDIS_USERNAME ?? undefined,
    password: urlConfig.password ?? process.env.REDIS_PASSWORD ?? undefined,
    db: urlConfig.db ?? parseInt(process.env.REDIS_DB ?? '0', 10),
    connectTimeout: parseInt(process.env.REDIS_CONNECT_TIMEOUT ?? '5000', 10),
    maxRetries: parseInt(process.env.REDIS_MAX_RETRIES ?? '5', 10),
    tlsEnabled:
      urlConfig.tlsEnabled ?? process.env.REDIS_TLS_ENABLED === 'true',
    // Password reset OTP settings
    passwordResetOtpTtlSeconds: parseInt(
      process.env.PASSWORD_RESET_OTP_TTL_SECONDS ?? '300',
      10,
    ),
    passwordResetMaxAttempts: parseInt(
      process.env.PASSWORD_RESET_MAX_ATTEMPTS ?? '5',
      10,
    ),
    passwordResetResendCooldownSeconds: parseInt(
      process.env.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS ?? '60',
      10,
    ),
    passwordResetRateLimitPerHour: parseInt(
      process.env.PASSWORD_RESET_RATE_LIMIT_PER_HOUR ?? '10',
      10,
    ),
    // Password reset auth token settings
    passwordResetAuthTokenTtlSeconds: parseInt(
      process.env.PASSWORD_RESET_AUTH_TOKEN_TTL_SECONDS ?? '600',
      10,
    ),
    // Server-side pepper for OTP hashing
    otpPepper: process.env.OTP_PEPPER ?? '',
  };
});
