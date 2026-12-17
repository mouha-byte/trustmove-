-- TrustMove Migration 014: Unified Document Management Architecture
-- Creates the unified `documents` table that consolidates:
--   - documents (independent uploads)
--   - request_documents (request-scoped)
--   - provider_documents (professional verification)
--   - offer_documents (offer attachments)
--   - execution file documents (future use)
--
-- Existing tables are NOT dropped; they remain for backward compatibility
-- and will be migrated in a separate step.

-- ============================================
-- DOCUMENT TYPES REFERENCE (ensure it exists)
-- ============================================
CREATE TABLE IF NOT EXISTS public.document_types (
    id SMALLSERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    applies_to TEXT[] NOT NULL DEFAULT '{}',  -- ['independent','request','provider','offer','execution']
    required_for TEXT,                         -- 'transit' | 'transport' | null
    name_i18n JSONB NOT NULL DEFAULT '{}',
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_types_code_idx ON public.document_types(code);
CREATE INDEX IF NOT EXISTS document_types_active_idx ON public.document_types(active);

-- ============================================
-- UNIFIED DOCUMENTS TABLE
-- ============================================
CREATE TABLE public.documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Owner (always required)
    uploaded_by UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,

    -- Document classification
    document_type_id SMALLINT REFERENCES public.document_types(id) ON DELETE SET NULL,

    -- Exactly ONE business context must be set (enforced by CHECK constraint)
    request_id UUID REFERENCES public.requests(id) ON DELETE CASCADE,
    provider_profile_id UUID REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
    offer_id UUID REFERENCES public.offers(id) ON DELETE CASCADE,
    execution_file_id UUID REFERENCES public.execution_files(id) ON DELETE CASCADE,

    -- File metadata
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    mime_type TEXT,
    file_size BIGINT,
    description TEXT,

    -- Verification workflow (for provider documents)
    verification_status TEXT CHECK (verification_status IN ('pending','approved','rejected','expired')),
    verification_reason TEXT,
    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,

    -- Timestamps
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- ============================================
    -- CONSTRAINT: Exactly one business context
    -- ============================================
    CONSTRAINT documents_one_context_chk CHECK (
        (request_id IS NOT NULL)::int +
        (provider_profile_id IS NOT NULL)::int +
        (offer_id IS NOT NULL)::int +
        (execution_file_id IS NOT NULL)::int
        = 1
    )
);

-- ============================================
-- INDEXES
-- ============================================
CREATE INDEX documents_uploaded_by_idx ON public.documents(uploaded_by);
CREATE INDEX documents_request_id_idx ON public.documents(request_id);
CREATE INDEX documents_provider_profile_id_idx ON public.documents(provider_profile_id);
CREATE INDEX documents_offer_id_idx ON public.documents(offer_id);
CREATE INDEX documents_execution_file_id_idx ON public.documents(execution_file_id);
CREATE INDEX documents_document_type_id_idx ON public.documents(document_type_id);
CREATE INDEX documents_verification_status_idx ON public.documents(verification_status);
CREATE INDEX documents_created_at_idx ON public.documents(created_at DESC);

-- Composite indexes for common query patterns
CREATE INDEX documents_request_uploaded_idx ON public.documents(request_id, uploaded_by);
CREATE INDEX documents_provider_uploaded_idx ON public.documents(provider_profile_id, uploaded_by);
CREATE INDEX documents_offer_uploaded_idx ON public.documents(offer_id, uploaded_by);

-- ============================================
-- TRIGGER: updated_at
-- ============================================
CREATE TRIGGER update_documents_updated_at
    BEFORE UPDATE ON public.documents
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- ============================================
-- ROW LEVEL SECURITY
-- ============================================
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- Service role (backend) has full access
CREATE POLICY "Service role full access to documents"
    ON public.documents
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- Users can view their own uploaded documents
CREATE POLICY "Users can view own documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (uploaded_by = auth.uid());

-- Users can upload documents (uploaded_by must be themselves)
CREATE POLICY "Users can upload documents"
    ON public.documents
    FOR INSERT
    TO authenticated
    WITH CHECK (uploaded_by = auth.uid());

-- Request documents: client who owns the request can view
CREATE POLICY "Request owners can view request documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        request_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.requests r
            WHERE r.id = public.documents.request_id
              AND r.client_id = auth.uid()
              AND r.deleted_at IS NULL
        )
    );

-- Request documents: provider whose offer was selected can view
CREATE POLICY "Selected provider can view request documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        request_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.requests r
            WHERE r.id = public.documents.request_id
              AND r.selected_offer_id IS NOT NULL
              AND EXISTS (
                  SELECT 1 FROM public.offers o
                  WHERE o.id = r.selected_offer_id
                    AND o.provider_profile_id IN (
                        SELECT id FROM public.provider_profiles WHERE user_id = auth.uid()
                    )
              )
        )
    );

-- Provider documents: provider profile owner can view
CREATE POLICY "Provider profile owners can view provider documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        provider_profile_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.provider_profiles pp
            WHERE pp.id = public.documents.provider_profile_id
              AND pp.user_id = auth.uid()
        )
    );

-- Provider documents: organization members can view
CREATE POLICY "Organization members can view provider documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        provider_profile_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.provider_profiles pp
            JOIN public.organization_member om ON om.organization_id = pp.organization_id
            WHERE pp.id = public.documents.provider_profile_id
              AND om.user_id = auth.uid()
              AND om.is_active = true
              AND om.joined_at IS NOT NULL
        )
    );

