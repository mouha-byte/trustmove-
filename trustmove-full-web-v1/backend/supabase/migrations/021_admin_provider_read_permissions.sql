-- TrustMove — admin provider read permissions (IDEMPOTENT, NON-DESTRUCTIVE)
-- =====================================================================
-- Fixes 403 Forbidden on the admin provider review APIs:
--
--   GET /api/admin/providers/verification
--   GET /api/admin/providers/:providerId/documents
--   GET /api/admin/providers/:providerId/document-requirements
--   GET /api/admin/providers/:providerId/documents/:documentId[/preview|/download]
--
-- Root cause: the routes required write-scoped permission codes
-- (professional:approve / professional:reject / documents:validate) and the
-- controller class restricted roles to SUPER_ADMIN only, so
-- RESPONSABLE_OPERATIONS could never read provider documents even though
-- provider review is part of their operational mandate.
--
-- This migration:
--   1. Ensures the permission codes exist in public.permissions.
--   2. Grants the new READ-ONLY code `admin:providers:read` to
--      SUPER_ADMIN and RESPONSABLE_OPERATIONS.
--   3. Ensures `admin:documents:verify` (required by
--      PATCH /documents/:id/verify and GET /documents/verification/pending)
--      exists and is granted to SUPER_ADMIN.
--   4. Ensures SUPER_ADMIN keeps professional:approve / professional:reject
--      / documents:validate (insert-if-missing only — existing rows are
--      never modified or deleted).
--   5. Grants RESPONSABLE_OPERATIONS professional:approve /
--      professional:reject — this matches the ALREADY DECLARED route policy
--      (@Roles(SUPER_ADMIN, RESPONSABLE_OPERATIONS) on
--      POST /admin/providers/verification). Without these rows that
--      endpoint could never authorize RO. If RO must NOT decide provider
--      verifications, delete these two rows after applying:
--        DELETE FROM public.role_permissions
--        WHERE role='RESPONSABLE_OPERATIONS'
--          AND permission_code IN ('professional:approve','professional:reject');
--
-- Existing users need NO changes: PermissionGuard resolves permissions
-- from role_permissions at request time (request-scoped memo only).

-- 1) Permission catalog (insert-if-missing; descriptions are informational).
INSERT INTO public.permissions (code, description) VALUES
  ('admin:providers:read',
   'Read provider verification queue, provider documents and document requirements (admin read-only)'),
  ('admin:documents:verify',
   'Verify/reject provider documents and list pending document verifications (admin)'),
  ('professional:approve',
   'Approve provider verification / professional account decisions'),
  ('professional:reject',
   'Reject provider verification / professional account decisions'),
  ('documents:validate',
   'Validate provider account documents (account-level activation)')
ON CONFLICT (code) DO NOTHING;

-- 2) Read-only provider access for both admin roles.
INSERT INTO public.role_permissions (role, permission_code) VALUES
  ('SUPER_ADMIN', 'admin:providers:read'),
  ('RESPONSABLE_OPERATIONS', 'admin:providers:read')
ON CONFLICT (role, permission_code) DO NOTHING;

-- 3) Document verification stays restricted to SUPER_ADMIN.
INSERT INTO public.role_permissions (role, permission_code) VALUES
  ('SUPER_ADMIN', 'admin:documents:verify')
ON CONFLICT (role, permission_code) DO NOTHING;

-- 4) Preserve/ensure SUPER_ADMIN decision permissions.
INSERT INTO public.role_permissions (role, permission_code) VALUES
  ('SUPER_ADMIN', 'professional:approve'),
  ('SUPER_ADMIN', 'professional:reject'),
  ('SUPER_ADMIN', 'documents:validate')
ON CONFLICT (role, permission_code) DO NOTHING;

-- 5) Align DB with the already-declared RO decision policy
--    (see header comment for the opt-out DELETE statement).
INSERT INTO public.role_permissions (role, permission_code) VALUES
  ('RESPONSABLE_OPERATIONS', 'professional:approve'),
  ('RESPONSABLE_OPERATIONS', 'professional:reject')
ON CONFLICT (role, permission_code) DO NOTHING;

-- ROLLBACK (manual, only removes what this migration added):
--   DELETE FROM public.role_permissions
--   WHERE (role, permission_code) IN (
--     ('SUPER_ADMIN','admin:providers:read'),
--     ('RESPONSABLE_OPERATIONS','admin:providers:read'),
--     ('SUPER_ADMIN','admin:documents:verify'),
--     ('RESPONSABLE_OPERATIONS','professional:approve'),
--     ('RESPONSABLE_OPERATIONS','professional:reject')
--   );
--   -- permissions rows may stay; they are harmless catalog entries.
