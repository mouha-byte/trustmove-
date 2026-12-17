-- 019_fix_account_deletion_schema_compatibility.sql
--
-- Corrective migration for public.delete_user_account(uuid).
--
-- WHY: migration 018 was applied to production, but the production database
-- does NOT match the migration chain — confirmed by error 42P01
--   relation "public.password_reset_tokens" does not exist
-- Migration 006 (password_reset_tokens) and 014 (user_documents) evidently
-- were never applied to the production project, and other auxiliary tables
-- may be missing as well. The 018 function body used unguarded references,
-- so the first missing relation aborted the whole transaction (safe, but
-- the deletion could never complete).
--
-- FIX: every statement that touches a non-core table is now guarded by an
-- explicit to_regclass() existence check. This is NOT blind error
-- suppression: a table that does not exist cannot contain the user's rows,
-- so skipping it is semantically exact — there is nothing to delete or
-- anonymize. Core identity tables (users) remain unguarded: if they are
-- missing the function MUST fail loudly. Any column-level drift still
-- raises a real SQL error and rolls back the transaction.
--
-- This migration is CREATE OR REPLACE: safe whether or not 018 was applied.
-- It preserves the exact backend contract:
--   supabase.rpc('delete_user_account', { p_user_id: <uuid> }) -> jsonb

CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_user          public.users%ROWTYPE;
  v_profile_id    uuid;
  v_old_email     text;
  v_status_id     smallint;
  v_deleted_req   uuid[] := '{}';
  v_has_offers    boolean;
  v_has_exec      boolean;
