-- TrustMove — authenticated email-change workflow support (NON-DESTRUCTIVE)
-- =====================================================================
-- The email-change flow (POST /auth/email-change/request|verify) verifies a
-- 6-digit OTP sent to the NEW address, then atomically swaps users.email.
--
-- This migration:
--   1. Adds `pending_email` / `pending_email_requested_at` so GET /users/me
--      can expose the pending verification state and so verify can bind the
--      OTP challenge to exactly one target address (last request wins).
--   2. Creates a partial UNIQUE index on active users' LOWERCASED email ONLY
--      when no duplicates exist — mirroring migration 013 (phone). Email
--      uniqueness was previously enforced only in application code, leaving
--      a race window between the duplicate check and the UPDATE. If
--      duplicate active emails exist the index is skipped safely (run the
--      duplicate check first and resolve them, then re-run).
--
-- No existing data is modified. Rollback at the bottom.

-- 1) Pending email-change state.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS pending_email text,
  ADD COLUMN IF NOT EXISTS pending_email_requested_at timestamptz;

COMMENT ON COLUMN public.users.pending_email IS
  'Email address awaiting OTP verification for an authenticated email change. Cleared on success or when a new request overwrites it.';
COMMENT ON COLUMN public.users.pending_email_requested_at IS
  'Timestamp of the latest email-change request (drives resend UX).';

-- 2) Duplicate detection helper (informational, mirrors 013).
CREATE OR REPLACE FUNCTION public.trustmove_find_duplicate_emails()
RETURNS TABLE (email text, occurrences bigint)
LANGUAGE sql
AS $$
  SELECT lower(u.email) AS email, COUNT(*) AS occurrences
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND u.email IS NOT NULL
    AND u.email <> ''
  GROUP BY lower(u.email)
  HAVING COUNT(*) > 1
  ORDER BY occurrences DESC;
$$;

COMMENT ON FUNCTION public.trustmove_find_duplicate_emails() IS
  'Returns active users emails shared by more than one account (case-insensitive; run before enabling the unique index).';

-- 3) Partial unique index on case-insensitive email for active users,
--    created only when the data is already clean.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.users
    WHERE deleted_at IS NULL
      AND email IS NOT NULL
      AND email <> ''
    GROUP BY lower(email)
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS users_active_email_key
      ON public.users (lower(email))
      WHERE deleted_at IS NULL AND email IS NOT NULL AND email <> '';
    RAISE NOTICE 'users_active_email_key unique index created (no duplicate active emails).';
  ELSE
    RAISE NOTICE 'Duplicate active emails detected; unique index NOT created. Resolve duplicates and re-run.';
  END IF;
END $$;

-- ROLLBACK (manual):
--   DROP INDEX IF EXISTS public.users_active_email_key;
--   DROP FUNCTION IF EXISTS public.trustmove_find_duplicate_emails();
--   ALTER TABLE public.users DROP COLUMN IF EXISTS pending_email_requested_at;
--   ALTER TABLE public.users DROP COLUMN IF EXISTS pending_email;
