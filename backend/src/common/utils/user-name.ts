import { USER_ROLES } from '../auth/roles.js';

export interface ResolvedUserName {
  firstName: string;
  lastName: string;
  fullName: string;
}

const clean = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : '';

/** "Takwa Laffet" → { firstName: 'Takwa', lastName: 'Laffet' }. */
export function splitFullName(fullName: string | null | undefined): {
  firstName: string;
  lastName: string;
} {
  const parts = clean(fullName).split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
}

/**
 * Centralized display-name resolution shared by auth responses, the JWT
 * guard's request.user and GET /users/me. Never derives a name from email.
 *
 * CLIENT priority:
 *   1. client_profiles.full_name
 *   2. users.first_name + users.last_name
 *   3. users.first_name alone
 *   4. users.last_name alone
 *   5. ''
 *
 * Other roles keep the existing provider convention (trade_name →
 * legal_name) with the users.first_name/last_name columns as fallback.
 */
export function resolveUserName(
  user: any,
  profile?: any | null,
): ResolvedUserName {
  const first = clean(user?.first_name);
  const last = clean(user?.last_name);

  let profileName = '';
  if (user?.role === USER_ROLES.CLIENT) {
    profileName = clean(profile?.full_name);
  } else {
    profileName = clean(profile?.trade_name) || clean(profile?.legal_name);
  }

  if (profileName) {
    const { firstName, lastName } = splitFullName(profileName);
    return { firstName, lastName, fullName: profileName };
  }

  const fullName = [first, last].filter(Boolean).join(' ');
  return { firstName: first, lastName: last, fullName };
}
