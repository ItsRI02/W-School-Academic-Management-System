-- A course can belong to several specializations, and an email remembers the id
-- its provider gave it. Purely additive: two new columns, no column dropped, no
-- row deleted.
--
-- "Course"."specializations" replaces the single "specialization" column. Each
-- course keeps exactly what it had: a course with a specialization gets a
-- one-element list holding it; a course without one gets an empty list. Nothing
-- is inferred from names. The old column is left in place, unused, so this
-- migration can be rolled forward on a live database without losing anything.

-- AlterTable
ALTER TABLE "Course" ADD COLUMN "specializations" "Specialization"[] DEFAULT ARRAY[]::"Specialization"[];

-- Carry every existing assignment over, unchanged.
UPDATE "Course"
SET "specializations" = ARRAY["specialization"]
WHERE "specialization" IS NOT NULL;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "providerMessageId" TEXT;
