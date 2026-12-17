-- TrustMove Supabase Migration: Payment Webhook Events Table
-- This migration creates the payment_webhook_events table for idempotent webhook processing

-- ============================================
-- PAYMENT WEBHOOK EVENTS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payment_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "processed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "processing_status" TEXT NOT NULL DEFAULT 'PROCESSED' CHECK ("processing_status" IN ('PROCESSED', 'FAILED', 'SKIPPED')),
  "error_message" TEXT,
  CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_webhook_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE,
  CONSTRAINT "payment_webhook_events_event_id_key" UNIQUE ("event_id")
);

-- Indexes for efficient queries
CREATE INDEX IF NOT EXISTS "idx_payment_webhook_events_payment_id" ON "payment_webhook_events"("payment_id");
CREATE INDEX IF NOT EXISTS "idx_payment_webhook_events_event_id" ON "payment_webhook_events"("event_id");
CREATE INDEX IF NOT EXISTS "idx_payment_webhook_events_provider" ON "payment_webhook_events"("provider");
CREATE INDEX IF NOT EXISTS "idx_payment_webhook_events_processed_at" ON "payment_webhook_events"("processed_at" DESC);

-- ============================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================
ALTER TABLE "payment_webhook_events" ENABLE ROW LEVEL SECURITY;

-- Service role full access
CREATE POLICY "Service role full access to payment_webhook_events"
  ON "payment_webhook_events"
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Users can view webhook events for their own payments
CREATE POLICY "Users can view own payment webhook events"
  ON "payment_webhook_events"
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "payments" p
      WHERE p.id = "payment_webhook_events"."payment_id"
      AND p."client_id" = auth.uid()
    )
  );

-- Organization members can view webhook events for their org's payments
CREATE POLICY "Organization members can view org payment webhook events"
  ON "payment_webhook_events"
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "payments" p
      JOIN "OrganizationMember" om ON om."organization_id" = p."organization_id"
      WHERE p.id = "payment_webhook_events"."payment_id"
      AND om."user_id" = auth.uid()
      AND om."is_active" = true
      AND om."joined_at" IS NOT NULL
    )
  );

-- Admins can view all
CREATE POLICY "Admins can view all payment webhook events"
  ON "payment_webhook_events"
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "users" u
      WHERE u.id = auth.uid()
      AND u."role" IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
      AND u."deleted_at" IS NULL
      AND u."status" = 'ACTIVE'
    )
  );

-- No public access
CREATE POLICY "No public access to payment_webhook_events"
  ON "payment_webhook_events"
  FOR ALL
  TO anon
  USING (false)
  WITH CHECK (false);

-- ============================================
-- COMMENTS
-- ============================================
COMMENT ON TABLE "payment_webhook_events" IS 'Tracks processed payment webhook events for idempotency and deduplication';
COMMENT ON COLUMN "payment_webhook_events"."payment_id" IS 'Reference to the payment record';
COMMENT ON COLUMN "payment_webhook_events"."provider" IS 'Payment provider (konnect, generic, etc.)';
COMMENT ON COLUMN "payment_webhook_events"."event_id" IS 'Unique event identifier from provider (e.g., webhook_id)';
COMMENT ON COLUMN "payment_webhook_events"."event_type" IS 'Type of webhook event (SUCCESS, FAILED, etc.)';
COMMENT ON COLUMN "payment_webhook_events"."payload_hash" IS 'SHA256 hash of webhook payload for deduplication';
COMMENT ON COLUMN "payment_webhook_events"."processing_status" IS 'Whether event was processed, failed, or skipped';
COMMENT ON COLUMN "payment_webhook_events"."error_message" IS 'Error details if processing failed';