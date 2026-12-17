-- TrustMove Migration 002: Supabase Auth alignment + integrations schema
-- - "User" becomes a profile table keyed by auth.users.id (passwords live in Supabase Auth)
-- - New tables: EmailLog, DeviceSubscription
-- - Payment: provider fields for Konnect
-- - Concurrency guard: one ACCEPTED offer per request
-- - RPC functions for multi-write transactions (PostgREST has no transactions)

-- ============================================
-- USER TABLE: align with Supabase Auth
-- ============================================
-- Passwords are managed by Supabase Auth (auth.users). The public."User" row
-- is a profile extension keyed by the same UUID.
ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_passwordHash_key";
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;

-- Link profile rows to Supabase Auth users (cascade delete)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'User_authId_fkey'
  ) THEN
    ALTER TABLE "User"
      ADD CONSTRAINT "User_authId_fkey"
      FOREIGN KEY ("id") REFERENCES auth.users("id") ON DELETE CASCADE;
  END IF;
END $$;

-- Profile fields required by the spec (address, photo)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "address" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT;

-- ============================================
-- EMAIL LOG (Brevo delivery tracking + outbox)
-- ============================================
CREATE TABLE IF NOT EXISTS "EmailLog" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID,
    "toEmail" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'fr',
    "subject" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "providerMessageId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "metadata" JSONB,
    "sentAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EmailLog_userId_idx" ON "EmailLog"("userId");
CREATE INDEX IF NOT EXISTS "EmailLog_status_idx" ON "EmailLog"("status");
CREATE INDEX IF NOT EXISTS "EmailLog_createdAt_idx" ON "EmailLog"("createdAt");

ALTER TABLE "EmailLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can manage email logs" ON "EmailLog"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- ============================================
-- DEVICE SUBSCRIPTIONS (OneSignal)
-- ============================================
CREATE TABLE IF NOT EXISTS "DeviceSubscription" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "playerId" TEXT,
    "onesignalId" TEXT,
    "platform" TEXT,
    "deviceLabel" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "DeviceSubscription_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DeviceSubscription_user_player_key"
    ON "DeviceSubscription"("userId", "playerId") WHERE "playerId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "DeviceSubscription_user_onesignal_key"
    ON "DeviceSubscription"("userId", "onesignalId") WHERE "onesignalId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "DeviceSubscription_userId_idx" ON "DeviceSubscription"("userId");
CREATE INDEX IF NOT EXISTS "DeviceSubscription_isActive_idx" ON "DeviceSubscription"("isActive");

ALTER TABLE "DeviceSubscription" ADD CONSTRAINT "DeviceSubscription_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;

ALTER TABLE "DeviceSubscription" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own device subscriptions" ON "DeviceSubscription"
    FOR ALL USING (auth.uid() = "userId")
    WITH CHECK (auth.uid() = "userId");
CREATE POLICY "Admins can view device subscriptions" ON "DeviceSubscription"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- ============================================
-- PAYMENT: provider fields (Konnect)
-- ============================================
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TND';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'generic';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "providerRef" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "paymentUrl" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_idempotencyKey_key"
    ON "Payment"("idempotencyKey") WHERE "idempotencyKey" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Payment_provider_idx" ON "Payment"("provider");
CREATE INDEX IF NOT EXISTS "Payment_providerRef_idx" ON "Payment"("providerRef");

-- ============================================
-- OFFER: DB-level guard — one ACCEPTED offer per request
-- ============================================
CREATE UNIQUE INDEX IF NOT EXISTS "Offer_one_accepted_per_request"
    ON "Offer"("requestType", "requestId") WHERE "status" = 'ACCEPTED';

