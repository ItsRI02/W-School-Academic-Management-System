-- CreateEnum
CREATE TYPE "CourseSessionStatus" AS ENUM ('SCHEDULED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "AttendanceStatus" ADD VALUE 'CANCELLED';

-- DropForeignKey
ALTER TABLE "Attendance" DROP CONSTRAINT "Attendance_scheduleId_fkey";

-- DropForeignKey
ALTER TABLE "CourseSession" DROP CONSTRAINT "CourseSession_courseId_fkey";

-- DropForeignKey
ALTER TABLE "Enrollment" DROP CONSTRAINT "Enrollment_courseSessionId_fkey";

-- DropForeignKey
ALTER TABLE "Enrollment" DROP CONSTRAINT "Enrollment_groupId_fkey";

-- DropForeignKey
ALTER TABLE "Group" DROP CONSTRAINT "Group_courseSessionId_fkey";

-- DropIndex
DROP INDEX "Attendance_date_idx";

-- DropIndex
DROP INDEX "Attendance_enrollmentId_scheduleId_date_key";

-- DropIndex
DROP INDEX "Attendance_scheduleId_idx";

-- DropIndex
DROP INDEX "CourseSession_courseId_idx";

-- DropIndex
DROP INDEX "CourseSession_startDate_endDate_idx";

-- DropIndex
DROP INDEX "Enrollment_courseSessionId_idx";

-- DropIndex
DROP INDEX "Enrollment_studentId_courseSessionId_key";

-- DropIndex
DROP INDEX "Group_courseSessionId_branchId_name_key";

-- DropIndex
DROP INDEX "Group_courseSessionId_idx";

-- AlterTable
ALTER TABLE "Attendance" DROP COLUMN "date",
DROP COLUMN "scheduleId",
ADD COLUMN     "cancellationReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT,
ADD COLUMN     "courseSessionId" TEXT NOT NULL,
ADD COLUMN     "studentId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CourseSession" DROP COLUMN "courseId",
DROP COLUMN "endDate",
DROP COLUMN "isActive",
DROP COLUMN "name",
DROP COLUMN "startDate",
ADD COLUMN     "date" DATE NOT NULL,
ADD COLUMN     "endTime" TEXT NOT NULL,
ADD COLUMN     "groupId" TEXT NOT NULL,
ADD COLUMN     "roomId" TEXT NOT NULL,
ADD COLUMN     "startTime" TEXT NOT NULL,
ADD COLUMN     "status" "CourseSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN     "teachingAssignmentId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Enrollment" DROP COLUMN "courseSessionId",
ADD COLUMN     "courseId" TEXT NOT NULL,
ADD COLUMN     "courseTermId" TEXT NOT NULL,
ALTER COLUMN "groupId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Group" DROP COLUMN "courseSessionId",
ADD COLUMN     "courseTermId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "CourseSubject" (
    "courseId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseSubject_pkey" PRIMARY KEY ("courseId","subjectId")
);

-- CreateTable
CREATE TABLE "CourseTeacher" (
    "courseId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseTeacher_pkey" PRIMARY KEY ("courseId","teacherId")
);

-- CreateTable
CREATE TABLE "CourseTerm" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourseTerm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourseSubject_subjectId_idx" ON "CourseSubject"("subjectId");

-- CreateIndex
CREATE INDEX "CourseTeacher_teacherId_idx" ON "CourseTeacher"("teacherId");

-- CreateIndex
CREATE INDEX "CourseTerm_courseId_idx" ON "CourseTerm"("courseId");

-- CreateIndex
CREATE INDEX "CourseTerm_startDate_endDate_idx" ON "CourseTerm"("startDate", "endDate");

-- CreateIndex
CREATE INDEX "Attendance_studentId_idx" ON "Attendance"("studentId");

-- CreateIndex
CREATE INDEX "Attendance_courseSessionId_idx" ON "Attendance"("courseSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_studentId_courseSessionId_key" ON "Attendance"("studentId", "courseSessionId");

-- CreateIndex
CREATE INDEX "CourseSession_groupId_date_idx" ON "CourseSession"("groupId", "date");

-- CreateIndex
CREATE INDEX "CourseSession_roomId_date_idx" ON "CourseSession"("roomId", "date");

-- CreateIndex
CREATE INDEX "CourseSession_teachingAssignmentId_date_idx" ON "CourseSession"("teachingAssignmentId", "date");

-- CreateIndex
CREATE INDEX "CourseSession_date_idx" ON "CourseSession"("date");

-- CreateIndex
CREATE INDEX "Enrollment_courseId_idx" ON "Enrollment"("courseId");

-- CreateIndex
CREATE INDEX "Enrollment_courseTermId_idx" ON "Enrollment"("courseTermId");

-- CreateIndex
CREATE INDEX "Group_courseTermId_idx" ON "Group"("courseTermId");

-- CreateIndex
CREATE UNIQUE INDEX "Group_courseTermId_branchId_name_key" ON "Group"("courseTermId", "branchId", "name");

-- AddForeignKey
ALTER TABLE "CourseSubject" ADD CONSTRAINT "CourseSubject_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseSubject" ADD CONSTRAINT "CourseSubject_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseTeacher" ADD CONSTRAINT "CourseTeacher_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseTeacher" ADD CONSTRAINT "CourseTeacher_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseTerm" ADD CONSTRAINT "CourseTerm_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_courseTermId_fkey" FOREIGN KEY ("courseTermId") REFERENCES "CourseTerm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_courseTermId_fkey" FOREIGN KEY ("courseTermId") REFERENCES "CourseTerm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseSession" ADD CONSTRAINT "CourseSession_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseSession" ADD CONSTRAINT "CourseSession_teachingAssignmentId_fkey" FOREIGN KEY ("teachingAssignmentId") REFERENCES "TeachingAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseSession" ADD CONSTRAINT "CourseSession_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_courseSessionId_fkey" FOREIGN KEY ("courseSessionId") REFERENCES "CourseSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Business rule: one ACTIVE enrollment per Student per Course (a Course can
-- have several concurrent CourseTerms, so this must be enforced at the
-- Course level, not the CourseTerm level). Prisma's schema DSL has no
-- partial-index syntax, so this is added here directly.
CREATE UNIQUE INDEX "Enrollment_active_student_course_key"
  ON "Enrollment" ("studentId", "courseId")
  WHERE "status" = 'ACTIVE' AND "isDeleted" = false;
