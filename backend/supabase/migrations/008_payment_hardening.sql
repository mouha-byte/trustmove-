-- TrustMove Migration 008: Secure Payment System Hardening
-- This migration implements a secure, auditable, and concurrency-safe payment system

-- ============================================
-- PAYMENT STATE MACHINE ENUM
-- ============================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentState') THEN
        CREATE TYPE "PaymentState" AS ENUM (
            'CREATED',
            'PENDING',
            'PROCESSING',
            'SUCCEEDED',
            'FAILED',
            'CANCELLED',
            'EXPIRED',
            'REFUND_PENDING',
            'PARTIALLY_REFUNDED',
            'REFUNDED'
        );
    END IF;
END $$;

-- ============================================
-- PAYMENT TABLE: Complete schema overhaul
-- ============================================

-- Add new columns for secure payment tracking
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "state" "PaymentState" NOT NULL DEFAULT 'CREATED';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "internal_reference" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider_transaction_id" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "amount_minor" BIGINT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TND';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "commission_amount_minor" BIGINT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider_fee_minor" BIGINT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "net_amount_minor" BIGINT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "payment_method" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "initiated_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "confirmed_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "failed_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "refunded_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "failure_reason_code" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "failure_reason" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'generic';
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "provider_transaction_id" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "gateway_reference" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "gateway_response" JSONB;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "paid_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "webhook_received" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "webhook_received_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "verified_by" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "verified_at" TIMESTAMPTZ;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "organization_id" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "offer_id" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "execution_file_id" UUID;

-- Migrate existing data: convert amount to minor units (cents)
UPDATE "Payment" SET
    "amount_minor" = ("amount" * 100)::BIGINT,
    "commission_amount_minor" = ("trustMoveShare" * 100)::BIGINT,
    "net_amount_minor" = ("providerShare" * 100)::BIGINT,
    "currency" = COALESCE("currency", 'TND'),
    "state" = CASE
        WHEN "status" = 'COMPLETED' THEN 'SUCCEEDED'::"PaymentState"
        WHEN "status" = 'FAILED' THEN 'FAILED'::"PaymentState"
        WHEN "status" = 'REFUNDED' THEN 'REFUNDED'::"PaymentState"
        WHEN "status" = 'CANCELLED' THEN 'CANCELLED'::"PaymentState"
        ELSE 'PENDING'::"PaymentState"
    END,
    "internal_reference" = COALESCE("internal_reference", 'TM-P-' || upper(substr(gen_random_uuid()::text, 1, 12))),
    "payment_method" = COALESCE("payment_method", "type"),
    "initiated_at" = COALESCE("initiated_at", "createdAt"),
    "confirmed_at" = CASE WHEN "status" = 'COMPLETED' THEN "paidAt" ELSE NULL END,
    "failed_at" = CASE WHEN "status" = 'FAILED' THEN "updatedAt" ELSE NULL END,
    "failure_reason" = COALESCE("failure_reason", "notes"),
    "provider" = COALESCE("provider", 'generic')
WHERE "amount_minor" IS NULL;

-- Drop old columns that are replaced
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "trustMoveShare";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "providerShare";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "reference";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "requestType";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "requestId";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "payerId";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "amount";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "type";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "status";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "paidAt";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "webhookReceived";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "notes";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "transitId";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "transportId";
ALTER TABLE "Payment" DROP COLUMN IF EXISTS "offerId";

-- Add new columns with proper constraints
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "user_id" UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "transit_request_id" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "transit_offer_id" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "transit_dossier_id" UUID;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "reference_number" TEXT;

-- Update column names and add constraints
ALTER TABLE "Payment" RENAME COLUMN "user_id" TO "client_id";
ALTER TABLE "Payment" RENAME COLUMN "transit_offer_id" TO "offer_id";
ALTER TABLE "Payment" RENAME COLUMN "transit_dossier_id" TO "execution_file_id";

