-- 014_user_documents.sql
-- Dedicated table for INDEPENDENT user documents: files uploaded by a CLIENT
-- without an associated request (e.g. while filling the new-request form, before
-- the request exists). These are staged here and later copied into
-- request_documents when a request is created (see TransitsService.
-- attachIndependentDocuments).
--
-- This replaces the previous (non-existent) public.documents table that caused
-- PGRST205. It does NOT touch request_documents (request_id stays NOT NULL),
-- provider_documents or offer_documents.

CREATE TABLE IF NOT EXISTS public.user_documents (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  file_path   TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  file_size   INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_documents_uploaded_by_idx
  ON public.user_documents (uploaded_by);
CREATE INDEX IF NOT EXISTS user_documents_created_at_idx
  ON public.user_documents (created_at DESC);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- The NestJS backend is the only writer/reader and uses the service role key
-- (which bypasses RLS). Direct anon/authenticated access is denied by default;
-- if direct client access is ever enabled, an authenticated user may only touch
-- rows they uploaded (uploaded_by = auth.uid()).
-- ---------------------------------------------------------------------------
ALTER TABLE public.user_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access to user_documents"
  ON public.user_documents
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "Users can view own user_documents"
  ON public.user_documents
  FOR SELECT
  TO authenticated
  USING (uploaded_by = auth.uid());

CREATE POLICY "Users can insert own user_documents"
  ON public.user_documents
  FOR INSERT
  TO authenticated
  WITH CHECK (uploaded_by = auth.uid());

CREATE POLICY "Users can update own user_documents"
  ON public.user_documents
  FOR UPDATE
  TO authenticated
  USING (uploaded_by = auth.uid())
  WITH CHECK (uploaded_by = auth.uid());

CREATE POLICY "Users can delete own user_documents"
  ON public.user_documents
  FOR DELETE
  TO authenticated
  USING (uploaded_by = auth.uid());

CREATE POLICY "No anonymous access to user_documents"
  ON public.user_documents
  FOR ALL
  TO anon
  USING (false)
  WITH CHECK (false);