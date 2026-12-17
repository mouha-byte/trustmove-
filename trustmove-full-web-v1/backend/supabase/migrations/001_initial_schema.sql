-- TrustMove Supabase Migration: Initial Schema
-- This migration creates all tables, indexes, RLS policies, and functions
-- Run this in Supabase SQL Editor or via Supabase CLI

-- ============================================
-- EXTENSIONS
-- ============================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================
-- ENUMS
-- ============================================
CREATE TYPE "RoleCode" AS ENUM ('CLIENT', 'TRANSITAIRE', 'TRANSPORTEUR', 'RESPONSABLE_OPERATIONS', 'SUPER_ADMIN');
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'PENDING_VERIFICATION', 'SUSPENDED', 'DISABLED');
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "TransitStep" AS ENUM ('CREATED', 'DOCUMENTS_SUBMITTED', 'DOCUMENTS_VERIFIED', 'VISIT_SCHEDULED', 'VISIT_COMPLETED', 'ADMISSIBLE_CONFORME', 'DUTIES_CALCULATED', 'PAYMENT_PENDING', 'PAYMENT_COMPLETED', 'RELEASED', 'CLOSED');
CREATE TYPE "TransportStep" AS ENUM ('ORDER_PLACED', 'SHIPPED', 'IN_TRANSIT', 'PAYMENT_COMPLETED', 'CLOSED');
CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'REFUNDED');
CREATE TYPE "PaymentType" AS ENUM ('ONLINE', 'LOCAL');
CREATE TYPE "RequestType" AS ENUM ('TRANSIT', 'TRANSPORT');
CREATE TYPE "ExecutionDossierStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CLOSED');
CREATE TYPE "ExecutionStageStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED');

-- ============================================
-- TABLES
-- ============================================

-- Roles table
CREATE TABLE "Role" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "code" "RoleCode" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Role_code_key" ON "Role"("code");

-- Users table
CREATE TABLE "User" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "email" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "phone" TEXT,
    "normalizedPhone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "role" "RoleCode" NOT NULL DEFAULT 'CLIENT',
    "preferredLanguage" TEXT NOT NULL DEFAULT 'fr',
    "status" "AccountStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMPTZ,
    "emailVerifiedAt" TIMESTAMPTZ,
    "phoneVerifiedAt" TIMESTAMPTZ,
    "companyName" TEXT,
    "taxId" TEXT,
    "patente" TEXT,
    "commerceRegister" TEXT,
    "zone" TEXT,
    "services" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "User_normalizedEmail_key" ON "User"("normalizedEmail");
CREATE UNIQUE INDEX "User_normalizedPhone_key" ON "User"("normalizedPhone");
CREATE INDEX "User_status_idx" ON "User"("status");
CREATE INDEX "User_role_idx" ON "User"("role");

-- UserRole table (many-to-many)
CREATE TABLE "UserRole" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "assignedBy" UUID,
    "assignedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserRole_userId_roleId_key" ON "UserRole"("userId", "roleId");
CREATE INDEX "UserRole_userId_idx" ON "UserRole"("userId");
CREATE INDEX "UserRole_roleId_idx" ON "UserRole"("roleId");

-- Sessions table (refresh tokens)
CREATE TABLE "Session" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "tokenFamily" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "revokedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "lastUsedAt" TIMESTAMPTZ,
    "userAgent" TEXT,
    "deviceLabel" TEXT,
    "ipAddress" TEXT,
    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Session_userId_idx" ON "Session"("userId");
CREATE INDEX "Session_tokenFamily_idx" ON "Session"("tokenFamily");
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- PasswordResetToken table
CREATE TABLE "PasswordResetToken" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- ProfessionalProfile table
CREATE TABLE "ProfessionalProfile" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "businessName" TEXT,
    "registrationNumber" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verificationReason" TEXT,
    "verifiedBy" UUID,
    "verifiedAt" TIMESTAMPTZ,
    "documents" JSONB,
    "zone" TEXT,
    "services" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "ProfessionalProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProfessionalProfile_userId_key" ON "ProfessionalProfile"("userId");