-- Add indexes
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_internal_reference_key" ON "Payment"("internal_reference");
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_idempotency_key_key" ON "Payment"("idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Payment_client_id_idx" ON "Payment"("client_id");
CREATE INDEX IF NOT EXISTS "Payment_offer_id_idx" ON "Payment"("offer_id");
CREATE INDEX IF NOT EXISTS "Payment_execution_file_id_idx" ON "Payment"("execution_file_id");
CREATE INDEX IF NOT EXISTS "Payment_state_idx" ON "Payment"("state");
CREATE INDEX IF NOT EXISTS "Payment_currency_idx" ON "Payment"("currency");
CREATE INDEX IF NOT EXISTS "Payment_provider_idx" ON "Payment"("provider");
CREATE INDEX IF NOT EXISTS "Payment_provider_transaction_id_idx" ON "Payment"("provider_transaction_id");
CREATE INDEX IF NOT EXISTS "Payment_organization_id_idx" ON "Payment"("organization_id");
CREATE INDEX IF NOT EXISTS "Payment_created_at_idx" ON "Payment"("created_at");

-- ============================================
-- PAYMENT STATE MACHINE: Valid transitions
-- ============================================
CREATE TABLE IF NOT EXISTS "PaymentStateTransition" (
    "from_state" "PaymentState" NOT NULL,
    "to_state" "PaymentState" NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    CONSTRAINT "PaymentStateTransition_pkey" PRIMARY KEY ("from_state", "to_state")
);

-- Insert valid state transitions
INSERT INTO "PaymentStateTransition" ("from_state", "to_state", "allowed", "description") VALUES
    ('CREATED', 'PENDING', true, 'Payment initiated, awaiting gateway'),
    ('CREATED', 'CANCELLED', true, 'Payment cancelled before processing'),
    ('PENDING', 'PROCESSING', true, 'Gateway started processing'),
    ('PENDING', 'SUCCEEDED', true, 'Payment completed successfully'),
    ('PENDING', 'FAILED', true, 'Payment failed'),
    ('PENDING', 'CANCELLED', true, 'Payment cancelled by user'),
    ('PENDING', 'EXPIRED', true, 'Payment expired'),
    ('PROCESSING', 'SUCCEEDED', true, 'Payment confirmed by gateway'),
    ('PROCESSING', 'FAILED', true, 'Payment failed during processing'),
    ('PROCESSING', 'CANCELLED', true, 'Payment cancelled during processing'),
    ('SUCCEEDED', 'REFUND_PENDING', true, 'Refund requested'),
    ('SUCCEEDED', 'PARTIALLY_REFUNDED', true, 'Partial refund processed'),
    ('SUCCEEDED', 'REFUNDED', true, 'Full refund processed'),
    ('REFUND_PENDING', 'PARTIALLY_REFUNDED', true, 'Partial refund completed'),
    ('REFUND_PENDING', 'REFUNDED', true, 'Full refund completed')
ON CONFLICT ("from_state", "to_state") DO UPDATE SET
    "allowed" = EXCLUDED."allowed",
    "description" = EXCLUDED."description";

-- ============================================
-- RPC: validate_payment_state_transition
-- ============================================
CREATE OR REPLACE FUNCTION validate_payment_state_transition(
    p_payment_id UUID,
    p_new_state "PaymentState",
    p_actor_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_payment "Payment"%ROWTYPE;
    v_allowed BOOLEAN;
BEGIN
    -- Lock the payment row
    SELECT * INTO v_payment FROM "Payment" WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
    END IF;

    -- Check if transition is allowed
    SELECT "allowed" INTO v_allowed
    FROM "PaymentStateTransition"
    WHERE "from_state" = v_payment.state AND "to_state" = p_new_state;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'INVALID_STATE_TRANSITION: % -> %', v_payment.state, p_new_state;
    END IF;

    -- Update payment state
    UPDATE "Payment" SET
        state = p_new_state,
        "updatedAt" = NOW(),
        CASE
            WHEN p_new_state = 'SUCCEEDED' THEN confirmed_at = NOW()
            WHEN p_new_state = 'FAILED' THEN failed_at = NOW()
            WHEN p_new_state = 'REFUNDED' THEN refunded_at = NOW()
            WHEN p_new_state = 'PARTIALLY_REFUNDED' THEN refunded_at = NOW()
        END,
        failure_reason = COALESCE(p_reason, failure_reason)
    WHERE id = p_payment_id;

    -- Audit log
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "oldData", "newData", "metadata")
    VALUES (p_actor_id, 'PAYMENT_STATE_CHANGED', 'Payment', p_payment_id::text,
            jsonb_build_object('state', v_payment.state),
            jsonb_build_object('state', p_new_state),
            jsonb_build_object('reason', p_reason));

    RETURN jsonb_build_object('paymentId', p_payment_id, 'oldState', v_payment.state, 'newState', p_new_state);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION validate_payment_state_transition(UUID, "PaymentState", UUID, TEXT) TO service_role;

