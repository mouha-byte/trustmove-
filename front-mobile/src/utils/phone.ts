/**
 * Tunisia phone helpers. The backend stores `users.phone` verbatim after
 * stripping whitespace and validates `/^\+?[0-9]{7,15}$/` — it does NOT
 * normalize country codes, and login matches 8-digit / 216XXXXXXXX /
 * +216XXXXXXXX forms. We canonicalize to `216XXXXXXXX` (11 digits, no plus)
 * so every registration stores the same representation.
 */

const TN_NATIONAL_LENGTH = 8;
const TN_COUNTRY_CODE = '216';

/**
 * Normalize a Tunisian phone input to canonical `216XXXXXXXX` digits.
 * Accepts: 8-digit national, 216XXXXXXXX, +216XXXXXXXX, 00216XXXXXXXX,
 * with spaces/dashes/parentheses. Returns null when not a valid TN number.
 */
export function normalizeTunisiaPhone(raw: string): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (!s) return null;
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  if (!/^\d+$/.test(s)) return null;

  let national: string;
  if (s.length === TN_NATIONAL_LENGTH) {
    national = s;
  } else if (s.length === TN_COUNTRY_CODE.length + TN_NATIONAL_LENGTH && s.startsWith(TN_COUNTRY_CODE)) {
    national = s.slice(TN_COUNTRY_CODE.length);
  } else {
    return null;
  }
  return national.length === TN_NATIONAL_LENGTH ? TN_COUNTRY_CODE + national : null;
}

export function isValidTunisiaPhone(raw: string): boolean {
  return normalizeTunisiaPhone(raw) !== null;
}

/** Indicatifs proposés à l'inscription (drapeau + code). */
export const DIAL_CODES = [
  ['216', '🇹🇳'], ['213', '🇩🇿'], ['218', '🇱🇾'], ['212', '🇲🇦'], ['33', '🇫🇷'], ['39', '🇮🇹'], ['49', '🇩🇪'],
  ['32', '🇧🇪'], ['41', '🇨🇭'], ['34', '🇪🇸'], ['44', '🇬🇧'], ['1', '🇺🇸'], ['86', '🇨🇳'], ['90', '🇹🇷'],
  ['971', '🇦🇪'], ['974', '🇶🇦'], ['966', '🇸🇦'],
].map(([id, flag]) => ({ id, label: `${flag} +${id}` }));

/** Chiffres avec indicatif, sans « + » ; null si le numéro n'est pas valide. */
export function normalizePhone(code: string, raw: string): string | null {
  if (code === TN_COUNTRY_CODE) return normalizeTunisiaPhone(raw);
  if (!/^[\d\s\-().]+$/.test(raw)) return null;
  const national = raw.replace(/\D/g, '').replace(/^0+/, '');
  const full = code + national;
  return national.length >= 6 && full.length <= 15 ? full : null;
}
