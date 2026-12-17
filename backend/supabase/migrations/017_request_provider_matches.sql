-- Request → provider matching: dedupe + lookup support for
-- request_provider_matches (used by the smart matching/notification engine).
--
-- The table already exists in the schema. This migration only adds:
--   * a unique index on (request_id, provider_profile_id) so concurrent
--     matching runs cannot create duplicate matches for the same pair,
--   * a lookup index on request_id for per-request match reads.
--
-- Both statements are idempotent. If legacy duplicate rows exist the unique
-- index creation will fail — deduplicate manually before re-running.

CREATE UNIQUE INDEX IF NOT EXISTS request_provider_matches_request_provider_key
  ON public.request_provider_matches (request_id, provider_profile_id);

CREATE INDEX IF NOT EXISTS request_provider_matches_request_id_idx
  ON public.request_provider_matches (request_id);
