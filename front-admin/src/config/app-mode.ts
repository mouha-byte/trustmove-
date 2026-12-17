/**
 * Application mode — distinguishes the two production deployments of this
 * admin console:
 *
 *   VITE_APP_MODE=public  → https://trustmove-frontend.onrender.com
 *   VITE_APP_MODE=admin   → https://tm-admin-<suffix>.onrender.com
 *
 * Both deployments serve the same admin-only build; the mode exists for
 * deployment clarity, environment validation and future divergence. It is
 * NOT a security boundary — authorization is enforced by the backend.
 */

export type AppMode = 'public' | 'admin';

const raw = import.meta.env.VITE_APP_MODE as string | undefined;

function resolveAppMode(): AppMode {
  if (raw === undefined || raw === '') return 'public';
  if (raw === 'public' || raw === 'admin') return raw;
  throw new Error(
    `Invalid VITE_APP_MODE="${raw}". Expected "public" or "admin".`,
  );
}

export const APP_MODE: AppMode = resolveAppMode();
