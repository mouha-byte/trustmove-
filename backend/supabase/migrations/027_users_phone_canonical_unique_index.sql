-- 027_users_phone_canonical_unique_index.sql
--
-- Phone numbers are stored on public.users.phone (TEXT) verbatim as entered
-- at registration. Historically the same Tunisian number could be stored as
-- "93250946", "21693250946" or "+21693250946" — three different TEXT values
-- for ONE real number. The application now canonicalizes new writes to
-- "+216XXXXXXXX" (see AuthService.toCanonicalPhone) and resolves all formats
-- at lookup time (phoneCandidates), but the DATABASE has no guarantee:
-- users_active_phone_key (migration 013) is unique on the RAW text only, so
-- cross-format duplicates can still be inserted concurrently.
--
-- This migration adds a UNIQUE index on the CANONICAL phone form so the
-- database itself rejects cross-format duplicates for all future writes.
--
-- SAFETY:
--   * The function is IMMUTABLE and read-only — it never modifies data.
--   * A preflight counts canonical duplicates among active users. If any
--     exist the migration RAISEs an EXCEPTION and creates NOTHING — it never
--     deletes, merges or rewrites accounts. An operator must resolve the
--     reported duplicates manually, then re-run.
--   * The index is partial (active, non-empty phones) like 013.
--
-- Canonicalization mirrors AuthService.toCanonicalPhone exactly:
--   digits = phone stripped of non-digits
--   216 + 8 digits (11 total) -> '+216' || last 8
--   exactly 8 digits          -> '+216' || digits   (Tunisian local form)
--   otherwise                 -> '+' || digits

CREATE OR REPLACE FUNCTION public.users_canonical_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN d ~ '^216[0-9]{8}$' THEN '+216' || substr(d, 4)
    WHEN d ~ '^[0-9]{8}$'      THEN '+216' || d
    WHEN d <> ''               THEN '+' || d
    ELSE NULL
  END
  FROM (SELECT regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') AS d) s;
$$;

COMMENT ON FUNCTION public.users_canonical_phone(text) IS
  'Canonical E.164-style form of a phone for uniqueness checks. Mirrors AuthService.toCanonicalPhone. Read-only.';

-- Preflight: refuse to create the index while canonical duplicates exist.
DO $$
DECLARE
  dup_groups integer;
  dup_rows   integer;
BEGIN
  SELECT COUNT(*), COALESCE(SUM(c), 0)
    INTO dup_groups, dup_rows
    FROM (
      SELECT public.users_canonical_phone(phone) AS cp, COUNT(*) AS c
      FROM public.users
      WHERE deleted_at IS NULL
        AND phone IS NOT NULL
        AND phone <> ''
      GROUP BY 1
      HAVING COUNT(*) > 1
    ) d;

  IF dup_groups > 0 THEN
    RAISE EXCEPTION
      'users_canonical_phone duplicates detected: % canonical phone group(s) covering % active user row(s). Resolve duplicates manually (do NOT auto-merge), then re-run this migration.',
      dup_groups, dup_rows;
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS users_active_phone_canonical_key
    ON public.users ((public.users_canonical_phone(phone)))
    WHERE deleted_at IS NULL AND phone IS NOT NULL AND phone <> '';

  RAISE NOTICE 'users_active_phone_canonical_key created.';
END $$;

-- ROLLBACK (manual):
--   DROP INDEX IF EXISTS public.users_active_phone_canonical_key;
--   DROP FUNCTION IF EXISTS public.users_canonical_phone(text);
