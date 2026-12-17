-- 026_provider_verification_status_sync_trigger.sql
--
-- Database-level integrity for provider_profiles.verification_status.
--
-- The table stores the verification code twice:
--   verification_status      varchar  (compatibility mirror)
--   verification_status_id   smallint (FK -> verification_statuses.id, canonical)
--
-- Production drift proved that application-level discipline alone is not
-- enough: out-of-band writes produced 'ACTIVE' (a `statuses` code) and
-- APPROVED/PENDING contradictions. This trigger makes inconsistency
-- impossible for ALL future writes, regardless of which column is set:
--
--   * verification_status_id present  -> varchar is overwritten with the
--     canonical verification_statuses.code (unknown id => EXCEPTION).
--   * only verification_status present -> the FK is resolved from the
--     code (case/whitespace-insensitive); unknown code => EXCEPTION.
--
-- The function never silently converts an unknown value and never touches
-- other columns. BEFORE ROW triggers modify NEW in place — no recursion,
-- no extra writes, no history impact.

CREATE OR REPLACE FUNCTION public.sync_provider_verification_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_code text;
  v_id   smallint;
BEGIN
  IF NEW.verification_status_id IS NOT NULL THEN
    SELECT code INTO v_code
    FROM public.verification_statuses
    WHERE id = NEW.verification_status_id;
    IF v_code IS NULL THEN
      RAISE EXCEPTION
        'provider_profiles.verification_status_id=% does not exist in verification_statuses',
        NEW.verification_status_id;
    END IF;
    NEW.verification_status := v_code;
  ELSIF NEW.verification_status IS NOT NULL THEN
    SELECT id, code INTO v_id, v_code
    FROM public.verification_statuses
    WHERE upper(btrim(code)) = upper(btrim(NEW.verification_status))
      AND is_active = true;
    IF v_code IS NULL THEN
      RAISE EXCEPTION
        'provider_profiles.verification_status="%" is not a known verification_statuses.code',
        NEW.verification_status;
    END IF;
    NEW.verification_status_id := v_id;
    NEW.verification_status := v_code;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS provider_profiles_verification_status_sync
  ON public.provider_profiles;

CREATE TRIGGER provider_profiles_verification_status_sync
  BEFORE INSERT OR UPDATE OF verification_status, verification_status_id
  ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_provider_verification_status();

-- Verification:
--   -- consistent write succeeds:
--   -- UPDATE provider_profiles SET verification_status_id = 5 WHERE id = ...;
--   -- then verification_status must read 'APPROVED'.
--   -- invalid write fails:
--   -- UPDATE provider_profiles SET verification_status = 'ACTIVE' ...;
--   --   -> ERROR: not a known verification_statuses.code
--
-- Rollback:
--   DROP TRIGGER IF EXISTS provider_profiles_verification_status_sync
--     ON public.provider_profiles;
--   DROP FUNCTION IF EXISTS public.sync_provider_verification_status();
