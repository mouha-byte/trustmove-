-- 025_seed_transitaire_document_requirements.sql
--
-- provider_document_requirements is the authoritative per-provider-type
-- source for mandatory verification documents. Production audit
-- (2026-11-30) showed the table EMPTY while the backend fell back to a
-- global rule (document_types.required_for = 'verification') that counted
-- THREE provider documents as mandatory for every provider type:
-- commercial_register, patente AND identity (Pièce d'identité).
--
-- Business rule V1: a TRANSITAIRE must provide exactly two mandatory
-- documents — Registre de commerce and Patente. identity and every other
-- document stay optional for TRANSITAIRE. Other provider types are NOT
-- configured here: an unconfigured type surfaces as a configuration
-- error (approval fails closed) rather than silently inheriting a
-- hardcoded requirement set.
--
-- All ids are resolved dynamically from codes — no hardcoded ids.
-- The migration FAILS if the expected codes do not exist.

DO $$
DECLARE
  v_type_id smallint;
  v_missing text;
BEGIN
  SELECT id INTO v_type_id
  FROM public.provider_types
  WHERE code = 'TRANSITAIRE' AND is_active = true;
  IF v_type_id IS NULL THEN
    RAISE EXCEPTION 'provider_types has no active TRANSITAIRE row';
  END IF;

  SELECT string_agg(code, ', ') INTO v_missing
  FROM (VALUES ('commercial_register'), ('patente')) AS v(code)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.document_types dt
    WHERE dt.code = v.code
      AND dt.active = true
      AND (dt.applies_to = 'provider' OR dt.applies_to = 'any'
           OR dt.applies_to::text LIKE '%provider%')
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'document_types missing or not provider-applicable: %', v_missing;
  END IF;
END $$;

-- Prevent duplicate (provider_type_id, document_type_id) pairs. The table
-- was empty in production at audit time; abort loudly if duplicates
-- somehow exist before creating the constraint.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.provider_document_requirements
    GROUP BY provider_type_id, document_type_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'provider_document_requirements contains duplicate (provider_type_id, document_type_id) pairs — resolve manually before applying unique index';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS provider_document_requirements_type_doc_key
  ON public.provider_document_requirements (provider_type_id, document_type_id);

INSERT INTO public.provider_document_requirements
  (provider_type_id, document_type_id, is_required, is_active,
   requires_expiry_date, display_order)
SELECT pt.id, dt.id, true, true, false, v.display_order
FROM public.provider_types pt
JOIN (VALUES
  ('commercial_register', 1),
  ('patente', 2)
) AS v(doc_code, display_order) ON true
JOIN public.document_types dt
  ON dt.code = v.doc_code
 AND dt.active = true
WHERE pt.code = 'TRANSITAIRE'
  AND pt.is_active = true
  AND NOT EXISTS (
    SELECT 1
    FROM public.provider_document_requirements r
    WHERE r.provider_type_id = pt.id
      AND r.document_type_id = dt.id
  );

-- Post-check: exactly two active mandatory TRANSITAIRE requirements.
DO $$
DECLARE
  v_count int;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM public.provider_document_requirements pdr
  JOIN public.provider_types pt ON pt.id = pdr.provider_type_id
  JOIN public.document_types dt ON dt.id = pdr.document_type_id
  WHERE pt.code = 'TRANSITAIRE'
    AND pdr.is_active = true
    AND pdr.is_required = true
    AND dt.code IN ('commercial_register', 'patente');
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'expected exactly 2 active mandatory TRANSITAIRE requirements, found %', v_count;
  END IF;
  RAISE NOTICE 'provider_document_requirements seeded: 2 mandatory TRANSITAIRE documents';
END $$;

-- Rollback:
--   DELETE FROM public.provider_document_requirements pdr
--   USING public.provider_types pt, public.document_types dt
--   WHERE pdr.provider_type_id = pt.id
--     AND pdr.document_type_id = dt.id
--     AND pt.code = 'TRANSITAIRE'
--     AND dt.code IN ('commercial_register', 'patente');
--   DROP INDEX IF EXISTS provider_document_requirements_type_doc_key;
