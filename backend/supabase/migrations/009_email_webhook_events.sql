-- TrustMove Supabase Migration: Email Webhook Events Table
-- This migration creates the email_webhook_events table for idempotent webhook processing

CREATE TABLE IF NOT EXISTS "email_webhook_events" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "event_id" TEXT NOT NULL,
  "processed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "email_webhook_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "email_webhook_events_event_id_key" UNIQUE ("event_id")
);

CREATE INDEX IF NOT EXISTS "idx_email_webhook_events_event_id" ON "email_webhook_events"("event_id");
CREATE INDEX IF NOT EXISTS "idx_email_webhook_events_processed_at" ON "email_webhook_events"("processed_at" DESC);

-- RLS policies
ALTER TABLE "email_webhook_events" ENABLE ROW LEVEL SECURITY;

-- Service role full access
DROP POLICY IF EXISTS "Service role full access to email_webhook_events" ON "email_webhook_events";
CREATE POLICY "Service role full access to email_webhook_events"
  ON "email_webhook_events"
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- No public access
DROP POLICY IF EXISTS "No public access to email_webhook_events" ON "email_webhook_events";
CREATE POLICY "No public access to email_webhook_events"
  ON "email_webhook_events"
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

COMMENT ON TABLE "email_webhook_events" IS 'Tracks processed Brevo webhook events for idempotency';