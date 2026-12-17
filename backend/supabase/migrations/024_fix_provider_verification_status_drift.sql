-- 024_fix_provider_verification_status_drift.sql
--
-- provider_profiles.verification_status (varchar) is a compatibility mirror
-- of verification_statuses.code via verification_status_id (FK). Production
-- drift was verified on 2026-11-30:
--
--   * 2 rows: verification_status='ACTIVE' (a `statuses` code, NOT a
--     verification status) with verification_status_id -> APPROVED and a
--     recorded decided_at — these are genuinely approved providers whose
--     varchar was corrupted by an out-of-band write.
--   * 9 rows: verification_status='APPROVED' with
--     verification_status_id -> PENDING, decided_at NULL and NO
--     provider_verification_history rows. Evidence is insufficient to
--     decide which field reflects the real business decision: the FK says
--     PENDING (the registration default) while the varchar says APPROVED
--     (possibly a manual out-of-band approval). These rows are LEFT
--     UNCHANGED and reported for manual admin review — the application
--     now fails closed on inconsistent rows, so they are excluded from
--     eligibility until reconciled.
--
-- This migration therefore synchronizes ONLY rows where a verification
-- decision was actually recorded (decided_at/decided_by present), i.e.
-- rows whose FK-backed status is corroborated by decision metadata.
-- Unresolved rows are preserved untouched.
--
-- Idempotent: IS DISTINCT FROM makes re-runs no-ops. Transactional when
-- run inside a migration wrapper; safe to re-run.

DO $$
BEGIN
  -- Preflight: the canonical dictionary must exist and be complete.
  IF NOT EXISTS (SELECT 1 FROM public.verification_statuses WHERE code = 'PENDING' AND is_active)
     OR NOT EXISTS (SELECT 1 FROM public.verification_statuses WHERE code = 'APPROVED' AND is_active)
     OR NOT EXISTS (SELECT 1 FROM public.verification_statuses WHERE code = 'REJECTED' AND is_active) THEN
    RAISE EXCEPTION 'verification_statuses dictionary incomplete (PENDING/APPROVED/REJECTED required)';
  END IF;
END $$;

-- Corroborated drift: a decision timestamp/admin exists, so the FK is the
-- authoritative record of what was decided. Sync the varchar mirror.
UPDATE public.provider_profiles pp
SET verification_status = vs.code
FROM public.verification_statuses vs
WHERE pp.verification_status_id = vs.id
  AND pp.verification_status IS DISTINCT FROM vs.code
  AND (pp.decided_at IS NOT NULL OR pp.decided_by IS NOT NULL);

-- Post-check: report what remains inconsistent (expected: the
-- undecided APPROVED/PENDING rows awaiting manual review).
DO $$
DECLARE
  remaining int;
BEGIN
  SELECT COUNT(*) INTO remaining
  FROM public.provider_profiles pp
  JOIN public.verification_statuses vs ON vs.id = pp.verification_status_id
  WHERE UPPER(TRIM(pp.verification_status)) IS DISTINCT FROM UPPER(TRIM(vs.code));
  RAISE NOTICE 'provider_profiles still inconsistent after 024: % row(s) — manual review required', remaining;
END $$;

-- Verification queries for the operator (run manually after applying):
--   SELECT COUNT(*) FILTER (WHERE UPPER(TRIM(pp.verification_status))
--     IS DISTINCT FROM UPPER(TRIM(vs.code))) AS inconsistent
--   FROM public.provider_profiles pp
--   JOIN public.verification_statuses vs ON vs.id = pp.verification_status_id;
--
-- Reconciliation report for manual review (decided_at IS NULL drift):
--   SELECT pp.id, pp.provider_type_id, pp.verification_status AS stored,
--          vs.code AS fk_status
--   FROM public.provider_profiles pp
--   JOIN public.verification_statuses vs ON vs.id = pp.verification_status_id
--   WHERE UPPER(TRIM(pp.verification_status)) IS DISTINCT FROM UPPER(TRIM(vs.code))
--     AND pp.decided_at IS NULL;
--
-- Rollback: the UPDATE only rewrites the varchar mirror from the FK; the
-- previous varchar values are preserved in the audit trail of this
-- migration's review. Rows intentionally left inconsistent cannot be
-- "rolled back" — they were never modified.
