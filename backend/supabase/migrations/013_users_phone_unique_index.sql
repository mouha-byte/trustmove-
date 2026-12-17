-- TrustMove — safe uniqueness guard for login-by-phone (NON-DESTRUCTIVE)
-- =====================================================================
-- Login now accepts an email OR a phone number. Phone numbers are stored on
-- `public.users.phone` (TEXT NOT NULL) but currently have NO unique constraint,
-- so duplicate/ambiguous phones are possible and would make phone login
-- ambiguous.
--
-- This migration:
--   1. Reports any duplicate active phone numbers (does NOT modify data).
--   2. Creates a partial UNIQUE index on active users' phone ONLY when no
--      duplicates exist. If duplicates exist, it safely skips index creation
--      (so the migration never fails and never drops/overwrites data).
--
-- Data is preserved. No phone number is invented, changed, or removed.
-- Run the duplicate check (section 1) first and resolve duplicates manually
-- before re-running to enable the unique index.

-- 1) Detect duplicate active phone numbers (informational).
CREATE OR REPLACE FUNCTION public.trustmove_find_duplicate_phones()
RETURNS TABLE (phone text, occurrences bigint)
LANGUAGE sql
AS $$
  SELECT u.phone, COUNT(*) AS occurrences
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND u.phone IS NOT NULL
    AND u.phone <> ''
  GROUP BY u.phone
  HAVING COUNT(*) > 1
  ORDER BY occurrences DESC;
$$;

COMMENT ON FUNCTION public.trustmove_find_duplicate_phones() IS
  'Returns active users phone numbers shared by more than one account (run before enabling the unique index).';

-- 2) Create the partial unique index only when there are no duplicates.
--    Two concurrent active users must never share the same phone for login.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.users
    WHERE deleted_at IS NULL
      AND phone IS NOT NULL
      AND phone <> ''
    GROUP BY phone
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS users_active_phone_key
      ON public.users (phone)
      WHERE deleted_at IS NULL AND phone IS NOT NULL AND phone <> '';
    RAISE NOTICE 'users_active_phone_key unique index created (no duplicate active phones).';
  ELSE
    RAISE NOTICE 'Duplicate active phone numbers detected; unique index NOT created. Resolve duplicates and re-run.';
  END IF;
END $$;

-- ROLLBACK (manual):
--   DROP INDEX IF EXISTS public.users_active_phone_key;
--   DROP FUNCTION IF EXISTS public.trustmove_find_duplicate_phones();