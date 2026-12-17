/**
 * Allow-list of sensitive request/response field names that must never be
 * written to application logs. Matching is case-insensitive and a field is
 * considered sensitive if its name equals or contains one of these tokens.
 */
export const SENSITIVE_FIELD_TOKENS = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'apikey',
  'api_key',
  'api-key',
  'api_secret',
  'clientsecret',
  'client_secret',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'resettoken',
  'reset_token',
  'resetpasswordtoken',
  'reset_password_token',
  'accesstokensecret',
  'access_token_secret',
  'refreshtokensecret',
  'refresh_token_secret',
  'authorization',
  'cookie',
  'cookies',
  'set-cookie',
  'set_cookie',
  'sessionid',
  'session_id',
  'sessiontoken',
  'session_token',
  'token',
  'authtoken',
  'auth_token',
  'jwt',
  'bearer',
  'card',
  'cvv',
  'cvc',
  'pan',
  'number',
  'expiry',
  'expiresat',
  'otp',
  'code',
  'verificationcode',
  'verification_code',
  'confirmationtoken',
  'confirmation_token',
  'paymentsecret',
  'payment_secret',
  'clientsecret',
];

/**
 * Returns true when a field name is considered sensitive.
 */
export function isSensitiveField(key: string): boolean {
  const name = key.toLowerCase();
  return SENSITIVE_FIELD_TOKENS.some(
    (token) => name === token || name.includes(token),
  );
}

/**
 * The replacement value written in place of a sensitive field.
 */
export const REDACTED_VALUE = '[REDACTED]';

/**
 * Recursively redacts sensitive fields from an object. Arrays are traversed
 * element by element. Primitive values are returned unchanged.
 *
 * Objects whose keys are sensitive have their value replaced with
 * `[REDACTED]` without descending into the value (prevents logging token or
 * password payloads, including nested document content).
 */
export function redactSensitiveData(value: unknown): unknown {
  if (value === undefined || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item));
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveField(key)) {
        result[key] = REDACTED_VALUE;
      } else {
        result[key] = redactSensitiveData(val);
      }
    }
    return result;
  }
  return value;
}

/**
 * Redacts sensitive query parameters from a parsed query string.
 */
export function redactQuery(
  query: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!query) {
    return {};
  }
  return redactSensitiveData(query) as Record<string, unknown>;
}

/**
 * Redacts sensitive body fields from a parsed request body.
 */
export function redactBody(body: unknown): unknown {
  return redactSensitiveData(body);
}