CREATE INDEX "ProfessionalProfile_verificationStatus_idx" ON "ProfessionalProfile"("verificationStatus");

-- Transit table
CREATE TABLE "Transit" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reference" TEXT NOT NULL,
    "clientId" UUID NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "portAirport" TEXT NOT NULL,
    "commercialValue" DECIMAL(15,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "invoiceValue" DECIMAL(15,2),
    "goodsType" TEXT NOT NULL,
    "step" "TransitStep" NOT NULL DEFAULT 'CREATED',
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Transit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Transit_reference_key" ON "Transit"("reference");
CREATE INDEX "Transit_clientId_idx" ON "Transit"("clientId");
CREATE INDEX "Transit_step_idx" ON "Transit"("step");

-- Transport table
CREATE TABLE "Transport" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reference" TEXT NOT NULL,
    "clientId" UUID NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "weightKg" DECIMAL(10,2) NOT NULL,
    "volumeM3" DECIMAL(10,2),
    "factoryOrder" TEXT,
    "step" "TransportStep" NOT NULL DEFAULT 'ORDER_PLACED',
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Transport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Transport_reference_key" ON "Transport"("reference");
CREATE INDEX "Transport_clientId_idx" ON "Transport"("clientId");
CREATE INDEX "Transport_step_idx" ON "Transport"("step");

-- Offer table
CREATE TABLE "Offer" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "requestType" "RequestType" NOT NULL,
    "requestId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "validUntil" TIMESTAMPTZ NOT NULL,
    "selectedAt" TIMESTAMPTZ,
    "notes" TEXT,
    "transitId" UUID,
    "transportId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Offer_requestType_requestId_idx" ON "Offer"("requestType", "requestId");
CREATE INDEX "Offer_providerId_idx" ON "Offer"("providerId");
CREATE INDEX "Offer_status_idx" ON "Offer"("status");
CREATE INDEX "Offer_validUntil_idx" ON "Offer"("validUntil");
CREATE INDEX "Offer_transitId_idx" ON "Offer"("transitId");
CREATE INDEX "Offer_transportId_idx" ON "Offer"("transportId");

-- Payment table
CREATE TABLE "Payment" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reference" TEXT NOT NULL,
    "requestType" "RequestType" NOT NULL,
    "requestId" UUID NOT NULL,
    "payerId" UUID NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "trustMoveShare" DECIMAL(10,2) NOT NULL,
    "providerShare" DECIMAL(10,2) NOT NULL,
    "type" "PaymentType" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMPTZ,
    "webhookReceived" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "transitId" UUID,
    "transportId" UUID,
    "offerId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Payment_reference_key" ON "Payment"("reference");
CREATE INDEX "Payment_payerId_idx" ON "Payment"("payerId");
CREATE INDEX "Payment_status_idx" ON "Payment"("status");
CREATE INDEX "Payment_requestType_requestId_idx" ON "Payment"("requestType", "requestId");

-- CustomsTariff table
CREATE TABLE "CustomsTariff" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "goodsType" TEXT NOT NULL,
    "hsCode" TEXT,
    "rate" DECIMAL(5,4) NOT NULL,
    "minValue" DECIMAL(15,2),
    "maxValue" DECIMAL(15,2),
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "CustomsTariff_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomsTariff_goodsType_idx" ON "CustomsTariff"("goodsType");
CREATE INDEX "CustomsTariff_hsCode_idx" ON "CustomsTariff"("hsCode");
CREATE INDEX "CustomsTariff_isActive_idx" ON "CustomsTariff"("isActive");

-- AdminSetting table
CREATE TABLE "AdminSetting" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "updatedBy" UUID,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "AdminSetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminSetting_key_key" ON "AdminSetting"("key");

-- AuditLog table
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "beforeData" JSONB,
    "afterData" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- Notification table
CREATE TABLE "Notification" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Notification_userId_idx" ON "Notification"("userId");
CREATE INDEX "Notification_read_idx" ON "Notification"("read");

-- Document table
CREATE TABLE "Document" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "originalName" TEXT NOT NULL,
    "storageName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "requestType" "RequestType" NOT NULL,
    "requestId" UUID NOT NULL,
    "uploadedBy" UUID NOT NULL,
    "isValid" BOOLEAN NOT NULL DEFAULT false,
    "transitId" UUID,
    "transportId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Document_storageName_key" ON "Document"("storageName");
CREATE INDEX "Document_requestType_requestId_idx" ON "Document"("requestType", "requestId");
CREATE INDEX "Document_uploadedBy_idx" ON "Document"("uploadedBy");
CREATE INDEX "Document_category_idx" ON "Document"("category");
CREATE INDEX "Document_isValid_idx" ON "Document"("isValid");
CREATE INDEX "Document_transitId_idx" ON "Document"("transitId");
CREATE INDEX "Document_transportId_idx" ON "Document"("transportId");

-- OfferFee table
CREATE TABLE "OfferFee" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "offerId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "OfferFee_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OfferFee_offerId_key" ON "OfferFee"("offerId");
CREATE INDEX "OfferFee_offerId_idx" ON "OfferFee"("offerId");

-- OfferInclusion table
CREATE TABLE "OfferInclusion" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "offerId" UUID NOT NULL,
    "inclusionItemId" UUID,
    "label" TEXT NOT NULL,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "OfferInclusion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OfferInclusion_offerId_idx" ON "OfferInclusion"("offerId");
CREATE INDEX "OfferInclusion_inclusionItemId_idx" ON "OfferInclusion"("inclusionItemId");

-- InclusionItem table
CREATE TABLE "InclusionItem" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "InclusionItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InclusionItem_code_key" ON "InclusionItem"("code");
CREATE INDEX "InclusionItem_category_idx" ON "InclusionItem"("category");
CREATE INDEX "InclusionItem_isActive_idx" ON "InclusionItem"("isActive");

-- StageTemplate table
CREATE TABLE "StageTemplate" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stageNumber" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "StageTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StageTemplate_code_key" ON "StageTemplate"("code");
CREATE INDEX "StageTemplate_stageNumber_idx" ON "StageTemplate"("stageNumber");
CREATE INDEX "StageTemplate_category_idx" ON "StageTemplate"("category");
CREATE INDEX "StageTemplate_isActive_idx" ON "StageTemplate"("isActive");

-- ExecutionDossier table
CREATE TABLE "ExecutionDossier" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reference" TEXT NOT NULL,
    "transitId" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "acceptedAt" TIMESTAMPTZ,
    "closedAt" TIMESTAMPTZ,
    "currentStage" INTEGER NOT NULL DEFAULT 1,
    "totalStages" INTEGER NOT NULL DEFAULT 11,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "ExecutionDossier_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExecutionDossier_reference_key" ON "ExecutionDossier"("reference");
CREATE UNIQUE INDEX "ExecutionDossier_transitId_key" ON "ExecutionDossier"("transitId");
CREATE UNIQUE INDEX "ExecutionDossier_offerId_key" ON "ExecutionDossier"("offerId");
CREATE INDEX "ExecutionDossier_clientId_idx" ON "ExecutionDossier"("clientId");
CREATE INDEX "ExecutionDossier_providerId_idx" ON "ExecutionDossier"("providerId");
CREATE INDEX "ExecutionDossier_reference_idx" ON "ExecutionDossier"("reference");

-- ExecutionStage table
CREATE TABLE "ExecutionStage" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "dossierId" UUID NOT NULL,
    "stageTemplateId" UUID,
    "stageNumber" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMPTZ,
    "completedAt" TIMESTAMPTZ,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "remarks" TEXT,
    "exception" TEXT,
    "updatedBy" UUID,
    CONSTRAINT "ExecutionStage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExecutionStage_dossierId_idx" ON "ExecutionStage"("dossierId");
CREATE INDEX "ExecutionStage_stageNumber_idx" ON "ExecutionStage"("stageNumber");
CREATE INDEX "ExecutionStage_status_idx" ON "ExecutionStage"("status");

-- ExecutionStageHistory table
CREATE TABLE "ExecutionStageHistory" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "stageId" UUID NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "remarks" TEXT,
    "exception" TEXT,
    "changedBy" UUID,
    "changedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "ExecutionStageHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExecutionStageHistory_stageId_idx" ON "ExecutionStageHistory"("stageId");
CREATE INDEX "ExecutionStageHistory_changedAt_idx" ON "ExecutionStageHistory"("changedAt");

-- PaymentEvent table
CREATE TABLE "PaymentEvent" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "paymentId" UUID NOT NULL,
    "eventType" TEXT NOT NULL,
    "statusFrom" TEXT,
    "statusTo" TEXT NOT NULL,
    "reference" TEXT,
    "provider" TEXT,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PaymentEvent_paymentId_idx" ON "PaymentEvent"("paymentId");
CREATE INDEX "PaymentEvent_createdAt_idx" ON "PaymentEvent"("createdAt");

-- FailedLoginAttempt table
CREATE TABLE "FailedLoginAttempt" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "identifier" TEXT NOT NULL,
    "userId" UUID,
    "ipAddress" TEXT,
    "attemptedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT "FailedLoginAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FailedLoginAttempt_identifier_idx" ON "FailedLoginAttempt"("identifier");
CREATE INDEX "FailedLoginAttempt_attemptedAt_idx" ON "FailedLoginAttempt"("attemptedAt");
CREATE INDEX "FailedLoginAttempt_userId_idx" ON "FailedLoginAttempt"("userId");

-- ============================================
-- FOREIGN KEYS
-- ============================================
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_assignedBy_fkey" FOREIGN KEY ("assignedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfessionalProfile" ADD CONSTRAINT "ProfessionalProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProfessionalProfile" ADD CONSTRAINT "ProfessionalProfile_verifiedBy_fkey" FOREIGN KEY ("verifiedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Transit" ADD CONSTRAINT "Transit_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transport" ADD CONSTRAINT "Transport_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Offer" ADD CONSTRAINT "Offer_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_transitId_fkey" FOREIGN KEY ("transitId") REFERENCES "Transit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "Transport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_transitId_fkey" FOREIGN KEY ("transitId") REFERENCES "Transit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "Transport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Document" ADD CONSTRAINT "Document_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Document" ADD CONSTRAINT "Document_transitId_fkey" FOREIGN KEY ("transitId") REFERENCES "Transit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Document" ADD CONSTRAINT "Document_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "Transport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OfferFee" ADD CONSTRAINT "OfferFee_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OfferInclusion" ADD CONSTRAINT "OfferInclusion_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfferInclusion" ADD CONSTRAINT "OfferInclusion_inclusionItemId_fkey" FOREIGN KEY ("inclusionItemId") REFERENCES "InclusionItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ExecutionDossier" ADD CONSTRAINT "ExecutionDossier_transitId_fkey" FOREIGN KEY ("transitId") REFERENCES "Transit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExecutionDossier" ADD CONSTRAINT "ExecutionDossier_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExecutionDossier" ADD CONSTRAINT "ExecutionDossier_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExecutionDossier" ADD CONSTRAINT "ExecutionDossier_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ExecutionStage" ADD CONSTRAINT "ExecutionStage_dossierId_fkey" FOREIGN KEY ("dossierId") REFERENCES "ExecutionDossier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExecutionStage" ADD CONSTRAINT "ExecutionStage_stageTemplateId_fkey" FOREIGN KEY ("stageTemplateId") REFERENCES "StageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ExecutionStage" ADD CONSTRAINT "ExecutionStage_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ExecutionStageHistory" ADD CONSTRAINT "ExecutionStageHistory_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "ExecutionStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExecutionStageHistory" ADD CONSTRAINT "ExecutionStageHistory_changedBy_fkey" FOREIGN KEY ("changedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FailedLoginAttempt" ADD CONSTRAINT "FailedLoginAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================
-- Enable RLS on all tables
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserRole" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PasswordResetToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProfessionalProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Transit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Transport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Offer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CustomsTariff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdminSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OfferFee" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OfferInclusion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InclusionItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StageTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExecutionDossier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExecutionStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExecutionStageHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FailedLoginAttempt" ENABLE ROW LEVEL SECURITY;

-- Service role has full access (bypasses RLS)
-- Authenticated users have access based on policies below

-- User policies
CREATE POLICY "Users can view own profile" ON "User"
    FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON "User"
    FOR UPDATE USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

CREATE POLICY "Admins can view all users" ON "User"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Role policies (read-only for authenticated users)
CREATE POLICY "Authenticated users can view roles" ON "Role"
    FOR SELECT USING (auth.role() = 'authenticated');

-- UserRole policies
CREATE POLICY "Users can view own roles" ON "UserRole"
    FOR SELECT USING (auth.uid() = userId);

CREATE POLICY "Admins can manage user roles" ON "UserRole"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Session policies
CREATE POLICY "Users can view own sessions" ON "Session"
    FOR SELECT USING (auth.uid() = userId);

CREATE POLICY "Users can revoke own sessions" ON "Session"
    FOR UPDATE USING (auth.uid() = userId)
    WITH CHECK (auth.uid() = userId);

-- PasswordResetToken policies
CREATE POLICY "Users can view own reset tokens" ON "PasswordResetToken"
    FOR SELECT USING (auth.uid() = userId);

-- ProfessionalProfile policies
CREATE POLICY "Users can view own professional profile" ON "ProfessionalProfile"
    FOR SELECT USING (auth.uid() = userId);

CREATE POLICY "Users can update own professional profile" ON "ProfessionalProfile"
    FOR UPDATE USING (auth.uid() = userId)
    WITH CHECK (auth.uid() = userId);

CREATE POLICY "Admins can view all professional profiles" ON "ProfessionalProfile"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

CREATE POLICY "Admins can update professional profiles" ON "ProfessionalProfile"
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Transit policies
CREATE POLICY "Clients can view own transits" ON "Transit"
    FOR SELECT USING (
        auth.uid() = clientId
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
        OR (
            EXISTS (
                SELECT 1 FROM "User" u
                WHERE u.id = auth.uid()
                AND u.role = 'TRANSITAIRE'
            )
            AND zone IN (
                SELECT zone FROM "Transit" t WHERE t.id = "Transit".id
            )
        )
    );

CREATE POLICY "Clients can create transits" ON "Transit"
    FOR INSERT WITH CHECK (auth.uid() = clientId);

CREATE POLICY "Clients can update own transits" ON "Transit"
    FOR UPDATE USING (auth.uid() = clientId)
    WITH CHECK (auth.uid() = clientId);

CREATE POLICY "Admins can manage all transits" ON "Transit"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Transport policies (similar to Transit)
CREATE POLICY "Clients can view own transports" ON "Transport"
    FOR SELECT USING (
        auth.uid() = clientId
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

CREATE POLICY "Clients can create transports" ON "Transport"
    FOR INSERT WITH CHECK (auth.uid() = clientId);

CREATE POLICY "Clients can update own transports" ON "Transport"
    FOR UPDATE USING (auth.uid() = clientId)
    WITH CHECK (auth.uid() = clientId);

CREATE POLICY "Admins can manage all transports" ON "Transport"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Offer policies
CREATE POLICY "Providers can view own offers" ON "Offer"
    FOR SELECT USING (
        auth.uid() = providerId
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
        OR (
            EXISTS (
                SELECT 1 FROM "User" u
                WHERE u.id = auth.uid()
                AND u.role = 'CLIENT'
            )
            AND requestId IN (
                SELECT id FROM "Transit" WHERE clientId = auth.uid()
                UNION
                SELECT id FROM "Transport" WHERE clientId = auth.uid()
            )
        )
    );

CREATE POLICY "Providers can create offers" ON "Offer"
    FOR INSERT WITH CHECK (auth.uid() = providerId);

CREATE POLICY "Providers can update own pending offers" ON "Offer"
    FOR UPDATE USING (auth.uid() = providerId AND status = 'PENDING')
    WITH CHECK (auth.uid() = providerId);

CREATE POLICY "Clients can accept offers on own requests" ON "Offer"
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM "Transit" t WHERE t.id = requestId AND t.clientId = auth.uid()
            UNION
            SELECT 1 FROM "Transport" t WHERE t.id = requestId AND t.clientId = auth.uid()
        )
    )
    WITH CHECK (status = 'ACCEPTED');

