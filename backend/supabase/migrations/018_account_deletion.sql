-- Account deletion: single-transaction, ownership-checked deletion/anonymization.
--
-- public.delete_user_account(p_user_id) performs the entire database-side
-- deletion atomically:
--   * locks the users row (serializes concurrent deletion attempts),
--   * anonymizes + disables the user (deleted_at, status DISABLED, scrubbed
--     PII, unusable password hash) so every auth path rejects the account,
--   * hard-deletes auth_sessions, password_reset_tokens, notifications,
--     notification_preferences, user_documents, client_profiles,
--   * for providers: deletes provider_services / professional_locations /
--     provider_documents rows and anonymizes provider_profiles + the contact
--     fields of that provider's offers (commercial records are retained),
--   * soft-deletes + scrubs the client's requests that have NO offers and NO
--     execution files (commercially inert drafts), deleting their
--     request_goods / request_documents rows,
--   * retains offers, execution files/stages, payments, financial records,
--     provider verification history, registration payments, request matches,
--     status history and customs estimates (legally/ commercially necessary),
--   * scrubs personal payloads (values, IP, user-agent) from the user's
--     audit_logs rows while preserving action/entity/timestamp evidence.
--
-- Storage object cleanup is NOT possible inside Postgres; the application
-- deletes storage objects before invoking this function.
--
-- Idempotent-safe: raises 'user_not_found' / 'already_deleted' instead of
-- silently succeeding twice.

CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_user          public.users%ROWTYPE;
  v_profile_id    uuid;
  v_old_email     text;
  v_deleted_req   uuid[] := '{}';
