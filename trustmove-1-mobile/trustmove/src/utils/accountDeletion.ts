/**
 * Pure helpers for the account-deletion OTP flow. No React Native imports so
 * the logic stays unit-testable in isolation.
 */

export const OTP_LENGTH = 6;
export const DEFAULT_RESEND_SECONDS = 60;

/** Keeps only digits and caps the code at OTP_LENGTH characters. */
export function sanitizeOtp(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

/** True only for a complete N-digit numeric code. */
export function isCompleteOtp(code: string): boolean {
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code);
}

export type DeletionErrorKind =
  | 'network'
  | 'unauthorized'
  | 'rate_limited'
  | 'invalid_otp'
  | 'expired_otp'
  | 'too_many_attempts'
  | 'generic';

const NETWORK_CODES = new Set([
  'offline', 'network', 'timeout', 'unreachable', 'dns', 'ssl', 'unknown',
]);

function errorCode(e: unknown): string | undefined {
  return typeof (e as { code?: unknown })?.code === 'string'
    ? (e as { code: string }).code
    : undefined;
}

function errorMessage(e: unknown): string {
  return typeof (e as { message?: unknown })?.message === 'string'
    ? (e as { message: string }).message
    : '';
}

/** Maps an OTP-request failure to a UI error kind. */
export function mapRequestError(e: unknown): DeletionErrorKind {
  const code = errorCode(e);
  if (code === 'rateLimited') return 'rate_limited';
  if (code === 'unauthorized' || code === 'invalidCredentials') return 'unauthorized';
  if (code && NETWORK_CODES.has(code)) return 'network';
  return 'generic';
}

/**
 * Maps an OTP-verify failure. The backend returns 401 for both invalid and
 * expired codes ('Code invalide ou expiré' / 'Code expiré') and 403 once the
 * attempt limit is hit — the ApiError message keeps the backend text, so we
 * distinguish expiry from a wrong code when it is present.
 */
export function mapVerifyError(e: unknown): DeletionErrorKind {
  const code = errorCode(e);
  if (code === 'rateLimited') return 'too_many_attempts';
  if (code === 'forbidden') return 'too_many_attempts';
  if (code === 'validation') return 'invalid_otp';
  if (code === 'unauthorized' || code === 'invalidCredentials') {
    return /expir/i.test(errorMessage(e)) ? 'expired_otp' : 'invalid_otp';
  }
  if (code === 'expired' || code === 'otp_expired') return 'expired_otp';
  if (code && NETWORK_CODES.has(code)) return 'network';
  return 'generic';
}

/** Parse "Veuillez attendre 42 secondes…" style cooldowns from 429 bodies. */
export function parseCooldownSeconds(message: string | undefined): number | null {
  if (!message) return null;
  const m = message.match(/(\d{1,4})\s*(?:seconde|second|s\b)/i);
  if (!m) return null;
  const n = parseInt(m[1] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Whole seconds left before another OTP may be requested. */
export function resendRemaining(sentAtMs: number, nowMs: number, cooldownMs: number): number {
  return Math.max(0, Math.ceil((sentAtMs + cooldownMs - nowMs) / 1000));
}
