-- W School V3 / Phase 1. Additive migration for PostgreSQL 12+.
-- No existing record is deleted or updated. Old fields and enum labels stay valid.
BEGIN;

ALTER TYPE "UserRole" ADD VALUE 'STUDENT';
ALTER TYPE "EducationLevel" ADD VALUE 'PRIMARY_6';
ALTER TYPE "EducationLevel" ADD VALUE 'PRIMARY_7';
ALTER TYPE "EducationLevel" ADD VALUE 'PRIMARY_8';
ALTER TYPE "EducationLevel" ADD VALUE 'GENERAL_SECONDARY';
ALTER TYPE "EducationLevel" ADD VALUE 'TECHNICAL_SECONDARY';
ALTER TYPE "EducationLevel" ADD VALUE 'VOCATIONAL_SCHOOL';
ALTER TYPE "EducationLevel" ADD VALUE 'BACHELOR';
ALTER TYPE "EducationLevel" ADD VALUE 'MASTER';
ALTER TYPE "EducationLevel" ADD VALUE 'PHD';
ALTER TYPE "EducationLevel" ADD VALUE 'ADULT_LEARNER';

ALTER TABLE "Student" ADD COLUMN "userId" TEXT;
ALTER TABLE "Teacher"
    ADD COLUMN "dateOfBirth" DATE,
    ADD COLUMN "address" TEXT,
    ADD COLUMN "teachingExperience" TEXT;

CREATE UNIQUE INDEX "Student_userId_key" ON "Student"("userId");
ALTER TABLE "Student" ADD CONSTRAINT "Student_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "RegistrationApplicantRole" AS ENUM ('STUDENT', 'TEACHER');
CREATE TYPE "RegistrationStatus" AS ENUM ('AWAITING_EMAIL_VERIFICATION', 'PENDING', 'APPROVED', 'DENIED');

CREATE TABLE "RegistrationRequest" (
    "id" TEXT NOT NULL,
    "applicantRole" "RegistrationApplicantRole" NOT NULL,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'AWAITING_EMAIL_VERIFICATION',
    "email" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "dateOfBirth" DATE NOT NULL,
    "address" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "educationLevel" "EducationLevel",
    "discoverySource" "DiscoverySource",
    "guardianFirstName" TEXT,
    "guardianLastName" TEXT,
    "guardianPhone" TEXT,
    "guardianEmail" TEXT,
    "guardianRelationship" "GuardianRelationship",
    "teachingExperience" TEXT,
    "cvStorageKey" TEXT,
    "cvOriginalName" TEXT,
    "cvSizeBytes" INTEGER,
    "emailVerificationTokenHash" TEXT,
    "emailVerificationExpiresAt" TIMESTAMP(3),
    "emailVerifiedAt" TIMESTAMP(3),
    "verificationEmailStatus" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "decisionEmailStatus" "NotificationStatus",
    "approvedUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RegistrationRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RegistrationRequest_normalized_email_check"
        CHECK ("email" = lower(btrim("email")) AND length("email") > 0),
    CONSTRAINT "RegistrationRequest_role_data_check" CHECK (
        ("applicantRole" = 'STUDENT' AND "educationLevel" IS NOT NULL
          AND "teachingExperience" IS NULL AND "cvStorageKey" IS NULL
          AND "cvOriginalName" IS NULL AND "cvSizeBytes" IS NULL)
        OR
        ("applicantRole" = 'TEACHER' AND "educationLevel" IS NULL AND "discoverySource" IS NULL
          AND "guardianFirstName" IS NULL AND "guardianLastName" IS NULL AND "guardianPhone" IS NULL
          AND "guardianEmail" IS NULL AND "guardianRelationship" IS NULL
          AND "teachingExperience" IS NOT NULL AND "cvStorageKey" IS NOT NULL
          AND "cvOriginalName" IS NOT NULL AND "cvSizeBytes" IS NOT NULL
          AND "cvSizeBytes" BETWEEN 1 AND 5242880)
    ),
    CONSTRAINT "RegistrationRequest_token_pair_check" CHECK (
        ("emailVerificationTokenHash" IS NULL) = ("emailVerificationExpiresAt" IS NULL)
        AND ("emailVerifiedAt" IS NULL OR "emailVerificationTokenHash" IS NULL)
    ),
    CONSTRAINT "RegistrationRequest_review_state_check" CHECK (
        ("status" = 'AWAITING_EMAIL_VERIFICATION' AND "emailVerifiedAt" IS NULL
          AND "reviewedById" IS NULL AND "reviewedAt" IS NULL AND "approvedUserId" IS NULL)
        OR
        ("status" = 'PENDING' AND "emailVerifiedAt" IS NOT NULL
          AND "reviewedById" IS NULL AND "reviewedAt" IS NULL AND "approvedUserId" IS NULL)
        OR
        ("status" = 'APPROVED' AND "emailVerifiedAt" IS NOT NULL
          AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "approvedUserId" IS NOT NULL)
        OR
        ("status" = 'DENIED' AND "emailVerifiedAt" IS NOT NULL
          AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "approvedUserId" IS NULL)
    )
);