CREATE POLICY "Admins can manage all offers" ON "Offer"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Payment policies
CREATE POLICY "Users can view own payments" ON "Payment"
    FOR SELECT USING (
        auth.uid() = payerId
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
        OR (
            EXISTS (
                SELECT 1 FROM "Transit" t WHERE t.id = transitId AND t.clientId = auth.uid()
                UNION
                SELECT 1 FROM "Transport" t WHERE t.id = transportId AND t.clientId = auth.uid()
            )
        )
    );

CREATE POLICY "Users can create payments" ON "Payment"
    FOR INSERT WITH CHECK (auth.uid() = payerId);

CREATE POLICY "Admins can manage all payments" ON "Payment"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- CustomsTariff policies (public read, admin write)
CREATE POLICY "Anyone can view active tariffs" ON "CustomsTariff"
    FOR SELECT USING (isActive = true);

CREATE POLICY "Admins can manage tariffs" ON "CustomsTariff"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- AdminSetting policies
CREATE POLICY "Admins can manage settings" ON "AdminSetting"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- AuditLog policies
CREATE POLICY "Admins can view audit logs" ON "AuditLog"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- Notification policies
CREATE POLICY "Users can view own notifications" ON "Notification"
    FOR SELECT USING (auth.uid() = userId);

CREATE POLICY "Users can mark own notifications read" ON "Notification"
    FOR UPDATE USING (auth.uid() = userId)
    WITH CHECK (auth.uid() = userId);

