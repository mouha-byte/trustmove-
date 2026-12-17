import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { AuthUser } from '../services/auth.service';
import { authService } from '../services/auth.service';
import { getRefreshToken, resumeTokenRefreshTimer, setSessionExpiredHandler } from '../api/client';

export class AdminError extends Error {}

interface Store {
  session: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<boolean>;
  validateSession: (u?: AuthUser) => Promise<boolean>;
  isAuthenticated: () => boolean;
  hasRole: (role: string) => boolean;
  /** Timestamp (ms) of the last backend-validated session, or null. */
  sessionValidatedAt: () => number | null;
  /** Mark the current session as backend-validated right now. */
  markSessionValidated: () => void;
}

const Ctx = createContext<Store | null>(null);

/**
 * Session key used to detect back-button navigation after logout.
 * Set on logout; checked on app mount to force a fresh login.
 */
const LOGOUT_MARKER = 'tm_logged_out_at';

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  // Last time the session was confirmed by a trusted backend response
  // (login, refresh or /auth/me). Route guards use it to skip redundant
  // /auth/me calls — the backend still enforces auth on every API request.
  const validatedAtRef = React.useRef<number | null>(null);
  const markSessionValidated = useCallback(() => {
    validatedAtRef.current = Date.now();
  }, []);
  const sessionValidatedAt = useCallback(() => validatedAtRef.current, []);
  const clearValidatedAt = useCallback(() => {
    validatedAtRef.current = null;
  }, []);

  useEffect(() => {
    let mounted = true;
    setSessionExpiredHandler(() => {
      clearValidatedAt();
      if (mounted) setSession(null);
    });

    // If a logout marker exists (back button after logout), force login.
    const logoutMarker = localStorage.getItem(LOGOUT_MARKER);
    if (logoutMarker) {
      localStorage.removeItem(LOGOUT_MARKER);
      if (mounted) setLoading(false);
      return;
    }

    (async () => {
      try {
        if (authService.hasToken()) {
          resumeTokenRefreshTimer();
          const u = await authService.me();
          const roles = u.roles ?? [];
          // Roles are taken from the trusted backend response, never from
          // localStorage. Reject non-admin roles for this admin console.
          const allowed =
            roles.includes('SUPER_ADMIN') || roles.includes('RESPONSABLE_OPERATIONS');
          if (mounted) {
            if (allowed) {
              setSession(u);
              markSessionValidated();
            } else {
              authService.clear();
              clearValidatedAt();
              setSession(null);
            }
          }
        }
      } catch {
        if (mounted) {
          authService.clear();
          clearValidatedAt();
          setSession(null);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
      setSessionExpiredHandler(null);
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const tokens = await authService.login({ identifier: email, password });
    // Backend response is the source of truth for user identity and roles.
    setSession(tokens.user);
    markSessionValidated();
    return tokens.user;
  }, [markSessionValidated]);

  const logout = useCallback(async () => {
    const refreshToken = getRefreshToken() ?? '';
    // Clear the local session FIRST: the UI must never wait on the backend,
    // and with tokens already gone the background request cannot trigger
    // the 401 → refresh → retry chain nor restore a stale session.
    authService.clear();
    clearValidatedAt();
    // Set a marker so back-button navigation after logout forces re-login.
    try {
      localStorage.setItem(LOGOUT_MARKER, String(Date.now()));
    } catch { /* ignore */ }
    setSession(null);
    if (refreshToken) {
      // Best-effort server-side revocation; the endpoint is @Public and
      // reads the refresh token from the body, so no Bearer is needed.
      void authService.logout({ refreshToken }).catch(() => {});
    }
  }, [clearValidatedAt]);

  const refresh = useCallback(async () => {
    const tokens = await authService.refresh();
    if (tokens) {
      setSession(tokens.user);
      markSessionValidated();
      return true;
    }
    clearValidatedAt();
    setSession(null);
    return false;
  }, [markSessionValidated, clearValidatedAt]);

  /**
   * Explicitly validate the current session against the backend.
   * Used by route guards on every protected-route entry.
   */
  const validateSession = useCallback(async (validated?: AuthUser): Promise<boolean> => {
    if (!authService.hasToken()) return false;
    try {
      const u = validated ?? (await authService.me());
      // A supplied user object is only a role re-check, not a fresh
      // backend validation — only the /auth/me path bumps the timestamp.
      if (!validated) markSessionValidated();
      const roles = u.roles ?? [];
      const allowed =
        roles.includes('SUPER_ADMIN') || roles.includes('RESPONSABLE_OPERATIONS');
      if (allowed) {
        setSession(u);
        return true;
      }
      authService.clear();
      clearValidatedAt();
      setSession(null);
      return false;
    } catch {
      authService.clear();
      clearValidatedAt();
      setSession(null);
      return false;
    }
  }, [markSessionValidated, clearValidatedAt]);

  const isAuthenticated = useCallback(() => !!session, [session]);
  const hasRole = useCallback(
    (role: string) => !!session && session.roles.includes(role),
    [session],
  );

  const value = useMemo<Store>(
    () => ({
      session,
      loading,
      login,
      logout,
      refresh,
      validateSession,
      isAuthenticated,
      hasRole,
      sessionValidatedAt,
      markSessionValidated,
    }),
    [
      session,
      loading,
      login,
      logout,
      refresh,
      validateSession,
      isAuthenticated,
      hasRole,
      sessionValidatedAt,
      markSessionValidated,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore must be used inside StoreProvider');
  return v;
}
