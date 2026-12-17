-- Atomic sync of professional_locations for a provider profile.
--
-- Replaces the previous delete-then-insert sequence of PostgREST calls with a
-- single transaction so that:
--   * at most one is_primary row ever exists per provider_profile_id
--     (enforced by idx_professional_locations_one_primary),
--   * concurrent PATCH /users/me/provider-profile requests for the same
--     profile are serialized via an advisory lock,
--   * a failure cannot leave the table half-synced.
--
-- p_location_ids: the complete desired set of location_id values, in the
-- order returned by the application's location matching. The first element
-- becomes the primary location; every other row is non-primary.

CREATE OR REPLACE FUNCTION public.sync_provider_professional_locations(
  p_provider_profile_id uuid,
  p_location_ids integer[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_keep integer[];
BEGIN
  -- Serialize concurrent syncs for the same provider profile for the
  -- duration of this transaction.
  PERFORM pg_advisory_xact_lock(hashtext(p_provider_profile_id::text));

  v_keep := COALESCE(p_location_ids, '{}'::integer[]);

  -- Remove locations that are no longer selected.
  DELETE FROM public.professional_locations
  WHERE provider_profile_id = p_provider_profile_id
    AND NOT (location_id = ANY (v_keep));

  -- Insert newly selected locations as non-primary. DISTINCT guards against
  -- duplicate ids in the input array.
  INSERT INTO public.professional_locations
    (provider_profile_id, location_id, is_primary)
  SELECT p_provider_profile_id, loc_id, false
  FROM (SELECT DISTINCT unnest(v_keep) AS loc_id) AS wanted
  WHERE wanted.loc_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.professional_locations pl
      WHERE pl.provider_profile_id = p_provider_profile_id
        AND pl.location_id = wanted.loc_id
    );

  -- Exactly one primary: the row for the first requested location.
  -- Demote first, then promote — a single UPDATE flipping both values in
  -- one statement can transiently violate the unique partial index.
  -- When v_keep is empty the DELETE above already removed every row.
  IF array_length(v_keep, 1) > 0 THEN
    UPDATE public.professional_locations
    SET is_primary = false
    WHERE provider_profile_id = p_provider_profile_id
      AND is_primary;

    UPDATE public.professional_locations
    SET is_primary = true
    WHERE provider_profile_id = p_provider_profile_id
      AND location_id = v_keep[1];
  END IF;
END;
$$;
