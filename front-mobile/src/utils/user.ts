import type { PublicUser } from '../types';

const clean = (v?: string | null): string => (typeof v === 'string' ? v.trim() : '');

/** First non-empty trimmed string among the candidates, else null. */
export function firstText(...vals: Array<string | null | undefined>): string | null {
  for (const v of vals) {
    const s = clean(v);
    if (s) return s;
  }
  return null;
}

/** Collapses duplicated single-token names ("Takwa Takwa" → "Takwa"). */
export function dedupeName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => p.toLowerCase() === parts[0].toLowerCase())) {
    return parts[0];
  }
  return parts.join(' ');
}

/** Joins first/last name parts with trimming and duplicate collapse. */
export function joinNameParts(firstName?: string | null, lastName?: string | null): string {
  return dedupeName([clean(firstName), clean(lastName)].filter(Boolean).join(' '));
}

/**
 * CLIENT display name per the backend contract:
 * user.fullName → firstName + lastName → '' (never the email, never "null").
 */
export function resolveClientName(u: Pick<PublicUser, 'fullName' | 'firstName' | 'lastName'>): string {
  const full = clean(u.fullName);
  if (full) return dedupeName(full);
  return joinNameParts(u.firstName, u.lastName);
}