-- Document policies
CREATE POLICY "Users can view own documents" ON "Document"
    FOR SELECT USING (
        auth.uid() = uploadedBy
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
        OR (
            EXISTS (
                SELECT 1 FROM "Transit" t WHERE t.id = transitId AND t.clientId = auth.uid()
                UNION
                SELECT 1 FROM "Transport" t WHERE t.id = transportId AND t.clientId = auth.uid()
            )
        )
    );

CREATE POLICY "Users can upload documents" ON "Document"
    FOR INSERT WITH CHECK (auth.uid() = uploadedBy);

-- OfferFee policies
CREATE POLICY "Providers can manage own offer fees" ON "OfferFee"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "Offer" o WHERE o.id = offerId AND o.providerId = auth.uid()
        )
    );

CREATE POLICY "Admins can manage all offer fees" ON "OfferFee"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- OfferInclusion policies
CREATE POLICY "Providers can manage own offer inclusions" ON "OfferInclusion"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "Offer" o WHERE o.id = offerId AND o.providerId = auth.uid()
        )
    );

CREATE POLICY "Admins can manage all offer inclusions" ON "OfferInclusion"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- InclusionItem policies
CREATE POLICY "Anyone can view active inclusion items" ON "InclusionItem"
    FOR SELECT USING (isActive = true);