BEGIN
  -- Serialize concurrent deletions and verify the account is deletable.
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;
  IF v_user.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_deleted';
  END IF;

  v_old_email := v_user.email;
  SELECT id INTO v_profile_id
    FROM public.provider_profiles WHERE user_id = p_user_id;

  -- ------------------------------------------------------------------
  -- 1. Identity: anonymize + permanently disable (kills JWT access because
  --    JwtAuthGuard rejects deleted_at; kills login + refresh the same way).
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
    status_id              = COALESCE(
      (SELECT id FROM public.statuses WHERE code = 'DISABLED' LIMIT 1),
      status_id
    ),
    email_verified_at      = NULL,
    phone_verified_at      = NULL,
    last_login_at          = NULL,
    failed_logins          = 0,
    locked_until           = NULL,
    deleted_at             = now(),
    updated_at             = now()
  WHERE id = p_user_id;

  -- ------------------------------------------------------------------
  -- 2. Credentials & personal notification data.
  -- ------------------------------------------------------------------
  DELETE FROM public.auth_sessions            WHERE user_id = p_user_id;
  DELETE FROM public.password_reset_tokens    WHERE user_id = p_user_id OR email = v_old_email;
  DELETE FROM public.notifications            WHERE user_id = p_user_id;
  DELETE FROM public.notification_preferences WHERE user_id = p_user_id;
  DELETE FROM public.user_documents           WHERE uploaded_by = p_user_id;

  -- ------------------------------------------------------------------
  -- 3. Client profile (purely personal, no commercial dependents).
  -- ------------------------------------------------------------------
  DELETE FROM public.client_profiles WHERE user_id = p_user_id;

  -- Legacy organization membership (migration 007 uses quoted identifiers).
  -- Guarded so this migration also applies to databases where that legacy
  -- schema was never created. Membership rows are personal associations;
  -- the organizations themselves are shared business data and are kept.
  IF to_regclass('public."OrganizationMember"') IS NOT NULL THEN
    DELETE FROM public."OrganizationMember" WHERE user_id = p_user_id;
  END IF;

  -- ------------------------------------------------------------------
  -- 4. Provider-owned configuration & documents. Commercial records that
  --    reference the profile (offers, execution files, payments, matches,
  --    verification history, registration payments) are RETAINED.
  -- ------------------------------------------------------------------
  IF v_profile_id IS NOT NULL THEN
    DELETE FROM public.provider_services         WHERE provider_profile_id = v_profile_id;
    DELETE FROM public.professional_locations   WHERE provider_profile_id = v_profile_id;
    DELETE FROM public.provider_documents        WHERE provider_profile_id = v_profile_id;

    UPDATE public.provider_profiles SET
      legal_name                      = 'Deleted Provider',
      trade_name                      = NULL,
      tax_identification_number       = NULL,
      website                         = NULL,
      description                     = NULL,
      contact_phone                   = 'deleted',
      contact_email                   = 'deleted@deleted.invalid',
      address                         = NULL,
      commercial_register_no          = NULL,
      patente_no                      = NULL,
      verification_reason             = NULL,
      updated_at                      = now()
    WHERE id = v_profile_id;

    -- Anonymize the contact details embedded in this provider's offers;
    -- the offers themselves remain valid commercial records.
    UPDATE public.offers SET
      contact_name    = NULL,
      contact_phone   = 'deleted',
      contact_email   = 'deleted@deleted.invalid',
      updated_at      = now()
    WHERE provider_profile_id = v_profile_id;
  END IF;

  -- ------------------------------------------------------------------
  -- 5. Client requests with zero commercial activity (no offers, no
  --    execution file) are soft-deleted and scrubbed; their goods and
  --    document rows are removed. Requests with offers/execution/payments
  --    are retained untouched (the counterparty depends on them).
  -- ------------------------------------------------------------------
  SELECT array_agg(r.id) INTO v_deleted_req
  FROM public.requests r
  WHERE r.client_id = p_user_id
    AND r.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.offers o              WHERE o.request_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM public.execution_files ef    WHERE ef.request_id = r.id);

  IF v_deleted_req IS NOT NULL AND array_length(v_deleted_req, 1) > 0 THEN
    DELETE FROM public.request_goods
      WHERE request_id = ANY (v_deleted_req);
    DELETE FROM public.request_documents
      WHERE request_id = ANY (v_deleted_req);

    UPDATE public.requests SET
      goods_description     = '[deleted]',
      goods_category        = NULL,
      goods_quantity        = NULL,
      goods_unit            = NULL,
      goods_weight          = NULL,
      weight_unit           = NULL,
      goods_volume          = NULL,
      volume_unit           = NULL,
      commercial_value      = NULL,
      currency              = NULL,
      invoice_number        = NULL,
      invoice_date          = NULL,
      transport_mode        = NULL,
      expected_loading_date = NULL,
      expected_delivery_date= NULL,
      special_requirements  = NULL,
      origin_address        = NULL,
      destination_address   = NULL,
      metadata              = '{}'::jsonb,
      submitted_at          = NULL,
      deleted_at            = now(),
      updated_at            = now()
    WHERE id = ANY (v_deleted_req);
  END IF;

  -- ------------------------------------------------------------------
  -- 6. Audit trail: keep action/entity/timestamp evidence, strip personal
  --    payloads and network identifiers for this user.
  -- ------------------------------------------------------------------
  UPDATE public.audit_logs SET
    old_values   = NULL,
    new_values   = NULL,
    ip_address   = NULL,
    user_agent   = NULL
  WHERE user_id = p_user_id;

  -- Deletion audit entry (non-identifying actor).
  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, new_values)
  VALUES (NULL, 'ACCOUNT_DELETED', 'users', p_user_id::text,
          jsonb_build_object('provider_profile_id', v_profile_id,
                             'deleted_request_count', COALESCE(array_length(v_deleted_req, 1), 0)));

  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'provider_profile_id', v_profile_id,
    'deleted_request_ids', COALESCE(to_jsonb(v_deleted_req), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM PUBLIC;

-- The backend calls this RPC through the Supabase service-role client
-- (SupabaseService.admin). service_role bypasses RLS and holds table
-- privileges, so SECURITY INVOKER is correct and least-privilege: the
-- function is executable ONLY by service_role — never by anon or
-- authenticated API callers, who could otherwise delete arbitrary users.
GRANT EXECUTE ON FUNCTION public.delete_user_account(uuid) TO service_role;

-- Make the new function visible to PostgREST immediately.
NOTIFY pgrst, 'reload schema';
