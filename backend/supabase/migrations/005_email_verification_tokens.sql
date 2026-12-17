-- TrustMove Supabase Migration: Email Verification Tokens Table
-- This migration creates the email_verification_tokens table for secure email verification
-- Run this in Supabase SQL Editor or via Supabase CLI

-- ============================================
-- TABLES
-- ============================================

-- Email Verification Tokens table
CREATE TABLE "email_verification_tokens" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "user_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "consumed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

-- Indexes for efficient lookups
CREATE INDEX "idx_email_verification_tokens_user_id" ON "email_verification_tokens"("user_id");
CREATE INDEX "idx_email_verification_tokens_email" ON "email_verification_tokens"("email");
CREATE INDEX "idx_email_verification_tokens_token_hash" ON "email_verification_tokens"("token_hash");
CREATE INDEX "idx_email_verification_tokens_expires_at" ON "email_verification_tokens"("expires_at");
CREATE INDEX "idx_email_verification_tokens_consumed_at" ON "email_verification_tokens"("consumed_at");
CREATE INDEX "idx_email_verification_tokens_created_at" ON "email_verification_tokens"("created_at");

-- ============================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================

-- Enable RLS on email_verification_tokens
ALTER TABLE "email_verification_tokens" ENABLE ROW LEVEL SECURITY;

-- Policy: No public access (verification tokens are backend-only)
CREATE POLICY "No public access to email_verification_tokens"
  ON "email_verification_tokens"
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- Policy: Service role can manage verification tokens
CREATE POLICY "Service role full access to email_verification_tokens"
  ON "email_verification_tokens"
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================
-- TRIGGERS
-- ============================================

-- Update updated_at timestamp on record modification
CREATE OR REPLACE FUNCTION "update_email_verification_tokens_updated_at"()
RETURNS TRIGGER AS $$
BEGIN
  NEW."updated_at" = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "email_verification_tokens_updated_at_trigger"
  BEFORE UPDATE ON "email_verification_tokens"
  FOR EACH ROW
  EXECUTE FUNCTION "update_email_verification_tokens_updated_at"();

-- ============================================
-- FUNCTION: Cleanup expired verification tokens
-- ============================================

CREATE OR REPLACE FUNCTION "cleanup_expired_email_verification_tokens"()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM "email_verification_tokens"
  WHERE "expires_at" < NOW()
     OR ("consumed_at" IS NOT NULL AND "consumed_at" < NOW() - INTERVAL '1 hour');

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- COMMENTS
-- ============================================

COMMENT ON TABLE "email_verification_tokens" IS 'Stores email verification tokens with secure hashing';
COMMENT ON COLUMN "email_verification_tokens"."user_id" IS 'Reference to the user';
COMMENT ON COLUMN "email_verification_tokens"."email" IS 'Email address being verified';
COMMENT ON COLUMN "email_verification_tokens"."token_hash" IS 'SHA-256 hash of the verification token (never store plaintext)';
COMMENT ON COLUMN "email_verification_tokens"."expires_at" IS 'Expiration timestamp (default 24 hours)';
COMMENT ON COLUMN "email_verification_tokens"."consumed_at" IS 'Timestamp when token was successfully used';
COMMENT ON FUNCTION "cleanup_expired_email_verification_tokens"() IS 'Deletes expired and consumed verification tokens older than 1 hour';