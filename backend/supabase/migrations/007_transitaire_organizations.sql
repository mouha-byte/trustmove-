-- TrustMove Migration: Transitaire Organizations & Organization Membership
-- This migration adds support for transitaire organizations with multiple members
-- and proper multi-user isolation

-- ============================================
-- TRANSITAIRE_ORGANIZATIONS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS "TransitaireOrganization" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "trade_name" TEXT,
    "registration_number" TEXT,
    "patente_number" TEXT,
    "address" TEXT,
    "contact_phone" TEXT NOT NULL,
    "contact_email" TEXT NOT NULL,
    "verification_status" TEXT NOT NULL DEFAULT 'PENDING',
    "verification_status_id" INTEGER,
    "verification_reason" TEXT,
    "decided_at" TIMESTAMPTZ,
    "decided_by" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "deleted_at" TIMESTAMPTZ,
    CONSTRAINT "TransitaireOrganization_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TransitaireOrganization_verification_status_idx"
    ON "TransitaireOrganization"("verification_status");
CREATE INDEX IF NOT EXISTS "TransitaireOrganization_deleted_at_idx"
    ON "TransitaireOrganization"("deleted_at");
CREATE INDEX IF NOT EXISTS "TransitaireOrganization_is_active_idx"
    ON "TransitaireOrganization"("is_active");

-- ============================================
-- ORGANIZATION_MEMBERS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS "OrganizationMember" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "permissions" TEXT[] NOT NULL DEFAULT '{}',
    "invited_by" UUID,
    "invited_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "joined_at" TIMESTAMPTZ,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationMember_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "TransitaireOrganization"("id") ON DELETE CASCADE,
    CONSTRAINT "OrganizationMember_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE,
    CONSTRAINT "OrganizationMember_organization_user_unique"
        UNIQUE ("organization_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "OrganizationMember_organization_id_idx"
    ON "OrganizationMember"("organization_id");
CREATE INDEX IF NOT EXISTS "OrganizationMember_user_id_idx"
    ON "OrganizationMember"("user_id");
CREATE INDEX IF NOT EXISTS "OrganizationMember_is_active_idx"
    ON "OrganizationMember"("is_active");

-- ============================================
-- UPDATE PROVIDER_PROFILES TO REFERENCE ORGANIZATION
-- ============================================
ALTER TABLE "ProviderProfile" ADD COLUMN IF NOT EXISTS "organization_id" UUID;

ALTER TABLE "ProviderProfile" ADD CONSTRAINT "ProviderProfile_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "TransitaireOrganization"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "ProviderProfile_organization_id_idx"
    ON "ProviderProfile"("organization_id");

-- ============================================
-- UPDATE EXECUTION_FILES TO REFERENCE ORGANIZATION
-- ============================================
ALTER TABLE "ExecutionFile" ADD COLUMN IF NOT EXISTS "organization_id" UUID;

ALTER TABLE "ExecutionFile" ADD CONSTRAINT "ExecutionFile_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "TransitaireOrganization"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "ExecutionFile_organization_id_idx"
    ON "ExecutionFile"("organization_id");

-- ============================================
-- UPDATE OFFERS TO REFERENCE ORGANIZATION (via provider profile)
-- ============================================
ALTER TABLE "Offer" ADD COLUMN IF NOT EXISTS "organization_id" UUID;

ALTER TABLE "Offer" ADD CONSTRAINT "Offer_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "TransitaireOrganization"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "Offer_organization_id_idx"
    ON "Offer"("organization_id");

-- ============================================
-- UPDATE PAYMENTS TO REFERENCE ORGANIZATION
-- ============================================
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "organization_id" UUID;

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "TransitaireOrganization"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "Payment_organization_id_idx"
    ON "Payment"("organization_id");

-- ============================================
-- ROW LEVEL SECURITY POLICIES
-- ============================================

-- TRANSITAIRE_ORGANIZATIONS RLS
ALTER TABLE "TransitaireOrganization" ENABLE ROW LEVEL SECURITY;

-- Super admins and ops managers can view all
CREATE POLICY "Admins can view all organizations" ON "TransitaireOrganization"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- Organization members can view their organization
CREATE POLICY "Members can view own organization" ON "TransitaireOrganization"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "TransitaireOrganization".id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can create organizations
CREATE POLICY "Admins can create organizations" ON "TransitaireOrganization"
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- Admins and organization owners can update
CREATE POLICY "Admins and owners can update organizations" ON "TransitaireOrganization"
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
        OR EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "TransitaireOrganization".id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
            AND om.role = 'OWNER'
        )
    );

