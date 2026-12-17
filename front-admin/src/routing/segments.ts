/**
 * Randomized URL segment support.
 *
 * Every application route is served as `<route-path>/<segment>` where the
 * segment is a random 6-10 char alphanumeric token containing at least one
 * uppercase letter, one lowercase letter and one digit. The token is cosmetic
 * URL obfuscation only — it is NOT an authentication or authorization
 * mechanism; all access control stays in the backend and route guards.
 *
 * Requiring all three character classes makes tokens unambiguous: every
 * static route name in this app is lowercase-alpha (or contains a dash), so a
 * trailing path segment can only be a token when it could not be a route.
 */

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** 6-10 chars, mixed case + digit — the strict form every generated token takes. */
const SEGMENT_RE = /^[A-Za-z0-9]{6,10}$/;

const hasAllClasses = (value: string): boolean =>
  /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);

/** True when `value` is a well-formed route segment (and cannot be a route name). */
export function isRouteSegment(value: string): boolean {
  return SEGMENT_RE.test(value) && hasAllClasses(value);
}

function randomSegment(): string {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) {
    throw new Error('crypto.getRandomValues is not available');
  }
  // Length is part of the randomness: 6-10 characters.
  const len = 6 + (c.getRandomValues(new Uint8Array(1))[0] % 5);
  const bytes = c.getRandomValues(new Uint8Array(len));
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * Splits a pathname into the real route path and an optional trailing
 * segment. `/admin/users/a8K92x` -> { basePath: '/admin/users', segment }.
 * Anything that is not a well-formed segment stays part of basePath, so
 * dynamic params (UUIDs contain dashes) and unknown paths are untouched.
 */
export function splitRouteSegment(pathname: string): {
  basePath: string;
  segment: string | null;
} {
  const idx = pathname.lastIndexOf('/');
  if (idx <= 0) return { basePath: pathname, segment: null };
  const last = pathname.slice(idx + 1);
  if (!isRouteSegment(last)) return { basePath: pathname, segment: null };
  return { basePath: pathname.slice(0, idx) || '/', segment: last };
}

// Per-tab registry: one stable segment per route path, collision-free.
// Module-level (not sessionStorage) because the URL itself carries the
// segment — refreshes and shared deep links keep working without it.
const segmentByPath = new Map<string, string>();
const usedSegments = new Set<string>();

/** Returns the stable segment for `basePath`, generating one on first use. */
export function ensureRouteSegment(basePath: string): string {
  const existing = segmentByPath.get(basePath);
  if (existing) return existing;
  let segment = randomSegment();
  while (usedSegments.has(segment) || !isRouteSegment(segment)) {
    segment = randomSegment();
  }
  usedSegments.add(segment);
  segmentByPath.set(basePath, segment);
  return segment;
}

/** Test hook: clears the per-tab registry. */
export function resetRouteSegments(): void {
  segmentByPath.clear();
  usedSegments.clear();
}
