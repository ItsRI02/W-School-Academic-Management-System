-- Weekly teacher reports, their review history, the email outbox, and course
-- specialization. Purely additive: five new enum types, one nullable column on
-- "Course", and three new tables. No existing row is rewritten and no existing
-- column, constraint or index is changed, so it is safe to apply to a live database.

-- CreateEnum
CREATE TYPE "Specialization" AS ENUM ('CODING', 'ROBOTICS', 'LANGUAGES');

-- CreateEnum
CREATE TYPE "WeeklyReportStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'RETURNED', 'RESUBMITTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "WeeklyReportEventType" AS ENUM ('SUBMITTED', 'RETURNED', 'RESUBMITTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "SheetSyncStatus" AS ENUM ('NOT_SYNCED', 'PENDING', 'SYNCING', 'SYNCED', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "specialization" "Specialization";

-- CreateTable
CREATE TABLE "WeeklyReport" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "weekStart" DATE NOT NULL,
    "status" "WeeklyReportStatus" NOT NULL DEFAULT 'DRAFT',
    "isLate" BOOLEAN NOT NULL DEFAULT false,
    "previousSessionDate" DATE,
    "previousContent" TEXT,
    "previousGoals" TEXT,
    "previousProgress" INTEGER,
    "previousProblems" TEXT,
    "previousNotes" TEXT,
    "nextSessionDate" DATE,
    "nextContent" TEXT,
    "nextGoals" TEXT,
    "nextMaterials" TEXT,
    "firstSubmittedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "sheetSyncStatus" "SheetSyncStatus" NOT NULL DEFAULT 'NOT_SYNCED',
    "sheetSyncAttempts" INTEGER NOT NULL DEFAULT 0,
    "sheetSyncError" TEXT,
    "sheetSyncNextAttemptAt" TIMESTAMP(3),
    "sheetSyncClaimedAt" TIMESTAMP(3),
    "sheetSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyReportEvent" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "type" "WeeklyReportEventType" NOT NULL,
    "actorId" TEXT,
    "note" TEXT,
    "snapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeeklyReportEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "recipientEmail" TEXT,
    "recipientName" TEXT,
    "recipientId" TEXT,
    "data" JSONB NOT NULL,
    "reportId" TEXT,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeeklyReport_weekStart_status_idx" ON "WeeklyReport"("weekStart", "status");

-- CreateIndex
CREATE INDEX "WeeklyReport_groupId_weekStart_idx" ON "WeeklyReport"("groupId", "weekStart");

-- CreateIndex
CREATE INDEX "WeeklyReport_teacherId_weekStart_idx" ON "WeeklyReport"("teacherId", "weekStart");

-- CreateIndex
CREATE INDEX "WeeklyReport_sheetSyncStatus_sheetSyncNextAttemptAt_idx" ON "WeeklyReport"("sheetSyncStatus", "sheetSyncNextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyReport_teacherId_groupId_subjectId_weekStart_key" ON "WeeklyReport"("teacherId", "groupId", "subjectId", "weekStart");

-- CreateIndex
CREATE INDEX "WeeklyReportEvent_reportId_createdAt_idx" ON "WeeklyReportEvent"("reportId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_status_nextAttemptAt_idx" ON "Notification"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "Notification_reportId_idx" ON "Notification"("reportId");

-- CreateIndex
CREATE INDEX "Notification_type_createdAt_idx" ON "Notification"("type", "createdAt");

-- AddForeignKey
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyReportEvent" ADD CONSTRAINT "WeeklyReportEvent_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "WeeklyReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyReportEvent" ADD CONSTRAINT "WeeklyReportEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "WeeklyReport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

