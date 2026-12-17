/**
 * OTP helpers — pure functions shared by the OTP inputs (password reset,
 * password change, account deletion) and their tests. The backend is the
 * only authority on code validity; nothing here verifies or stores an OTP.
 */

export const OTP_LENGTH = 6;

/** Backend defaults (config otp.*): OTP_RESEND_COOLDOWN_SECONDS=60,
 *  OTP_EXPIRATION_MINUTES=5. Used only as UI hints — the API enforces the
 *  real limits and returns 429 when they are hit. */
export const DEFAULT_RESEND_SECONDS = 60;
export const OTP_EXPIRY_MINUTES = 5;

/** Keep only digits, capped at the OTP length (paste-safe). */
export function sanitizeOtp(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

export function isCompleteOtp(value: string): boolean {
  return /^\d{6}$/.test(value);
}

/** "ta***@gmail.com" — enough context to recognise the mailbox, never the
 *  full local part. Falls back to the raw email when it cannot be masked
 *  safely (defensive; registration emails are validated upstream). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${head}***@${domain}`;
}

/** Parse "Veuillez attendre 42 secondes…" style cooldown messages emitted by
 *  the backend's 429 responses. Returns null when no number is found. */
export function parseResendCooldownSeconds(message: string | undefined): number | null {
  if (!message) return null;
  const m = message.match(/(\d{1,4})\s*(?:seconde|second|s\b)/i);
  if (!m) return null;
  const n = parseInt(m[1] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** mm:ss label for the resend countdown. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}
