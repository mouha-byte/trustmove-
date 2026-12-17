-- TrustMove V1.0 Scope Cleanup (NON-DESTRUCTIVE)
-- ==============================================
-- This migration does NOT drop any table or delete any data.
-- It only deactivates V2 (transport) reference/configuration rows and
-- documents V2-only estimation tables as deprecated. Everything here is
-- reversible by setting the flags back to true / removing the COMMENTs.
--
-- V2 code (transports module, customs estimation) has been removed from
-- the application; these rows are kept for historical data integrity.

-- 1) Deactivate the 'transport' kind (customs clearance is the only V1 kind)
UPDATE "kinds"
SET "is_active" = false
WHERE "code" = 'transport' AND "is_active" = true;

-- 2) Deactivate transport service types
UPDATE "service_types"
SET "active" = false
WHERE "kind" = 'transport' AND "active" = true;

-- 3) Deactivate transport inclusion items
UPDATE "inclusion_items"
SET "active" = false
WHERE "kind" = 'transport' AND "active" = true;

-- 4) Deactivate document types reserved for transport requests
UPDATE "document_types"
SET "active" = false
WHERE "required_for" = 'transport' AND "active" = true;

-- 5) Deactivate transport execution-stage templates (5-stage V2 flow)
UPDATE "execution_stage_templates"
SET "is_active" = false
WHERE "execution_type" = 'transport' AND "is_active" = true;

-- 6) Deactivate the TRANSPORTEUR provider type (V1 supports TRANSITAIRE only)
UPDATE "provider_types"
SET "is_active" = false
WHERE "code" = 'TRANSPORTEUR' AND "is_active" = true;

-- 7) Mark V2-only customs-estimation tables as deprecated (data preserved)
COMMENT ON TABLE "customs_estimates" IS 'V2-DEPRECATED: customs cost estimation removed in V1.0. Table and data preserved; do not use from application code.';
COMMENT ON TABLE "customs_estimate_lines" IS 'V2-DEPRECATED: customs cost estimation removed in V1.0. Table and data preserved; do not use from application code.';
COMMENT ON TABLE "customs_tariff_rules" IS 'V2-DEPRECATED: customs tariff engine removed in V1.0. Table and data preserved; do not use from application code.';

-- ROLLBACK (manual, if V2 is ever re-enabled):
--   UPDATE kinds SET is_active = true WHERE code = 'transport';
--   UPDATE service_types SET active = true WHERE kind = 'transport';
--   UPDATE inclusion_items SET active = true WHERE kind = 'transport';
--   UPDATE document_types SET active = true WHERE required_for = 'transport';
--   UPDATE execution_stage_templates SET is_active = true WHERE execution_type = 'transport';
--   UPDATE provider_types SET is_active = true WHERE code = 'TRANSPORTEUR';
--   COMMENT ON TABLE ... IS NULL;  (for the three estimation tables)
