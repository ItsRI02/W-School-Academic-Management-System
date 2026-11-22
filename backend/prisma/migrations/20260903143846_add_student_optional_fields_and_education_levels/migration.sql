-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EducationLevel" ADD VALUE 'UNIVERSITY';
ALTER TYPE "EducationLevel" ADD VALUE 'EMPLOYEE';

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "carte" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "frenchFirstName" TEXT,
ADD COLUMN     "frenchLastName" TEXT,
ADD COLUMN     "hasKit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "testAnglais" BOOLEAN NOT NULL DEFAULT false;