CREATE TABLE "RegistrationRequestSubject" (
    "requestId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    CONSTRAINT "RegistrationRequestSubject_pkey" PRIMARY KEY ("requestId", "subjectId")
);

CREATE TABLE "AccountActivation" (
    "userId" TEXT NOT NULL,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "passwordChangedAt" TIMESTAMP(3),
    "emailStatus" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "emailAttempts" INTEGER NOT NULL DEFAULT 0,
    "emailSentAt" TIMESTAMP(3),
    "lastDeliveryError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccountActivation_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "AccountActivation_expiry_check" CHECK ("expiresAt" > "issuedAt"),
    CONSTRAINT "AccountActivation_attempts_check" CHECK ("emailAttempts" >= 0),
    CONSTRAINT "AccountActivation_password_state_check" CHECK (
        ("mustChangePassword" AND "passwordChangedAt" IS NULL)
        OR (NOT "mustChangePassword" AND "passwordChangedAt" IS NOT NULL)
    )
);

-- PostgreSQL partial uniqueness: retain denied applications as history while
-- preventing concurrent open applications for the same normalized email.
-- Prisma 6.19 does not model this partial index; keep it in later migrations.
CREATE UNIQUE INDEX "RegistrationRequest_active_email_key" ON "RegistrationRequest"("email")
    WHERE "status" <> 'DENIED';
CREATE UNIQUE INDEX "RegistrationRequest_cvStorageKey_key" ON "RegistrationRequest"("cvStorageKey");
CREATE UNIQUE INDEX "RegistrationRequest_emailVerificationTokenHash_key" ON "RegistrationRequest"("emailVerificationTokenHash");
CREATE UNIQUE INDEX "RegistrationRequest_approvedUserId_key" ON "RegistrationRequest"("approvedUserId");
CREATE INDEX "RegistrationRequest_branchId_status_createdAt_idx" ON "RegistrationRequest"("branchId", "status", "createdAt");
CREATE INDEX "RegistrationRequest_email_idx" ON "RegistrationRequest"("email");
CREATE INDEX "RegistrationRequest_reviewedById_idx" ON "RegistrationRequest"("reviewedById");
CREATE INDEX "RegistrationRequestSubject_subjectId_idx" ON "RegistrationRequestSubject"("subjectId");
CREATE INDEX "AccountActivation_emailStatus_expiresAt_idx" ON "AccountActivation"("emailStatus", "expiresAt");

ALTER TABLE "RegistrationRequest" ADD CONSTRAINT "RegistrationRequest_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegistrationRequest" ADD CONSTRAINT "RegistrationRequest_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegistrationRequest" ADD CONSTRAINT "RegistrationRequest_approvedUserId_fkey"
    FOREIGN KEY ("approvedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegistrationRequestSubject" ADD CONSTRAINT "RegistrationRequestSubject_requestId_fkey"
    FOREIGN KEY ("requestId") REFERENCES "RegistrationRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RegistrationRequestSubject" ADD CONSTRAINT "RegistrationRequestSubject_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AccountActivation" ADD CONSTRAINT "AccountActivation_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
