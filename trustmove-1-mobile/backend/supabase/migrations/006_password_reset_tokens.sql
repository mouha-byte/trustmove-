-- TrustMove Supabase Migration: Password Reset Tokens Table
-- This migration creates the password_reset_tokens table for secure password reset
-- Run this in Supabase SQL Editor or via Supabase CLI

-- ============================================
-- TABLES
-- ============================================

-- Password Reset Tokens table
CREATE TABLE "password_reset_tokens" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "user_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "consumed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- Indexes for efficient lookups
CREATE INDEX "idx_password_reset_tokens_user_id" ON "password_reset_tokens"("user_id");
CREATE INDEX "idx_password_reset_tokens_email" ON "password_reset_tokens"("email");
CREATE INDEX "idx_password_reset_tokens_token_hash" ON "password_reset_tokens"("token_hash");
CREATE INDEX "idx_password_reset_tokens_expires_at" ON "password_reset_tokens"("expires_at");
CREATE INDEX "idx_password_reset_tokens_consumed_at" ON "password_reset_tokens"("consumed_at");
CREATE INDEX "idx_password_reset_tokens_created_at" ON "password_reset_tokens"("created_at");

-- ============================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================

-- Enable RLS on password_reset_tokens
ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;

-- Policy: No public access (reset tokens are backend-only)
CREATE POLICY "No public access to password_reset_tokens"
  ON "password_reset_tokens"
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- Policy: Service role can manage reset tokens
CREATE POLICY "Service role full access to password_reset_tokens"
  ON "password_reset_tokens"
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ============================================
-- TRIGGERS
-- ============================================

-- Update updated_at timestamp on record modification
CREATE OR REPLACE FUNCTION "update_password_reset_tokens_updated_at"()
RETURNS TRIGGER AS $$
BEGIN
  NEW."updated_at" = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "password_reset_tokens_updated_at_trigger"
  BEFORE UPDATE ON "password_reset_tokens"
  FOR EACH ROW
  EXECUTE FUNCTION "update_password_reset_tokens_updated_at"();

-- ============================================
-- FUNCTION: Cleanup expired reset tokens
-- ============================================

CREATE OR REPLACE FUNCTION "cleanup_expired_password_reset_tokens"()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM "password_reset_tokens"
  WHERE "expires_at" < NOW()
     OR ("consumed_at" IS NOT NULL AND "consumed_at" < NOW() - INTERVAL '1 hour');

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- COMMENTS
-- ============================================

COMMENT ON TABLE "password_reset_tokens" IS 'Stores password reset tokens with secure hashing';
COMMENT ON COLUMN "password_reset_tokens"."user_id" IS 'Reference to the user';
COMMENT ON COLUMN "password_reset_tokens"."email" IS 'Email address for password reset';
COMMENT ON COLUMN "password_reset_tokens"."token_hash" IS 'SHA-256 hash of the reset token (never store plaintext)';
COMMENT ON COLUMN "password_reset_tokens"."expires_at" IS 'Expiration timestamp (default 15 minutes)';
COMMENT ON COLUMN "password_reset_tokens"."consumed_at" IS 'Timestamp when token was successfully used';
COMMENT ON FUNCTION "cleanup_expired_password_reset_tokens"() IS 'Deletes expired and consumed reset tokens older than 1 hour';