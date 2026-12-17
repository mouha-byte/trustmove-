-- 023_super_admin_role_permissions.sql
--
-- Context: PermissionGuard resolves permissions DB-first and only falls back
-- to the static ROLE_PERMISSIONS map when role_permissions returns ZERO rows
-- across all of a user's roles. Verified against production: role_permissions
-- contained only 8 rows total —
--   SUPER_ADMIN:            admin:documents:verify, admin:providers:read,
--                           documents:validate, professional:approve,
--                           professional:reject
--   RESPONSABLE_OPERATIONS: admin:providers:read, professional:approve,
--                           professional:reject
--   CLIENT / TRANSITAIRE:   (no rows -> static fallback -> working)
--
-- Because SUPER_ADMIN and RESPONSABLE_OPERATIONS had non-empty but incomplete
-- grant sets, the static fallback was suppressed and both roles were missing
-- their read permissions -> HTTP 403 on GET /transits, GET /offers,
-- GET /payments (and most other endpoints).
--
-- This migration aligns role_permissions with the declared static policy
-- (src/common/guards/permission.guard.ts ROLE_PERMISSIONS) so the
-- DB-authoritative path produces the intended permissions for every role.
-- Codes are derived from the source code only; nothing is invented.
--
-- Safety:
--   * Idempotent: ON CONFLICT DO NOTHING on the (role, permission_code) PK.
--   * Non-destructive: INSERTs only; existing grants are preserved
--     (e.g. RO keeps professional:approve/reject, which are intentionally
--     DB-managed so they can be revoked without a redeploy).
--   * Only codes present in public.permissions are inserted (FK-safe);
--     missing codes are skipped rather than fabricated.

-- ---------- SUPER_ADMIN ----------
INSERT INTO public.role_permissions (role, permission_code)
SELECT 'SUPER_ADMIN', p.code
FROM public.permissions p
WHERE p.code IN (
  'auth:me',
  'users:read:own',
  'users:update:own',
  'users:read:all',
  'users:update:status',
  'users:update:roles',
  'users:suspend',
  'users:reactivate',
  'roles:manage',
  'settings:read',
  'settings:write',
  'audit-logs:read',
  'transits:read:all',
  'transits:monitor',
  'offers:read:all',
  'payments:read:all',
  'payments:confirm:local',
  'payments:reconcile',
  'payments:verify:gateway',
  'professional:approve',
  'professional:reject',
  'documents:validate',
  'admin:providers:read',
  'admin:documents:verify'
)
ON CONFLICT (role, permission_code) DO NOTHING;

-- ---------- RESPONSABLE_OPERATIONS ----------
-- Static policy set. professional:approve / professional:reject are
-- deliberately NOT listed here: they already exist in role_permissions and
-- stay DB-managed (revocable without redeploy).
INSERT INTO public.role_permissions (role, permission_code)
SELECT 'RESPONSABLE_OPERATIONS', p.code
FROM public.permissions p
WHERE p.code IN (
  'auth:me',
  'users:read:own',
  'users:update:own',
  'transits:read:operational',
  'transits:monitor',
  'payments:read:operational',
  'offers:read:operational',
  'admin:providers:read'
)
ON CONFLICT (role, permission_code) DO NOTHING;

-- ---------- CLIENT ----------
INSERT INTO public.role_permissions (role, permission_code)
SELECT 'CLIENT', p.code
FROM public.permissions p
WHERE p.code IN (
  'auth:register',
  'auth:login',
  'auth:refresh',
  'auth:logout',
  'auth:logout-all',
  'auth:forgot-password',
  'auth:reset-password',
  'auth:me',
  'users:read:own',
  'users:update:own',
  'transits:read:own',
  'transits:create',
  'offers:read:own',
  'offers:select:own',
  'payments:read:own',
  'notifications:read:own'
)
ON CONFLICT (role, permission_code) DO NOTHING;

-- ---------- TRANSITAIRE ----------
INSERT INTO public.role_permissions (role, permission_code)
SELECT 'TRANSITAIRE', p.code
FROM public.permissions p
WHERE p.code IN (
  'auth:register',
  'auth:login',
  'auth:refresh',
  'auth:logout',
  'auth:logout-all',
  'auth:forgot-password',
  'auth:reset-password',
  'auth:me',
  'users:read:own',
  'users:update:own',
  'professional:profile:complete',
  'professional:documents:submit',
  'professional:verification:read:own',
  'transits:read:compatible',
  'offers:create',
  'offers:manage:own',
  'offers:read:own',
  'payments:read:own',
  'notifications:read:own'
)
ON CONFLICT (role, permission_code) DO NOTHING;