-- ORGANIZATION_MEMBERS RLS
ALTER TABLE "OrganizationMember" ENABLE ROW LEVEL SECURITY;

-- Super admins and ops managers can view all
CREATE POLICY "Admins can view all members" ON "OrganizationMember"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- Members can view their own memberships
CREATE POLICY "Members can view own memberships" ON "OrganizationMember"
    FOR SELECT USING (
        "user_id" = auth.uid()
    );

-- Organization owners can view all members of their organization
CREATE POLICY "Owners can view organization members" ON "OrganizationMember"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om_owner
            WHERE om_owner.organization_id = "OrganizationMember".organization_id
            AND om_owner.user_id = auth.uid()
            AND om_owner.is_active = true
            AND om_owner.joined_at IS NOT NULL
            AND om_owner.role = 'OWNER'
        )
    );

-- Super admins can insert members
CREATE POLICY "Admins can insert members" ON "OrganizationMember"
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- Organization owners can manage members
CREATE POLICY "Owners can manage members" ON "OrganizationMember"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om_owner
            WHERE om_owner.organization_id = "OrganizationMember".organization_id
            AND om_owner.user_id = auth.uid()
            AND om_owner.is_active = true
            AND om_owner.joined_at IS NOT NULL
            AND om_owner.role = 'OWNER'
        )
    );

-- Users can accept invitations (update their own membership)
CREATE POLICY "Users can accept invitations" ON "OrganizationMember"
    FOR UPDATE USING (
        "user_id" = auth.uid()
        AND is_active = false
    )
    WITH CHECK (
        "user_id" = auth.uid()
    );

-- PROVIDER_PROFILES RLS - Update to include organization
ALTER TABLE "ProviderProfile" ENABLE ROW LEVEL SECURITY;

-- Users can view their own provider profile
CREATE POLICY "Users can view own provider profile" ON "ProviderProfile"
    FOR SELECT USING (
        "user_id" = auth.uid()
    );

-- Organization members can view profiles in their organization
CREATE POLICY "Organization members can view org profiles" ON "ProviderProfile"
    FOR SELECT USING (
        "organization_id" IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "ProviderProfile".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can view all
CREATE POLICY "Admins can view all provider profiles" ON "ProviderProfile"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- Users can update their own profile
CREATE POLICY "Users can update own provider profile" ON "ProviderProfile"
    FOR UPDATE USING (
        "user_id" = auth.uid()
    )
    WITH CHECK (
        "user_id" = auth.uid()
    );

-- Organization owners can update org profiles
CREATE POLICY "Owners can update org profiles" ON "ProviderProfile"
    FOR UPDATE USING (
        "organization_id" IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "ProviderProfile".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
            AND om.role = 'OWNER'
        )
    );

-- OFFERS RLS - Update to include organization
ALTER TABLE "Offer" ENABLE ROW LEVEL SECURITY;

-- Clients can view offers on their requests
CREATE POLICY "Clients can view offers on own requests" ON "Offer"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "Request" r
            WHERE r.id = "Offer"."requestId"
            AND r."clientId" = auth.uid()
            AND r.deleted_at IS NULL
        )
    );

-- Organization members can view offers from their organization
CREATE POLICY "Organization members can view org offers" ON "Offer"
    FOR SELECT USING (
        "organization_id" IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "Offer".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can view all
CREATE POLICY "Admins can view all offers" ON "Offer"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- EXECUTION_FILES RLS - Update to include organization
ALTER TABLE "ExecutionFile" ENABLE ROW LEVEL SECURITY;

-- Clients can view execution files on their requests
CREATE POLICY "Clients can view execution files on own requests" ON "ExecutionFile"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "Request" r
            WHERE r.id = "ExecutionFile"."requestId"
            AND r."clientId" = auth.uid()
            AND r.deleted_at IS NULL
        )
    );