CREATE POLICY "Admins can manage inclusion items" ON "InclusionItem"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- StageTemplate policies
CREATE POLICY "Anyone can view active stage templates" ON "StageTemplate"
    FOR SELECT USING (isActive = true);

CREATE POLICY "Admins can manage stage templates" ON "StageTemplate"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- ExecutionDossier policies
CREATE POLICY "Participants can view own dossiers" ON "ExecutionDossier"
    FOR SELECT USING (
        auth.uid() = clientId
        OR auth.uid() = providerId
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

CREATE POLICY "System can create dossiers" ON "ExecutionDossier"
    FOR INSERT WITH CHECK (true);

CREATE POLICY "Providers can update own dossiers" ON "ExecutionDossier"
    FOR UPDATE USING (auth.uid() = providerId)
    WITH CHECK (auth.uid() = providerId);

CREATE POLICY "Admins can manage all dossiers" ON "ExecutionDossier"
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- ExecutionStage policies
CREATE POLICY "Participants can view dossier stages" ON "ExecutionStage"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "ExecutionDossier" d
            WHERE d.id = dossierId
            AND (d.clientId = auth.uid() OR d.providerId = auth.uid())
        )
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

CREATE POLICY "Providers can update stages" ON "ExecutionStage"
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM "ExecutionDossier" d
            WHERE d.id = dossierId AND d.providerId = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM "ExecutionDossier" d
            WHERE d.id = dossierId AND d.providerId = auth.uid()
        )
    );

