-- Manual rollback for 20261005120000_teachers_v2.
-- Prisma Migrate is forward-only and never runs this file; apply it by hand
-- (psql -f) and then delete the migration's row from "_prisma_migrations".
--
-- NOT reverted: the five values added to the "UserRole" enum. PostgreSQL
-- cannot drop an enum value; they are harmless once no User row uses them.
-- Teacher accounts are removed below so that none does.

BEGIN;

DROP TABLE IF EXISTS "Observation";

DELETE FROM "User"
  WHERE "role" IN ('TEACHER', 'PEDAGOGIES', 'ROBOTICS_MANAGER', 'CODING_MANAGER', 'LANGUAGES_MANAGER');

ALTER TABLE "Teacher" DROP CONSTRAINT IF EXISTS "Teacher_rankId_fkey";
ALTER TABLE "Teacher" DROP CONSTRAINT IF EXISTS "Teacher_userId_fkey";
DROP INDEX IF EXISTS "Teacher_userId_key";
DROP INDEX IF EXISTS "Teacher_rankId_idx";
ALTER TABLE "Teacher"
  DROP COLUMN IF EXISTS "userId",
  DROP COLUMN IF EXISTS "rankId",
  DROP COLUMN IF EXISTS "score";

DROP TABLE IF EXISTS "TeacherRank";

COMMIT;