-- ============================================
-- RPC: create_payment_atomic (secure payment creation with idempotency)
-- ============================================
CREATE OR REPLACE FUNCTION create_payment_atomic(
    p_client_id UUID,
    p_offer_id UUID,
    p_execution_file_id UUID,
    p_amount_minor BIGINT,
    p_currency TEXT DEFAULT 'TND',
    p_payment_method TEXT DEFAULT 'ONLINE',
    p_idempotency_key TEXT,
    p_idempotency_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '24 hours'),
    p_provider TEXT DEFAULT 'generic',
    p_metadata JSONB DEFAULT '{}'
)
RETURNS JSONB AS $$
DECLARE
    v_offer "Offer"%ROWTYPE;
    v_execution_file "ExecutionFile"%ROWTYPE;
    v_payment "Payment"%ROWTYPE;
    v_commission_rate NUMERIC(5,4);
    v_commission_amount_minor BIGINT;
    v_net_amount_minor BIGINT;
    v_internal_reference TEXT;
    v_existing_payment "Payment"%ROWTYPE;
BEGIN
    -- Check idempotency key first
    IF p_idempotency_key IS NOT NULL THEN
        SELECT * INTO v_existing_payment FROM "Payment" WHERE idempotency_key = p_idempotency_key;
        IF FOUND THEN
            RETURN jsonb_build_object('paymentId', v_existing_payment.id, 'duplicate', true, 'reference', v_existing_payment.internal_reference);
        END IF;
    END IF;

    -- Validate offer
    SELECT * INTO v_offer FROM "Offer" WHERE id = p_offer_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'OFFER_NOT_FOUND';
    END IF;
    IF v_offer.status <> 'ACCEPTED' THEN
        RAISE EXCEPTION 'OFFER_NOT_ACCEPTED';
    END IF;
    IF v_offer."validUntil" < NOW() THEN
        RAISE EXCEPTION 'OFFER_EXPIRED';
    END IF;

    -- Validate execution file
    SELECT * INTO v_execution_file FROM "ExecutionFile" WHERE id = p_execution_file_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'EXECUTION_FILE_NOT_FOUND';
    END IF;
    IF v_execution_file."offerId" <> p_offer_id THEN
        RAISE EXCEPTION 'EXECUTION_FILE_OFFER_MISMATCH';
    END IF;

    -- Verify client owns the request
    IF v_execution_file."clientId" <> p_client_id THEN
        RAISE EXCEPTION 'NOT_REQUEST_OWNER';
    END IF;

    -- Check for existing payment for this execution file
    SELECT * INTO v_existing_payment FROM "Payment" WHERE execution_file_id = p_execution_file_id AND state IN ('CREATED', 'PENDING', 'PROCESSING', 'SUCCEEDED');
    IF FOUND THEN
        RAISE EXCEPTION 'PAYMENT_ALREADY_EXISTS';
    END IF;

    -- Calculate commission
    SELECT commission_rate INTO v_commission_rate FROM "CommissionSetting"
    WHERE service_type = v_execution_file.execution_type
      AND is_active = true
      AND effective_from <= NOW()
      AND (effective_until IS NULL OR effective_until >= NOW())
    ORDER BY effective_from DESC LIMIT 1;

    IF v_commission_rate IS NULL THEN
        v_commission_rate := 10; -- Default 10%
    END IF;

    v_commission_amount_minor := (p_amount_minor * v_commission_rate / 100)::BIGINT;
    v_net_amount_minor := p_amount_minor - v_commission_amount_minor;
    v_internal_reference := 'TM-P-' || upper(substr(gen_random_uuid()::text, 1, 12));

    -- Create payment record atomically
    INSERT INTO "Payment" (
        client_id,
        offer_id,
        execution_file_id,
        internal_reference,
        idempotency_key,
        amount_minor,
        currency,
        commission_amount_minor,
        net_amount_minor,
        payment_method,
        state,
        provider,
        payment_provider: p_provider,
        metadata: p_metadata,
        initiated_at: NOW()
    ) VALUES (
        p_client_id,
        p_offer_id,
        p_execution_file_id,
        v_internal_reference,
        p_idempotency_key,
        p_amount_minor,
        p_currency,
        v_commission_amount_minor,
        v_net_amount_minor,
        p_payment_method,
        'CREATED',
        p_provider,
        p_provider,
        p_metadata,
        NOW()
    ) RETURNING * INTO v_payment;

    -- Audit log
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "newData")
    VALUES (p_client_id, 'PAYMENT_CREATED', 'Payment', v_payment.id::text,
            jsonb_build_object(
                'offerId', p_offer_id,
                'executionFileId', p_execution_file_id,
                'amountMinor', p_amount_minor,
                'currency', p_currency,
                'commissionRate', v_commission_rate,
                'internalReference', v_internal_reference
            ));

    RETURN jsonb_build_object(
        'paymentId', v_payment.id,
        'internalReference', v_internal_reference,
        'amountMinor', p_amount_minor,
        'currency', p_currency,
        'commissionAmountMinor', v_commission_amount_minor,
        'netAmountMinor', v_net_amount_minor,
        'state', 'CREATED',
        'duplicate', false
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION create_payment_atomic(UUID, UUID, UUID, BIGINT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, JSONB) TO service_role;

-- ============================================
-- RPC: apply_payment_webhook (improved idempotent webhook processing)
-- ============================================
CREATE OR REPLACE FUNCTION apply_payment_webhook(
    p_internal_reference TEXT,
    p_provider TEXT,
    p_provider_transaction_id TEXT,
    p_status "PaymentState",
    p_amount_minor BIGINT,
    p_currency TEXT,
    p_payload JSONB,
    p_webhook_event_id TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_payment "Payment"%ROWTYPE;
    v_duplicate BOOLEAN := false;
BEGIN
    -- Lock payment row
    SELECT * INTO v_payment FROM "Payment" WHERE internal_reference = p_internal_reference FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
    END IF;

    -- Check idempotency via webhook event ID
    IF p_webhook_event_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM "PaymentEvent" WHERE metadata->>'webhookEventId' = p_webhook_event_id) THEN
            v_duplicate := true;
        END IF;
    END IF;

    -- Also check if already processed to terminal state
    IF v_payment.state IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED', 'EXPIRED') THEN
        RETURN jsonb_build_object('paymentId', v_payment.id, 'status', v_payment.state, 'duplicate', true);
    END IF;

    -- Validate amount and currency match
    IF v_payment.amount_minor <> p_amount_minor OR v_payment.currency <> p_currency THEN
        RAISE EXCEPTION 'AMOUNT_CURRENCY_MISMATCH';
    END IF;

    -- Validate state transition
    IF NOT EXISTS (
        SELECT 1 FROM "PaymentStateTransition"
        WHERE "from_state" = v_payment.state AND "to_state" = p_status AND "allowed" = true
    ) THEN
        RAISE EXCEPTION 'INVALID_STATE_TRANSITION: % -> %', v_payment.state, p_status;
    END IF;

    -- Update payment
    UPDATE "Payment" SET
        state = p_status,
        provider_transaction_id = p_provider_transaction_id,
        provider = p_provider,
        gateway_response = p_payload,
        webhook_received = true,
        webhook_received_at = NOW(),
        CASE
            WHEN p_status = 'SUCCEEDED' THEN paid_at = NOW(), confirmed_at = NOW()
            WHEN p_status = 'FAILED' THEN failed_at = NOW(), failure_reason = p_payload->>'reason'
            WHEN p_status = 'CANCELLED' THEN cancelled_at = NOW()
            WHEN p_status = 'EXPIRED' THEN expired_at = NOW()
        END,
        updated_at = NOW()
    WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    -- Record payment event
    INSERT INTO "PaymentEvent" ("paymentId", "eventType", "statusFrom", "statusTo", "reference", "provider", "rawPayload", "metadata")
    VALUES (v_payment.id, 'WEBHOOK', v_payment.state, p_status, p_internal_reference, p_provider, p_payload,
            jsonb_build_object('webhookEventId', p_webhook_event_id, 'duplicate', v_duplicate));

    -- Audit log
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "oldData", "newData", "metadata")
    VALUES (v_payment.client_id, 'PAYMENT_WEBHOOK_PROCESSED', 'Payment', v_payment.id::text,
            jsonb_build_object('state', v_payment.state),
            jsonb_build_object('state', p_status, 'providerTransactionId', p_provider_transaction_id),
            jsonb_build_object('duplicate', v_duplicate));

    RETURN jsonb_build_object('paymentId', v_payment.id, 'status', p_status, 'duplicate', v_duplicate);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION apply_payment_webhook(TEXT, TEXT, TEXT, "PaymentState", BIGINT, TEXT, JSONB, TEXT) TO service_role;