-- Organization members can view execution files from their organization
CREATE POLICY "Organization members can view org execution files" ON "ExecutionFile"
    FOR SELECT USING (
        "organization_id" IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "ExecutionFile".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can view all
CREATE POLICY "Admins can view all execution files" ON "ExecutionFile"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
            AND u.deleted_at IS NULL
            AND u.status = 'ACTIVE'
        )
    );

-- PAYMENTS RLS - Update to include organization
ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;

-- Clients can view their own payments
CREATE POLICY "Clients can view own payments" ON "Payment"
    FOR SELECT USING (
        "clientId" = auth.uid()
    );

-- Organization members can view payments from their organization
CREATE POLICY "Organization members can view org payments" ON "Payment"
    FOR SELECT USING (
        "organization_id" IS NOT NULL AND
        EXISTS (
            SELECT 1 FROM "OrganizationMember" om
            WHERE om.organization_id = "Payment".organization_id
            AND om.user_id = auth.uid()
            AND om.is_active = true
            AND om.joined_at IS NOT NULL
        )
    );

-- Admins can view all
CREATE POLICY "Admins can view all payments" ON "Payment"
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
-- TRIGGERS FOR updated_at
-- ============================================

CREATE TRIGGER update_transitaireorganization_updated_at
    BEFORE UPDATE ON "TransitaireOrganization"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_organizationmember_updated_at
    BEFORE UPDATE ON "OrganizationMember"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- ============================================
-- AUDIT LOG TRIGGERS
-- ============================================

-- TransitaireOrganization audit trigger
CREATE OR REPLACE FUNCTION audit_transitaireorganization_changes()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "oldData", "newData")
    VALUES (
        COALESCE(
            (SELECT user_id FROM "OrganizationMember" WHERE organization_id = NEW.id AND role = 'OWNER' LIMIT 1),
            NEW."decidedBy",
            auth.uid()
        ),
        CASE
            WHEN OLD IS NULL THEN 'ORGANIZATION_CREATED'
            WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN 'ORGANIZATION_DELETED'
            ELSE 'ORGANIZATION_UPDATED'
        END,
        'TransitaireOrganization',
        NEW.id::text,
        CASE WHEN OLD IS NOT NULL THEN to_jsonb(OLD) ELSE NULL END,
        CASE WHEN NEW IS NOT NULL THEN to_jsonb(NEW) ELSE NULL END
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trigger_audit_transitaireorganization
    AFTER INSERT OR UPDATE OR DELETE ON "TransitaireOrganization"
    FOR EACH ROW EXECUTE FUNCTION audit_transitaireorganization_changes();

-- OrganizationMember audit trigger
CREATE OR REPLACE FUNCTION audit_organizationmember_changes()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO "AuditLog" ("actorId", "action", "entity", "entityId", "oldData", "newData")
    VALUES (
        COALESCE(
            (SELECT user_id FROM "OrganizationMember" WHERE organization_id = NEW.organization_id AND role = 'OWNER' LIMIT 1),
            auth.uid()
        ),
        CASE
            WHEN OLD IS NULL THEN 'MEMBER_ADDED'
            WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN 'MEMBER_REMOVED'
            ELSE 'MEMBER_UPDATED'
        END,
        'OrganizationMember',
        NEW.id::text,
        CASE WHEN OLD IS NOT NULL THEN to_jsonb(OLD) ELSE NULL END,
        CASE WHEN NEW IS NOT NULL THEN to_jsonb(NEW) ELSE NULL END
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trigger_audit_organizationmember
    AFTER INSERT OR UPDATE OR DELETE ON "OrganizationMember"
    FOR EACH ROW EXECUTE FUNCTION audit_organizationmember_changes();