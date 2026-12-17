-- TrustMove Supabase Migration: OTP Verifications Table
-- Idempotent: safe to run multiple times.
-- Run this in Supabase SQL Editor or via Supabase CLI

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- ENUMS (idempotent via exception handling)
-- ============================================
DO $$
BEGIN
  CREATE TYPE "OtpPurpose" AS ENUM (
    'REGISTRATION',
    'EMAIL_VERIFICATION',
    'PHONE_VERIFICATION',
    'PASSWORD_RECOVERY',
    'SENSITIVE_ACTION'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "OtpChannel" AS ENUM ('EMAIL', 'SMS');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================
-- TABLES
-- ============================================

-- OTP Verifications table
CREATE TABLE IF NOT EXISTS "otp_verifications" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "recipient" TEXT NOT NULL,
  "purpose" "OtpPurpose" NOT NULL,
  "channel" "OtpChannel" NOT NULL,
  "code_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "consumed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "otp_verifications_pkey" PRIMARY KEY ("id")
);

-- Indexes for efficient lookups
CREATE INDEX IF NOT EXISTS "idx_otp_verifications_recipient_purpose" ON "otp_verifications"("recipient", "purpose");
CREATE INDEX IF NOT EXISTS "idx_otp_verifications_expires_at" ON "otp_verifications"("expires_at");
CREATE INDEX IF NOT EXISTS "idx_otp_verifications_consumed_at" ON "otp_verifications"("consumed_at");
CREATE INDEX IF NOT EXISTS "idx_otp_verifications_created_at" ON "otp_verifications"("created_at");

-- ============================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================

ALTER TABLE "otp_verifications" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "No public access to otp_verifications" ON "otp_verifications";
CREATE POLICY "No public access to otp_verifications"
  ON "otp_verifications"
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "Service role full access to otp_verifications" ON "otp_verifications";
CREATE POLICY "Service role full access to otp_verifications"
  ON "otp_verifications"
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================
-- TRIGGERS
-- ============================================

CREATE OR REPLACE FUNCTION "update_otp_verifications_updated_at"()
RETURNS TRIGGER AS $$
BEGIN
  NEW."updated_at" = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "otp_verifications_updated_at_trigger" ON "otp_verifications";
CREATE TRIGGER "otp_verifications_updated_at_trigger"
  BEFORE UPDATE ON "otp_verifications"
  FOR EACH ROW
  EXECUTE FUNCTION "update_otp_verifications_updated_at"();

-- ============================================
-- FUNCTION: Cleanup expired OTP records
-- ============================================

CREATE OR REPLACE FUNCTION "cleanup_expired_otp_verifications"()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM "otp_verifications"
  WHERE "expires_at" < NOW()
    OR ("consumed_at" IS NOT NULL AND "consumed_at" < NOW() - INTERVAL '1 hour');

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- COMMENTS
-- ============================================

COMMENT ON TABLE "otp_verifications" IS 'Stores OTP verification records with secure hashing';
COMMENT ON COLUMN "otp_verifications"."recipient" IS 'Normalized email or phone number';
COMMENT ON COLUMN "otp_verifications"."purpose" IS 'Purpose of the OTP (registration, verification, etc.)';
COMMENT ON COLUMN "otp_verifications"."channel" IS 'Delivery channel (email or SMS)';
COMMENT ON COLUMN "otp_verifications"."code_hash" IS 'SHA-256 hash of the OTP code (never store plaintext)';
COMMENT ON COLUMN "otp_verifications"."expires_at" IS 'Expiration timestamp (default 5 minutes)';
COMMENT ON COLUMN "otp_verifications"."attempts" IS 'Number of verification attempts';
COMMENT ON COLUMN "otp_verifications"."max_attempts" IS 'Maximum allowed attempts (default 5)';
COMMENT ON COLUMN "otp_verifications"."consumed_at" IS 'Timestamp when OTP was successfully verified';
COMMENT ON FUNCTION "cleanup_expired_otp_verifications"() IS 'Deletes expired and consumed OTP records older than 1 hour';
