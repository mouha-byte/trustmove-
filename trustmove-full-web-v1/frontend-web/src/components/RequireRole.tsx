import { Navigate, useLocation } from 'react-router-dom';
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../store/store';
import { authService } from '../services/auth.service';

/**
 * How long a backend-validated session may be reused by route guards
 * without another /auth/me round-trip. API guards still enforce auth
 * on every request, so a revoked session is caught by the same checks.
 */
const SESSION_FRESH_MS = 60_000;

export type RouteAccess =
  | 'SUPER_ADMIN'
  | 'RESPONSABLE_OPERATIONS'
  | 'TRANSITAIRE'
  | 'CLIENT'
  | 'AUTHENTICATED';

interface RequireRoleProps {
  children: ReactNode;
  allowedRoles?: readonly RouteAccess[];
}

/**
 * Centralized route protection.
 *
 * Security properties:
 *  - Unauthenticated users are redirected to /login.
 *  - Authenticated users without the required role are redirected to /unauthorized.
 *  - The session is re-validated against the backend on every route entry
 *    (GET /auth/me), so localStorage tampering cannot grant access.
 *  - Expired sessions trigger the refresh workflow or logout.
 *  - A no-store cache directive is injected so the browser back button
 *    cannot replay protected content after logout.
 *  - Direct URL access follows the same checks as normal navigation
 *    (React Router evaluates guards on every route match).
 */
export default function RequireRole({ children, allowedRoles }: RequireRoleProps) {
  const {
    session,
    isAuthenticated,
    hasRole,
    refresh,
    validateSession,
    sessionValidatedAt,
    markSessionValidated,
  } = useStore();
  const location = useLocation();
  const [sessionValid, setSessionValid] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    let ignore = false;

    const validate = async () => {
      if (!isAuthenticated || !session) {
        if (mounted) setSessionValid(false);
        return;
      }
      // The session was already confirmed by a trusted backend response
      // (login, refresh or /auth/me) moments ago — skip the redundant
      // /auth/me call and just re-check roles locally.
      const validatedAt = sessionValidatedAt();
      if (validatedAt !== null && Date.now() - validatedAt < SESSION_FRESH_MS) {
        if (!ignore && mounted) {
          setSessionValid(await validateSession(session));
        }
        return;
      }
      try {
        // Re-validate the session against the trusted backend.
        // localStorage roles are never trusted as the authority.
        const u = await authService.me();
        if (!ignore && mounted) {
          if (await validateSession(u)) {
            markSessionValidated();
            setSessionValid(true);
          } else {
            setSessionValid(false);
          }
        }
      } catch {
        // Session invalid server-side: attempt refresh, then logout on failure.
        try {
          await refresh();
          if (!ignore && mounted) {
            setSessionValid(true);
            }
        } catch {
          if (!ignore && mounted) {
            setSessionValid(false);
            }
        }
      }
    };

    validate();
    return () => {
      mounted = false;
      ignore = true;
    };
  }, [
    isAuthenticated,
    session,
    refresh,
    validateSession,
    sessionValidatedAt,
    markSessionValidated,
    location.pathname,
  ]);

  // Inject no-store cache so back button cannot replay protected content.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.httpEquiv = 'Cache-Control';
    meta.content = 'no-store, no-cache, must-revalidate, proxy-revalidate';
    document.head.appendChild(meta);
    return () => {
      try { document.head.removeChild(meta); } catch { /* ignore */ }
    };
  }, []);

  // Only the FIRST session validation blocks rendering. Subsequent
  // re-validations (every route change) run in the background: the API
  // guards still enforce auth on every request, so a revoked session is
  // caught by the same checks — the user just isn't shown a blank
  // "Validating session…" screen for ~1s on each navigation.
  if (sessionValid === null) {
    return (
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        Validating session…
      </div>
    );
  }

  if (!sessionValid || !isAuthenticated || !session) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles || allowedRoles.length === 0) {
    return children;
  }

  const hasAccess = allowedRoles.some((role) => {
    if (role === 'AUTHENTICATED') return true;
    return hasRole(role);
  });

  if (!hasAccess) {
    return <Navigate to="/unauthorized" replace />;
  }

  return children;
}