-- ExecutionStageHistory policies
CREATE POLICY "Participants can view stage history" ON "ExecutionStageHistory"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "ExecutionStage" s
            JOIN "ExecutionDossier" d ON d.id = s.dossierId
            WHERE s.id = stageId
            AND (d.clientId = auth.uid() OR d.providerId = auth.uid())
        )
        OR EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- PaymentEvent policies
CREATE POLICY "Users can view related payment events" ON "PaymentEvent"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "Payment" p
            WHERE p.id = paymentId
            AND (p.payerId = auth.uid()
                OR EXISTS (
                    SELECT 1 FROM "User" u
                    WHERE u.id = auth.uid()
                    AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
                ))
        )
    );

-- FailedLoginAttempt policies
CREATE POLICY "Admins can view failed login attempts" ON "FailedLoginAttempt"
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM "User" u
            WHERE u.id = auth.uid()
            AND u.role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS')
        )
    );

-- ============================================
-- TRIGGERS FOR UPDATED_AT
-- ============================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updatedAt = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_role_updated_at BEFORE UPDATE ON "Role"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_user_updated_at BEFORE UPDATE ON "User"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_userrole_updated_at BEFORE UPDATE ON "UserRole"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_session_updated_at BEFORE UPDATE ON "Session"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_professional_profile_updated_at BEFORE UPDATE ON "ProfessionalProfile"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_transit_updated_at BEFORE UPDATE ON "Transit"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_transport_updated_at BEFORE UPDATE ON "Transport"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_offer_updated_at BEFORE UPDATE ON "Offer"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_payment_updated_at BEFORE UPDATE ON "Payment"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_customs_tariff_updated_at BEFORE UPDATE ON "CustomsTariff"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_admin_setting_updated_at BEFORE UPDATE ON "AdminSetting"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_execution_dossier_updated_at BEFORE UPDATE ON "ExecutionDossier"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