-- ============================================
-- RPC: reconcile_payments (payment reconciliation)
-- ============================================
CREATE OR REPLACE FUNCTION reconcile_payments(
    p_start_date TIMESTAMPTZ DEFAULT (NOW() - INTERVAL '24 hours'),
    p_end_date TIMESTAMPTZ DEFAULT NOW(),
    p_provider TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_payment "Payment"%ROWTYPE;
    v_konnect_status TEXT;
    v_discrepancies JSONB := '[]'::jsonb;
    v_processed INT := 0;
    v_fixed INT := 0;
BEGIN
    FOR v_payment IN
        SELECT * FROM "Payment"
        WHERE created_at >= p_start_date AND created_at <= p_end_date
          AND (p_provider IS NULL OR provider = p_provider)
          AND state IN ('PENDING', 'PROCESSING', 'CREATED')
        ORDER BY created_at
    LOOP
        v_processed := v_processed + 1;

        -- Verify with Konnect if provider is konnect
        IF v_payment.provider = 'konnect' AND v_payment.provider_transaction_id IS NOT NULL THEN
            -- In production, call Konnect API to verify status
            -- For now, we just check for inconsistencies
            IF v_payment.state IN ('PENDING', 'PROCESSING') AND v_payment.initiated_at < (NOW() - INTERVAL '1 hour') THEN
                v_discrepancies := v_discrepancies || jsonb_build_object(
                    'paymentId', v_payment.id,
                    'internalReference', v_payment.internal_reference,
                    'issue', 'STALE_PENDING',
                    'state', v_payment.state,
                    'initiatedAt', v_payment.initiated_at
                );
            END IF;
        END IF;

        -- Check for amount mismatches
        IF v_payment.provider = 'konnect' AND v_payment.gateway_response IS NOT NULL THEN
            -- Verify gateway response matches our records
            IF v_payment.gateway_response ? 'amount' AND (v_payment.gateway_response->>'amount')::BIGINT <> v_payment.amount_minor THEN
                v_discrepancies := v_discrepancies || jsonb_build_object(
                    'paymentId', v_payment.id,
                    'internalReference', v_payment.internal_reference,
                    'issue', 'AMOUNT_MISMATCH',
                    'recordedAmount', v_payment.amount_minor,
                    'gatewayAmount', (v_payment.gateway_response->>'amount')::BIGINT
                );
            END IF;
        END IF;
    END LOOP;

    -- Log reconciliation results
    IF jsonb_array_length(v_discrepancies) > 0 THEN
        INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "newData", "metadata")
        VALUES (NULL, 'PAYMENT_RECONCILIATION_DISCREPANCIES', 'Payment', NULL,
                v_discrepancies,
                jsonb_build_object('processed', v_processed, 'discrepancyCount', jsonb_array_length(v_discrepancies)));
    END IF;

    RETURN jsonb_build_object(
        'processed', v_processed,
        'discrepancies', v_discrepancies,
        'discrepancyCount', jsonb_array_length(v_discrepancies),
        'reconciledAt', NOW()
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION reconcile_payments(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO service_role;

-- ============================================
-- PAYMENT RLS POLICIES
-- ============================================
ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;

-- Drop old policies
DROP POLICY IF EXISTS "Users can view own payments" ON "Payment";
DROP POLICY IF EXISTS "Users can create payments" ON "Payment";
DROP POLICY IF EXISTS "Admins can manage all payments" ON "Payment";

-- Client can view own payments
CREATE POLICY "Clients can view own payments" ON "Payment"
    FOR SELECT USING (
        client_id = auth.uid()
        OR EXISTS (
            SELECT 1 FROM "ExecutionFile" ef
            WHERE ef.id = "Payment".execution_file_id AND ef.client_id = auth.uid()
        )
    );

-- Client can create payments (validated by RPC)
CREATE POLICY "Clients can create payments" ON "Payment"
    FOR INSERT WITH CHECK (client_id = auth.uid());

-- Organization members can view organization payments
CREATE POLICY "Organization members can view org payments" ON "Payment"
    FOR SELECT USING (
        organization_id IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "Payment".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can manage all payments
CREATE POLICY "Admins can manage all payments" ON "Payment"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- ============================================
-- PAYMENT EVENT RLS POLICIES
-- ============================================
ALTER TABLE "PaymentEvent" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own payment events" ON "PaymentEvent"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "Payment" p
            WHERE p.id = "PaymentEvent".payment_id
            AND (p.client_id = auth.uid()
                OR EXISTS (
                    SELECT 1 FROM "ExecutionFile" ef
                    WHERE ef.id = p.execution_file_id AND ef.client_id = auth.uid()
                ))
        )
    );

CREATE POLICY "Organization members can view org payment events" ON "PaymentEvent"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "Payment" p
            WHERE p.id = "PaymentEvent".payment_id
            AND p.organization_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM "OrganizationMember" om
                WHERE om.organization_id = p.organization_id
                AND om.user_id = auth.uid()
                AND om.is_active = true
                AND om.joined_at IS NOT NULL
            )
        )
    );

