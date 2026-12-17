import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Official TrustMove logo bundled with the backend (src/assets/logo.jpeg,
 * copied to dist/assets by the nest-cli `assets` compiler option).
 *
 * Email clients cannot read local files, so the logo is embedded in every
 * outgoing email as an inline CID attachment (see EmailService) and the HTML
 * references it as `cid:<EMAIL_LOGO_CID>`. The CID equals the attachment
 * `name`, which is how Brevo binds inline images.
 */
export const EMAIL_LOGO_CID = 'trustmove-logo.jpeg';
export const EMAIL_LOGO_CONTENT_TYPE = 'image/jpeg';

// src/modules/email -> ../../assets resolves to src/assets in dev/test and
// dist/assets in the compiled build.
const MODULE_RELATIVE = new URL('../../assets/logo.jpeg', import.meta.url);

const CANDIDATES = [
  MODULE_RELATIVE,
  resolve(process.cwd(), 'src/assets/logo.jpeg'),
  resolve(process.cwd(), 'dist/assets/logo.jpeg'),
];

let cached: Buffer | null | undefined;

/** Returns the logo bytes, or null when the asset cannot be read. */
export function loadEmailLogo(): Buffer | null {
  if (cached !== undefined) return cached;
  for (const candidate of CANDIDATES) {
    try {
      const path =
        candidate instanceof URL ? candidate : resolve(candidate as string);
      if (existsSync(path)) {
        cached = readFileSync(path);
        return cached;
      }
    } catch {
      // try next candidate
    }
  }
  cached = null;
  return cached;
}
