-- Teachers V2: teacher login accounts (User 1—1 Teacher), teacher roles,
-- rank lookup, score, and session observations.
--
-- Additive only: no existing row is rewritten. Existing teachers keep
-- userId / rankId / score = NULL and stay fully valid.

ALTER TYPE "UserRole" ADD VALUE 'TEACHER';
ALTER TYPE "UserRole" ADD VALUE 'PEDAGOGIES';
ALTER TYPE "UserRole" ADD VALUE 'ROBOTICS_MANAGER';
ALTER TYPE "UserRole" ADD VALUE 'CODING_MANAGER';
ALTER TYPE "UserRole" ADD VALUE 'LANGUAGES_MANAGER';

-- AlterTable
ALTER TABLE "Teacher" ADD COLUMN     "rankId" TEXT,
ADD COLUMN     "score" INTEGER,
ADD COLUMN     "userId" TEXT;

-- CreateTable
CREATE TABLE "TeacherRank" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherRank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Observation" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "courseSessionId" TEXT,
    "date" DATE NOT NULL,
    "goals" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "problems" TEXT,
    "progress" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Observation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherRank_name_key" ON "TeacherRank"("name");

-- CreateIndex
CREATE INDEX "Observation_teacherId_date_idx" ON "Observation"("teacherId", "date");

-- CreateIndex
CREATE INDEX "Observation_groupId_date_idx" ON "Observation"("groupId", "date");

-- CreateIndex
CREATE INDEX "Observation_courseSessionId_idx" ON "Observation"("courseSessionId");

-- CreateIndex
CREATE INDEX "Observation_teacherId_courseSessionId_idx" ON "Observation"("teacherId", "courseSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Teacher_userId_key" ON "Teacher"("userId");

-- CreateIndex
CREATE INDEX "Teacher_rankId_idx" ON "Teacher"("rankId");

-- AddForeignKey
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_rankId_fkey" FOREIGN KEY ("rankId") REFERENCES "TeacherRank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_courseSessionId_fkey" FOREIGN KEY ("courseSessionId") REFERENCES "CourseSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A percentage is 0–100 by definition; Prisma's schema DSL cannot express this.
-- (The teacher score range and "one observation per session" are configurable
-- business rules enforced by the application, so they are deliberately NOT
-- constraints here — see src/common/business-rules.util.ts.)
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_progress_check"
  CHECK ("progress" >= 0 AND "progress" <= 100);