CREATE TRIGGER update_execution_stage_updated_at BEFORE UPDATE ON "ExecutionStage"
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- ============================================
-- SEED DEFAULT ROLES
-- ============================================
INSERT INTO "Role" ("code", "name", "description") VALUES
('CLIENT', 'Client', 'Regular client user'),
('TRANSITAIRE', 'Transitaire', 'Customs broker / freight forwarder'),
('TRANSPORTEUR', 'Transporteur', 'Carrier / transporter'),
('RESPONSABLE_OPERATIONS', 'Responsable Opérations', 'Operations manager'),
('SUPER_ADMIN', 'Super Administrateur', 'Super administrator with full access')
ON CONFLICT ("code") DO NOTHING;

-- ============================================
-- HELPER FUNCTIONS
-- ============================================
-- Function to get current user's role
CREATE OR REPLACE FUNCTION get_current_user_role()
RETURNS "RoleCode" AS $$
DECLARE
    user_role "RoleCode";
BEGIN
    SELECT u.role INTO user_role
    FROM "User" u
    WHERE u.id = auth.uid();
    RETURN user_role;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to check if current user is admin
CREATE OR REPLACE FUNCTION is_current_user_admin()
RETURNS BOOLEAN AS $$
DECLARE
    user_role "RoleCode";
BEGIN
    SELECT u.role INTO user_role
    FROM "User" u
    WHERE u.id = auth.uid();
    RETURN user_role IN ('SUPER_ADMIN', 'RESPONSABLE_OPERATIONS');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to generate reference numbers
CREATE OR REPLACE FUNCTION generate_reference(prefix TEXT)
RETURNS TEXT AS $$
BEGIN
    RETURN prefix || '-' || to_char(NOW(), 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 8);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- GRANTS
-- ============================================
-- Grant usage on schemas
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Grant all on tables to service_role (for backend)
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;