-- Offer documents: provider who made the offer can view
CREATE POLICY "Offer providers can view offer documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        offer_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.offers o
            WHERE o.id = public.documents.offer_id
              AND o.provider_profile_id IN (
                  SELECT id FROM public.provider_profiles WHERE user_id = auth.uid()
              )
        )
    );

-- Offer documents: request owner (client) can view
CREATE POLICY "Request owners can view offer documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        offer_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.offers o
            JOIN public.requests r ON r.id = o.request_id
            WHERE o.id = public.documents.offer_id
              AND r.client_id = auth.uid()
              AND r.deleted_at IS NULL
        )
    );

-- Execution file documents: participants can view
CREATE POLICY "Execution participants can view execution documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        execution_file_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM public.execution_files ef
            WHERE ef.id = public.documents.execution_file_id
              AND (
                  ef.client_id = auth.uid() OR
                  ef.provider_profile_id IN (
                      SELECT id FROM public.provider_profiles WHERE user_id = auth.uid()
                  )
              )
        )
    );

-- Admins (SUPER_ADMIN, RESPONSABLE_OPERATIONS) can view all
CREATE POLICY "Admins can view all documents"
    ON public.documents
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
              AND u.deleted_at IS NULL
              AND u.status = 'ACTIVE'
        )
    );

-- Admins can update verification fields
CREATE POLICY "Admins can update document verification"
    ON public.documents
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
              AND u.deleted_at IS NULL
              AND u.status = 'ACTIVE'
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
              AND u.deleted_at IS NULL
              AND u.status = 'ACTIVE'
        )
    );

-- Users can delete their own documents (with ownership checks in backend)
CREATE POLICY "Users can delete own documents"
    ON public.documents
    FOR DELETE
    TO authenticated
    USING (uploaded_by = auth.uid());

-- ============================================
-- GRANTS
-- ============================================
GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO authenticated;
GRANT ALL ON public.documents TO service_role;
GRANT USAGE ON SEQUENCE public.document_types_id_seq TO authenticated, service_role;

-- ============================================
-- SEED DOCUMENT TYPES (if not already present)
-- ============================================
INSERT INTO public.document_types (code, applies_to, required_for, name_i18n) VALUES
    ('commercial_register', ARRAY['provider'], 'transit',
     '{"fr": "Registre de commerce", "ar": "السجل التجاري", "en": "Commercial Register"}'),
    ('patente', ARRAY['provider'], 'transit',
     '{"fr": "Patente", "ar": "الباتنت", "en": "Patente"}'),
    ('commercial_invoice', ARRAY['independent','request','offer','execution'], 'transit',
     '{"fr": "Facture commerciale", "ar": "الفاتورة التجارية", "en": "Commercial Invoice"}'),
    ('transport_document', ARRAY['request','execution'], 'transit',
     '{"fr": "Document de transport", "ar": "وثيقة النقل", "en": "Transport Document"}'),
    ('insurance_document', ARRAY['request','execution'], 'transit',
     '{"fr": "Document d\'assurance", "ar": "وثيقة التأمين", "en": "Insurance Document"}'),
    ('customs_declaration', ARRAY['request','execution'], 'transit',
     '{"fr": "Déclaration en douane", "ar": "إقرار جمركي", "en": "Customs Declaration"}'),
    ('certificate_of_origin', ARRAY['request','execution'], 'transit',
     '{"fr": "Certificat d\'origine", "ar": "شهادة المنشأ", "en": "Certificate of Origin"}'),
    ('packing_list', ARRAY['request','execution'], 'transit',
     '{"fr": "Liste de colisage", "ar": "قائمة التعبئة", "en": "Packing List"}'),
    ('other', ARRAY['independent','request','provider','offer','execution'], NULL,
     '{"fr": "Autre", "ar": "أخرى", "en": "Other"}')
ON CONFLICT (code) DO NOTHING;

-- ============================================
-- COMMENTS
-- ============================================
COMMENT ON TABLE public.documents IS 'Unified document storage for all business contexts (independent, request, provider, offer, execution)';
COMMENT ON COLUMN public.documents.uploaded_by IS 'User who uploaded the document';
COMMENT ON COLUMN public.documents.document_type_id IS 'Reference to document_types for classification';
COMMENT ON COLUMN public.documents.request_id IS 'Link to request (request-scoped documents)';
COMMENT ON COLUMN public.documents.provider_profile_id IS 'Link to provider profile (professional verification documents)';
COMMENT ON COLUMN public.documents.offer_id IS 'Link to offer (offer attachments)';
COMMENT ON COLUMN public.documents.execution_file_id IS 'Link to execution file (execution documents)';
COMMENT ON COLUMN public.documents.verification_status IS 'Verification state for provider documents: pending, approved, rejected, expired';
COMMENT ON COLUMN public.documents.verification_reason IS 'Admin reason for approval/rejection';
COMMENT ON COLUMN public.documents.reviewed_by IS 'Admin who reviewed the document';
COMMENT ON COLUMN public.documents.reviewed_at IS 'Timestamp of review';

-- ============================================
-- ROLLBACK (for reference, not executed automatically)
-- ============================================
-- DROP TABLE IF EXISTS public.documents;
-- DROP TABLE IF EXISTS public.document_types;

-- ============================================
-- HELPER FUNCTIONS
-- ============================================
CREATE OR REPLACE FUNCTION public.is_organization_member(
    p_user_id UUID,
    p_organization_id UUID
)
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.organization_member om
        WHERE om.user_id = p_user_id
          AND om.organization_id = p_organization_id
          AND om.is_active = true
          AND om.joined_at IS NOT NULL
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.is_organization_member(UUID, UUID) TO service_role, authenticated;