-- ============================================
-- RPC: accept_offer (atomic offer selection + dossier creation)
-- Replaces the previous multi-step client-side transaction.
-- ============================================
CREATE OR REPLACE FUNCTION accept_offer(
    p_offer_id UUID,
    p_client_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_offer "Offer"%ROWTYPE;
    v_request_client UUID;
    v_dossier "ExecutionDossier"%ROWTYPE;
    v_reference TEXT;
    v_stage RECORD;
    v_stage_names TEXT[] := ARRAY[
        'TITRE','DECLARATION','AFFECTATION','VISITE',
        'DOSSIER_PROVISOIRE_OR_REJECTED','ADMIS_CONFORME','TRUSTMOVE_PAYMENT',
        'CUSTOMS_DUTIES_PAYMENT','TRAMPAGE_MAGASINAGE','MERCHANDISE_ON_DOCK',
        'MISSION_COMPLETED'
    ];
    v_i INT;
BEGIN
    -- Lock the offer row
    SELECT * INTO v_offer FROM "Offer" WHERE id = p_offer_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'OFFER_NOT_FOUND';
    END IF;

    -- Resolve request owner
    IF v_offer."requestType" = 'TRANSIT' THEN
        SELECT "clientId" INTO v_request_client FROM "Transit" WHERE id = v_offer."requestId";
    ELSE
        SELECT "clientId" INTO v_request_client FROM "Transport" WHERE id = v_offer."requestId";
    END IF;
    IF v_request_client IS NULL THEN
        RAISE EXCEPTION 'REQUEST_NOT_FOUND';
    END IF;
    IF v_request_client <> p_client_id THEN
        RAISE EXCEPTION 'NOT_REQUEST_OWNER';
    END IF;

    IF v_offer.status <> 'PENDING' THEN
        RAISE EXCEPTION 'OFFER_NOT_PENDING';
    END IF;
    IF v_offer."validUntil" < NOW() THEN
        UPDATE "Offer" SET status = 'EXPIRED', "updatedAt" = NOW() WHERE id = p_offer_id;
        RAISE EXCEPTION 'OFFER_EXPIRED';
    END IF;

    -- Guard: no other accepted offer for this request (also enforced by partial unique index)
    IF EXISTS (
        SELECT 1 FROM "Offer"
        WHERE "requestType" = v_offer."requestType"
          AND "requestId" = v_offer."requestId"
          AND status = 'ACCEPTED'
          AND id <> p_offer_id
    ) THEN
        RAISE EXCEPTION 'OFFER_ALREADY_SELECTED';
    END IF;

    -- Accept offer, reject siblings
    UPDATE "Offer" SET status = 'ACCEPTED', "selectedAt" = NOW(), "updatedAt" = NOW()
        WHERE id = p_offer_id;
    UPDATE "Offer" SET status = 'REJECTED', "updatedAt" = NOW()
        WHERE "requestType" = v_offer."requestType"
          AND "requestId" = v_offer."requestId"
          AND id <> p_offer_id
          AND status = 'PENDING';

    -- Create execution dossier (only for TRANSIT requests; transport dossiers are out of MVP scope)
    IF v_offer."requestType" = 'TRANSIT' AND v_offer."transitId" IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM "ExecutionDossier" WHERE "offerId" = p_offer_id) THEN
            v_reference := 'TM-D-' || upper(substr(gen_random_uuid()::text, 1, 8));
            INSERT INTO "ExecutionDossier" (
                "reference", "transitId", "offerId", "clientId", "providerId",
                "status", "acceptedAt", "currentStage", "totalStages"
            ) VALUES (
                v_reference, v_offer."transitId", p_offer_id, p_client_id,
                v_offer."providerId", 'OPEN', NOW(), 1, array_length(v_stage_names, 1)
            )
            RETURNING * INTO v_dossier;

            FOR v_i IN 1..array_length(v_stage_names, 1) LOOP
                INSERT INTO "ExecutionStage" ("dossierId", "stageNumber", "name", "status")
                VALUES (v_dossier.id, v_i, v_stage_names[v_i], 'NOT_STARTED');
            END LOOP;
        END IF;
    END IF;

    -- Audit log
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "afterData")
    VALUES (p_client_id, 'OFFER_ACCEPTED', 'Offer', p_offer_id::text,
            jsonb_build_object('offerId', p_offer_id, 'requestId', v_offer."requestId"));

    RETURN jsonb_build_object('offerId', p_offer_id, 'dossierId', v_dossier.id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION accept_offer(UUID, UUID) TO service_role;

-- ============================================
-- RPC: apply_payment_webhook (idempotent payment update)
-- ============================================
CREATE OR REPLACE FUNCTION apply_payment_webhook(
    p_reference TEXT,
    p_status TEXT,
    p_provider TEXT,
    p_provider_ref TEXT,
    p_payload JSONB
)
RETURNS JSONB AS $$
DECLARE
    v_payment "Payment"%ROWTYPE;
    v_new_status "PaymentStatus";
BEGIN
    SELECT * INTO v_payment FROM "Payment" WHERE reference = p_reference FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
    END IF;

    IF v_payment."webhookReceived" THEN
        RETURN jsonb_build_object('paymentId', v_payment.id, 'status', v_payment.status, 'duplicate', true);
    END IF;

    v_new_status := CASE
        WHEN upper(p_status) IN ('SUCCESS', 'COMPLETED', 'PAID') THEN 'COMPLETED'::"PaymentStatus"
        WHEN upper(p_status) IN ('FAILED', 'CANCELLED', 'CANCELED', 'ERROR') THEN 'FAILED'::"PaymentStatus"
        ELSE 'PENDING'::"PaymentStatus"
    END;

    UPDATE "Payment" SET
        status = v_new_status,
        "webhookReceived" = true,
        "paidAt" = CASE WHEN v_new_status = 'COMPLETED' THEN NOW() ELSE "paidAt" END,
        provider = COALESCE(NULLIF(p_provider, ''), provider),
        "providerRef" = COALESCE(NULLIF(p_provider_ref, ''), "providerRef"),
        "updatedAt" = NOW()
    WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    INSERT INTO "PaymentEvent" ("paymentId", "eventType", "statusFrom", "statusTo", "reference", "provider", "rawPayload")
    VALUES (v_payment.id, 'WEBHOOK', v_payment.status, v_new_status, p_reference, p_provider, p_payload);

    RETURN jsonb_build_object('paymentId', v_payment.id, 'status', v_new_status, 'duplicate', false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION apply_payment_webhook(TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

-- ============================================
-- RPC: transition_execution_stage (atomic stage update + history)
-- p_action: 'START' | 'COMPLETE'
-- ============================================
CREATE OR REPLACE FUNCTION transition_execution_stage(
    p_dossier_id UUID,
    p_stage_number INT,
    p_action TEXT,
    p_remarks TEXT,
    p_exception TEXT,
    p_actor_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_stage "ExecutionStage"%ROWTYPE;
    v_dossier "ExecutionDossier"%ROWTYPE;
    v_from_status TEXT;
    v_to_status TEXT;
    v_prev "ExecutionStage"%ROWTYPE;
BEGIN
    SELECT * INTO v_dossier FROM "ExecutionDossier" WHERE id = p_dossier_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DOSSIER_NOT_FOUND'; END IF;
    IF v_dossier.status = 'CLOSED' THEN RAISE EXCEPTION 'DOSSIER_CLOSED'; END IF;

    SELECT * INTO v_stage FROM "ExecutionStage"
        WHERE "dossierId" = p_dossier_id AND "stageNumber" = p_stage_number
        FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STAGE_NOT_FOUND'; END IF;

    v_from_status := v_stage.status;

    IF p_action = 'START' THEN
        IF v_stage.status <> 'NOT_STARTED' THEN
            RAISE EXCEPTION 'STAGE_NOT_STARTABLE';
        END IF;
        -- Previous stage must be completed (sequential progression)
        IF p_stage_number > 1 THEN
            SELECT * INTO v_prev FROM "ExecutionStage"
                WHERE "dossierId" = p_dossier_id AND "stageNumber" = p_stage_number - 1;
            IF v_prev.status <> 'COMPLETED' THEN
                RAISE EXCEPTION 'PREVIOUS_STAGE_NOT_COMPLETED';
            END IF;
        END IF;
        v_to_status := 'IN_PROGRESS';
        UPDATE "ExecutionStage" SET
            status = v_to_status, "startedAt" = NOW(),
            remarks = COALESCE(p_remarks, remarks),
            exception = COALESCE(p_exception, exception),
            "updatedBy" = p_actor_id, "updatedAt" = NOW()
        WHERE id = v_stage.id;

    ELSIF p_action = 'COMPLETE' THEN
        IF v_stage.status <> 'IN_PROGRESS' THEN
            RAISE EXCEPTION 'STAGE_NOT_IN_PROGRESS';
        END IF;
        IF p_stage_number > 1 THEN
            SELECT * INTO v_prev FROM "ExecutionStage"
                WHERE "dossierId" = p_dossier_id AND "stageNumber" = p_stage_number - 1;
            IF v_prev.status <> 'COMPLETED' THEN
                RAISE EXCEPTION 'PREVIOUS_STAGE_NOT_COMPLETED';
            END IF;
        END IF;
        v_to_status := 'COMPLETED';
        UPDATE "ExecutionStage" SET
            status = v_to_status, "completedAt" = NOW(),
            remarks = COALESCE(p_remarks, remarks),
            exception = COALESCE(p_exception, exception),
            "updatedBy" = p_actor_id, "updatedAt" = NOW()
        WHERE id = v_stage.id;

        UPDATE "ExecutionDossier" SET
            "currentStage" = LEAST(p_stage_number + 1, "totalStages"),
            "updatedAt" = NOW()
        WHERE id = p_dossier_id;
    ELSE
        RAISE EXCEPTION 'INVALID_ACTION';
    END IF;

    INSERT INTO "ExecutionStageHistory" ("stageId", "fromStatus", "toStatus", "remarks", "exception", "changedBy")
    VALUES (v_stage.id, v_from_status, v_to_status, p_remarks, p_exception, p_actor_id);

    RETURN jsonb_build_object('stageId', v_stage.id, 'fromStatus', v_from_status, 'toStatus', v_to_status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION transition_execution_stage(UUID, INT, TEXT, TEXT, TEXT, UUID) TO service_role;

-- ============================================
-- DOCUMENT: storage path for Supabase Storage objects
-- ============================================
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "storagePath" TEXT;
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "bucket" TEXT NOT NULL DEFAULT 'documents';
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "compressedSize" INTEGER;
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "originalSize" INTEGER;

-- ============================================
-- STORAGE: private documents bucket
-- ============================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'documents',
    'documents',
    false,
    10485760, -- 10 MB
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
ON CONFLICT (id) DO NOTHING;

-- updated_at triggers for new tables
CREATE TRIGGER update_emaillog_updated_at BEFORE UPDATE ON "EmailLog"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_devicesubscription_updated_at BEFORE UPDATE ON "DeviceSubscription"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
