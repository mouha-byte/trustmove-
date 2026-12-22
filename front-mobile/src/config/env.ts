/**
 * Centralized app configuration.
 *
 * Values are hardcoded here — no `.env` file or environment variables are
 * required. EXPO_PUBLIC_API_URL can point a test build at a local backend. The API URL below is public (it ships inside the app bundle
 * either way), so there is no security benefit to externalizing it.
 */

export const ENV = {
  /** Base URL for every backend request (no trailing slash). */
  API_URL: process.env.EXPO_PUBLIC_API_URL ?? 'https://backend-trustmove.onrender.com/api',
  /** Informational only. */
  APP_ENV: 'production' as const,
} as const;
