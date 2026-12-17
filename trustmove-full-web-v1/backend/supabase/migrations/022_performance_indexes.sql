-- 022_performance_indexes.sql
-- Secondary indexes for the hot PostgREST query patterns used by the NestJS
-- backend (SupabaseService.findMany/findOne + dedicated helpers).
--
-- Rationale: the live snake_case schema only has PRIMARY KEY / UNIQUE /
-- FOREIGN KEY constraints. Postgres does not index FK columns automatically,
-- so every filter below was previously a sequential scan + sort. All indexes
-- are additive and idempotent; none are CONCURRENTLY because Supabase
-- migrations run inside a transaction (tables are small enough that the
-- brief write lock is acceptable).
--
-- Query patterns covered:
--   GET /transits (client)   -> requests(client_id, request_type) + deleted_at IS NULL, ORDER created_at DESC
--   GET /transits (provider/admin) -> requests(request_type) + deleted_at IS NULL, ORDER created_at DESC
--   dashboard                 -> same requests filter + offers/execution_files by request_id IN (...)
--   GET /offers (client)      -> offers.request_id IN (...)
--   GET /offers (provider)    -> offers.provider_profile_id = ?
--   offer detail sub-resources-> offer_charges/inclusions/exclusions/documents.offer_id = ?
--   cron expirePendingOffers  -> offers.status = 'pending' AND expires_at < now()
--   dossier reads/transitions -> execution_stages.execution_file_id, ORDER sequence_number
--   stage history             -> execution_stage_history.execution_stage_id
--   payments list/detail      -> payments.client_id, payments.execution_file_id
--   payment transactions      -> payment_transactions.payment_id
--   GET /notifications        -> notifications.user_id ORDER created_at DESC (+ unread count user_id+is_read)
--   eligible providers        -> professional_locations.provider_profile_id IN (...)
--   provider matching         -> provider_services.provider_profile_id, provider_profiles.verification_status
--   provider document review  -> provider_documents.provider_profile_id (+verification_status)
--   request documents         -> request_documents.request_id / uploaded_by
--   sessions / status history -> auth_sessions.user_id, request_status_history.request_id,
--                               offer_selection_history.request_id

-- ---------- requests ----------
CREATE INDEX IF NOT EXISTS requests_client_type_created_idx
  ON public.requests (client_id, request_type, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS requests_type_created_idx
  ON public.requests (request_type, created_at DESC)
  WHERE deleted_at IS NULL;

-- ---------- offers ----------
CREATE INDEX IF NOT EXISTS offers_request_id_idx
  ON public.offers (request_id);

CREATE INDEX IF NOT EXISTS offers_provider_profile_id_idx
  ON public.offers (provider_profile_id);

CREATE INDEX IF NOT EXISTS offers_status_expires_idx
  ON public.offers (status, expires_at);

CREATE INDEX IF NOT EXISTS offer_charges_offer_id_idx
  ON public.offer_charges (offer_id);

CREATE INDEX IF NOT EXISTS offer_inclusions_offer_id_idx
  ON public.offer_inclusions (offer_id);

CREATE INDEX IF NOT EXISTS offer_exclusions_offer_id_idx
  ON public.offer_exclusions (offer_id);

CREATE INDEX IF NOT EXISTS offer_documents_offer_id_idx
  ON public.offer_documents (offer_id);

CREATE INDEX IF NOT EXISTS offer_selection_history_request_id_idx
  ON public.offer_selection_history (request_id);

-- ---------- execution ----------
-- execution_files.request_id / selected_offer_id are already UNIQUE.
CREATE INDEX IF NOT EXISTS execution_stages_file_sequence_idx
  ON public.execution_stages (execution_file_id, sequence_number);

CREATE INDEX IF NOT EXISTS execution_stage_history_stage_id_idx
  ON public.execution_stage_history (execution_stage_id);

-- ---------- payments ----------
CREATE INDEX IF NOT EXISTS payments_client_created_idx
  ON public.payments (client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS payments_execution_file_id_idx
  ON public.payments (execution_file_id);

CREATE INDEX IF NOT EXISTS payment_transactions_payment_id_idx
  ON public.payment_transactions (payment_id);

-- ---------- notifications ----------
CREATE INDEX IF NOT EXISTS notifications_user_read_created_idx
  ON public.notifications (user_id, is_read, created_at DESC);

-- ---------- documents ----------
CREATE INDEX IF NOT EXISTS request_documents_request_id_idx
  ON public.request_documents (request_id);

CREATE INDEX IF NOT EXISTS request_documents_uploaded_by_idx
  ON public.request_documents (uploaded_by);

CREATE INDEX IF NOT EXISTS provider_documents_profile_status_idx
  ON public.provider_documents (provider_profile_id, verification_status);

-- ---------- provider matching / locations ----------
CREATE INDEX IF NOT EXISTS professional_locations_provider_idx
  ON public.professional_locations (provider_profile_id);

CREATE INDEX IF NOT EXISTS professional_locations_location_idx
  ON public.professional_locations (location_id);

CREATE INDEX IF NOT EXISTS provider_profiles_verification_idx
  ON public.provider_profiles (verification_status)
  WHERE verification_status = 'APPROVED';

CREATE INDEX IF NOT EXISTS provider_services_profile_idx
  ON public.provider_services (provider_profile_id, is_active);

-- ---------- misc lookups ----------
CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx
  ON public.auth_sessions (user_id);

CREATE INDEX IF NOT EXISTS request_status_history_request_id_idx
  ON public.request_status_history (request_id);

CREATE INDEX IF NOT EXISTS request_provider_matches_profile_idx
  ON public.request_provider_matches (provider_profile_id);
