import { createPublicKey } from 'node:crypto';
import jwt from 'jsonwebtoken';

/** Web OAuth client of the TrustMove Google project (public identifier, not a secret). */
export const GOOGLE_CLIENT_ID =
  '266033585629-tvpa5s649hppb0gttpcrck71eek72i9j.apps.googleusercontent.com';

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export interface GoogleIdentity {
  email: string;
  firstName: string;
  lastName: string;
}

/** Checks signature, audience, issuer, expiry and e-mail ownership. Null if any fails. */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity | null> {
  // The override exists for the local tests only; production always asks Google.
  const url =
    (process.env.NODE_ENV !== 'production' && process.env.GOOGLE_CERTS_URL) || CERTS_URL;
  try {
    const kid = jwt.decode(idToken, { complete: true })?.header.kid;
    const { keys } = (await (await fetch(url, { signal: AbortSignal.timeout(10_000) })).json()) as { keys: any[] };
    const jwk = keys.find((k) => k.kid === kid);
    if (!jwk) return null;
    const claims = jwt.verify(idToken, createPublicKey({ key: jwk, format: 'jwk' }), {
      algorithms: ['RS256'],
      audience: GOOGLE_CLIENT_ID,
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
    }) as any;
    if (!claims.email || claims.email_verified !== true) return null;
    return {
      email: String(claims.email).toLowerCase(),
      firstName: claims.given_name ?? '',
      lastName: claims.family_name ?? '',
    };
  } catch {
    return null;
  }
}