BEGIN
  -- Serialize concurrent deletions and verify the account is deletable.
  -- public.users is a CORE table: unguarded on purpose.
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;
  IF v_user.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_deleted';
  END IF;

  v_old_email := v_user.email;

  -- status_id is smallint; only override when the statuses lookup table
  -- exists and contains a DISABLED row.
  IF to_regclass('public.statuses') IS NOT NULL THEN
    SELECT id INTO v_status_id
      FROM public.statuses WHERE code = 'DISABLED' LIMIT 1;
  END IF;

  IF to_regclass('public.provider_profiles') IS NOT NULL THEN
    SELECT id INTO v_profile_id
      FROM public.provider_profiles WHERE user_id = p_user_id;
  END IF;

  -- ------------------------------------------------------------------
  -- 1. Identity: anonymize + permanently disable. The users ROW is kept so
  --    every foreign key in the schema stays valid; all personal fields
  --    are scrubbed and every auth path rejects the account.
  -- ------------------------------------------------------------------
  UPDATE public.users SET
    email                  = 'deleted-' || p_user_id::text || '@deleted.invalid',
    phone                  = 'deleted-' || p_user_id::text,
    password_hash          = '!deleted-' || gen_random_uuid()::text,
    first_name             = 'Deleted',
    last_name              = 'User',
    avatar_url             = NULL,
    date_of_birth          = NULL,
    status                 = 'DISABLED',
    status_id              = COALESCE(v_status_id, status_id),
    email_verified_at      = NULL,
    phone_verified_at      = NULL,
    last_login_at          = NULL,
    failed_logins          = 0,
    locked_until           = NULL,
    deleted_at             = now(),
    updated_at             = now()
  WHERE id = p_user_id;

  -- ------------------------------------------------------------------
  -- 2. Credentials & personal notification data (each guarded: a missing
  --    table cannot hold this user's rows).
  -- ------------------------------------------------------------------
  IF to_regclass('public.auth_sessions') IS NOT NULL THEN
    DELETE FROM public.auth_sessions WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.password_reset_tokens') IS NOT NULL THEN
    DELETE FROM public.password_reset_tokens
      WHERE user_id = p_user_id OR email = v_old_email;
  END IF;
  IF to_regclass('public.notifications') IS NOT NULL THEN
    DELETE FROM public.notifications WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.notification_preferences') IS NOT NULL THEN
    DELETE FROM public.notification_preferences WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.user_documents') IS NOT NULL THEN
    DELETE FROM public.user_documents WHERE uploaded_by = p_user_id;
  END IF;

  -- ------------------------------------------------------------------
  -- 3. Client profile.
  -- ------------------------------------------------------------------
  IF to_regclass('public.client_profiles') IS NOT NULL THEN
    DELETE FROM public.client_profiles WHERE user_id = p_user_id;
  END IF;

  -- Legacy organization membership (migration 007, quoted identifiers).
  IF to_regclass('public."OrganizationMember"') IS NOT NULL THEN
    DELETE FROM public."OrganizationMember" WHERE user_id = p_user_id;
  END IF;

  -- ------------------------------------------------------------------
  -- 4. Provider-owned configuration & documents. Commercial records that
  --    reference the profile are RETAINED.
  -- ------------------------------------------------------------------
  IF v_profile_id IS NOT NULL THEN
    IF to_regclass('public.provider_services') IS NOT NULL THEN
      DELETE FROM public.provider_services WHERE provider_profile_id = v_profile_id;
    END IF;
    IF to_regclass('public.professional_locations') IS NOT NULL THEN
      DELETE FROM public.professional_locations WHERE provider_profile_id = v_profile_id;
    END IF;
    IF to_regclass('public.provider_documents') IS NOT NULL THEN
      DELETE FROM public.provider_documents WHERE provider_profile_id = v_profile_id;
    END IF;

    UPDATE public.provider_profiles SET
      legal_name                = 'Deleted Provider',
      trade_name                = NULL,
      tax_identification_number = NULL,
      website                   = NULL,
      description               = NULL,
      contact_phone             = 'deleted',
      contact_email             = 'deleted@deleted.invalid',
      address                   = NULL,
      commercial_register_no    = NULL,
      patente_no                = NULL,
      verification_reason       = NULL,
      updated_at                = now()
    WHERE id = v_profile_id;

    -- Anonymize contact details embedded in this provider's offers; the
    -- offers themselves remain valid commercial records.
    IF to_regclass('public.offers') IS NOT NULL THEN
      UPDATE public.offers SET
        contact_name  = NULL,
        contact_phone = 'deleted',
        contact_email = 'deleted@deleted.invalid',
        updated_at    = now()
      WHERE provider_profile_id = v_profile_id;
    END IF;
  END IF;

  -- ------------------------------------------------------------------
  -- 5. Client requests with zero commercial activity are soft-deleted and
  --    scrubbed. A request counts as commercially active when an offers
  --    row OR an execution_files row references it. If either table is
  --    absent from this database it cannot contain references, so the
  --    corresponding check is skipped (not ignored).
  -- ------------------------------------------------------------------
  v_has_offers := to_regclass('public.offers') IS NOT NULL;
  v_has_exec   := to_regclass('public.execution_files') IS NOT NULL;

  IF to_regclass('public.requests') IS NOT NULL THEN
    IF v_has_offers AND v_has_exec THEN
      SELECT array_agg(r.id) INTO v_deleted_req
      FROM public.requests r
      WHERE r.client_id = p_user_id
        AND r.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.offers o           WHERE o.request_id = r.id)
        AND NOT EXISTS (SELECT 1 FROM public.execution_files ef WHERE ef.request_id = r.id);
    ELSIF v_has_offers THEN
      SELECT array_agg(r.id) INTO v_deleted_req
      FROM public.requests r
      WHERE r.client_id = p_user_id
        AND r.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.offers o WHERE o.request_id = r.id);
    ELSIF v_has_exec THEN
      SELECT array_agg(r.id) INTO v_deleted_req
      FROM public.requests r
      WHERE r.client_id = p_user_id
        AND r.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.execution_files ef WHERE ef.request_id = r.id);
    ELSE
      SELECT array_agg(r.id) INTO v_deleted_req
      FROM public.requests r
      WHERE r.client_id = p_user_id
        AND r.deleted_at IS NULL;
    END IF;

    IF v_deleted_req IS NOT NULL AND array_length(v_deleted_req, 1) > 0 THEN
      IF to_regclass('public.request_goods') IS NOT NULL THEN
        DELETE FROM public.request_goods WHERE request_id = ANY (v_deleted_req);
      END IF;
      IF to_regclass('public.request_documents') IS NOT NULL THEN
        DELETE FROM public.request_documents WHERE request_id = ANY (v_deleted_req);
      END IF;

      UPDATE public.requests SET
        goods_description      = '[deleted]',
        goods_category         = NULL,
        goods_quantity         = NULL,
        goods_unit             = NULL,
        goods_weight           = NULL,
        weight_unit            = NULL,
        goods_volume           = NULL,
        volume_unit            = NULL,
        commercial_value       = NULL,
        currency               = NULL,
        invoice_number         = NULL,
        invoice_date           = NULL,
        transport_mode         = NULL,
        expected_loading_date  = NULL,
        expected_delivery_date = NULL,
        special_requirements   = NULL,
        origin_address         = NULL,
        destination_address    = NULL,
        metadata               = '{}'::jsonb,
        submitted_at           = NULL,
        deleted_at             = now(),
        updated_at             = now()
      WHERE id = ANY (v_deleted_req);
    END IF;
  END IF;

  -- ------------------------------------------------------------------
  -- 6. Audit trail: keep action/entity/timestamp evidence, strip personal
  --    payloads and network identifiers for this user.
  -- ------------------------------------------------------------------
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    UPDATE public.audit_logs SET
      old_values = NULL,
      new_values = NULL,
      ip_address = NULL,
      user_agent = NULL
    WHERE user_id = p_user_id;

    INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, new_values)
    VALUES (NULL, 'ACCOUNT_DELETED', 'users', p_user_id::text,
            jsonb_build_object('provider_profile_id', v_profile_id,
                               'deleted_request_count',
                               COALESCE(array_length(v_deleted_req, 1), 0)));
  END IF;

  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'provider_profile_id', v_profile_id,
    'deleted_request_ids', COALESCE(to_jsonb(v_deleted_req), '[]'::jsonb)
  );
END;
$$;

-- Execution is restricted to the trusted backend role only.
REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_user_account(uuid) TO service_role;

-- Make the replaced function visible to PostgREST immediately.
NOTIFY pgrst, 'reload schema';
