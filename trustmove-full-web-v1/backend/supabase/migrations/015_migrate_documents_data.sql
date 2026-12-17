-- TrustMove Migration 015: Migrate Existing Document Data to Unified Table
-- This migration copies data from legacy tables to the new unified documents table.
-- Run AFTER 014_unified_documents.sql
-- Existing tables are preserved for rollback compatibility.

-- ============================================
-- MIGRATE: documents (independent uploads) -> public.documents
-- ============================================
INSERT INTO public.documents (
    id,
    uploaded_by,
    document_type_id,
    request_id,
    file_name,
    file_path,
    mime_type,
    file_size,
    description,
    created_at,
    updated_at
)
SELECT
    d.id,
    d.uploaded_by,
    dt.id AS document_type_id,
    d.request_id,
    d.file_name,
    d.file_path,
    d.mime_type,
    d.file_size,
    d.description,
    d.created_at,
    d.updated_at
FROM public.documents d
LEFT JOIN public.document_types dt ON dt.code = d.description
WHERE NOT EXISTS (
    SELECT 1 FROM public.documents nd WHERE nd.id = d.id
)
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- MIGRATE: request_documents -> public.documents
-- ============================================
INSERT INTO public.documents (
    id,
    uploaded_by,
    document_type_id,
    request_id,
    file_name,
    file_path,
    mime_type,
    file_size,
    description,
    created_at,
    updated_at
)
SELECT
    rd.id,
    rd.uploaded_by,
    rd.document_type_id,
    rd.request_id,
    rd.file_name,
    rd.file_path,
    rd.mime_type,
    rd.file_size,
    rd.description,
    rd.created_at,
    rd.created_at AS updated_at
FROM public.request_documents rd
WHERE NOT EXISTS (
    SELECT 1 FROM public.documents nd WHERE nd.id = rd.id
)
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- MIGRATE: provider_documents -> public.documents
-- ============================================
INSERT INTO public.documents (
    id,
    uploaded_by,
    document_type_id,
    provider_profile_id,
    file_name,
    file_path,
    mime_type,
    file_size,
    description,
    verification_status,
    verification_reason,
    reviewed_by,
    reviewed_at,
    created_at,
    updated_at
)
SELECT
    pd.id,
    pp.user_id AS uploaded_by,
    pd.document_type_id,
    pd.provider_profile_id,
    pd.file_name,
    pd.file_path,
    pd.mime_type,
    pd.file_size,
    dt.code AS description,
    pd.verification_status,
    pd.verification_reason,
    pd.reviewed_by,
    pd.reviewed_at,
    pd.created_at,
    pd.updated_at
FROM public.provider_documents pd
JOIN public.provider_profiles pp ON pp.id = pd.provider_profile_id
LEFT JOIN public.document_types dt ON dt.id = pd.document_type_id
WHERE NOT EXISTS (
    SELECT 1 FROM public.documents nd WHERE nd.id = pd.id
)
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- MIGRATE: offer_documents -> public.documents
-- ============================================
INSERT INTO public.documents (
    id,
    uploaded_by,
    offer_id,
    file_name,
    file_path,
    mime_type,
    file_size,
    created_at,
    updated_at
)
SELECT
    od.id,
    o.provider_profile_id AS uploaded_by,  -- This needs to be resolved to user_id
    od.offer_id,
    od.file_name,
    od.file_path,
    od.mime_type,
    od.file_size,
    od.created_at,
    od.created_at AS updated_at
FROM public.offer_documents od
JOIN public.offers o ON o.id = od.offer_id
JOIN public.provider_profiles pp ON pp.id = o.provider_profile_id
WHERE NOT EXISTS (
    SELECT 1 FROM public.documents nd WHERE nd.id = od.id
)
ON CONFLICT (id) DO NOTHING;

-- Fix uploaded_by for offer_documents (resolve provider_profile -> user_id)
UPDATE public.documents d
SET uploaded_by = pp.user_id,
    updated_at = now()
FROM public.provider_profiles pp
WHERE d.offer_id IS NOT NULL
  AND d.uploaded_by = pp.id  -- was set to provider_profile_id above
  AND d.uploaded_by != pp.user_id;

-- ============================================
-- VERIFICATION: Count migrated rows
-- ============================================
DO $$
DECLARE
    v_docs_count INT;
    v_req_docs_count INT;
    v_prov_docs_count INT;
    v_offer_docs_count INT;
    v_total_count INT;
BEGIN
    SELECT COUNT(*) INTO v_docs_count FROM public.documents WHERE request_id IS NOT NULL AND provider_profile_id IS NULL AND offer_id IS NULL AND execution_file_id IS NULL;
    SELECT COUNT(*) INTO v_req_docs_count FROM public.documents WHERE request_id IS NOT NULL;
    SELECT COUNT(*) INTO v_prov_docs_count FROM public.documents WHERE provider_profile_id IS NOT NULL;
    SELECT COUNT(*) INTO v_offer_docs_count FROM public.documents WHERE offer_id IS NOT NULL;
    SELECT COUNT(*) INTO v_total_count FROM public.documents;

    RAISE NOTICE 'Migration summary:';
    RAISE NOTICE '  Independent documents: %', v_docs_count;
    RAISE NOTICE '  Request documents: %', v_req_docs_count;
    RAISE NOTICE '  Provider documents: %', v_prov_docs_count;
    RAISE NOTICE '  Offer documents: %', v_offer_docs_count;
    RAISE NOTICE '  Total in unified table: %', v_total_count;
END $$;

-- ============================================
-- ROLLBACK (for reference)
-- ============================================
-- DELETE FROM public.documents WHERE id IN (SELECT id FROM public.documents_old);
-- DROP TABLE IF EXISTS public.documents_old;