CREATE POLICY "Admins can view all payment events" ON "PaymentEvent"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- ============================================
-- PAYMENT STATE TRANSITION TABLE RLS
-- ============================================
ALTER TABLE "PaymentStateTransition" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view state transitions" ON "PaymentStateTransition"
    FOR SELECT USING (auth.role() = 'authenticated');

CREATE POLICY "Admins can manage state transitions" ON "PaymentStateTransition"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- ============================================
-- TRIGGERS FOR UPDATED_AT
-- ============================================
CREATE TRIGGER update_payment_updated_at
    BEFORE UPDATE ON "Payment"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_payment_event_updated_at
    BEFORE UPDATE ON "PaymentEvent"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- ============================================
-- AUDIT TRIGGERS FOR PAYMENT
-- ============================================
CREATE OR REPLACE FUNCTION audit_payment_changes()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "oldData", "newData")
    VALUES (
        COALESCE(
            (SELECT user_id FROM "OrganizationMember" WHERE organization_id = NEW.organization_id AND role = 'OWNER' LIMIT 1),
            NEW.client_id,
            auth.uid()
        ),
        CASE
            WHEN OLD IS NULL THEN 'PAYMENT_CREATED'
            WHEN NEW.state <> OLD.state THEN 'PAYMENT_STATE_CHANGED'
            WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN 'PAYMENT_DELETED'
            ELSE 'PAYMENT_UPDATED'
        END,
        'Payment',
        NEW.id::text,
        CASE WHEN OLD IS NOT NULL THEN to_jsonb(OLD) ELSE NULL END,
        CASE WHEN NEW IS NOT NULL THEN to_jsonb(NEW) ELSE NULL END
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trigger_audit_payment
    AFTER INSERT OR UPDATE OR DELETE ON "Payment"
    FOR EACH ROW EXECUTE FUNCTION audit_payment_changes();

-- ============================================
-- COMMISSION SETTING: Add default if missing
-- ============================================
INSERT INTO "CommissionSetting" (service_type, commission_rate, is_active, effective_from)
VALUES ('customs', 10, true, NOW()),
       ('transport', 10, true, NOW())
ON CONFLICT (service_type) DO NOTHING;