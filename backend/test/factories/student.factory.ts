import { PrismaClient, EducationLevel } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

/**
 * Direct-DB factory for arranging fixtures. Deliberately does NOT replicate StudentsService's
 * transactional STU_<code>_<seq> generation — that logic is exercised for real by the students e2e
 * suite, which goes through POST /students. Here we just need a valid, unique studentCode to satisfy
 * the schema's unique constraint.
 */
export async function createStudent(
  prisma: PrismaClient,
  branchId: string,
  overrides: Partial<{
    studentCode: string;
    firstName: string;
    lastName: string;
    dateOfBirth: Date;
    address: string;
    educationLevel: EducationLevel;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.student.create({
    data: {
      studentCode: overrides.studentCode ?? `TEST_STU_${n}`,
      branchId,
      firstName: overrides.firstName ?? 'Student',
      lastName: overrides.lastName ?? `Number${n}`,
      dateOfBirth: overrides.dateOfBirth ?? new Date('2012-01-01'),
      address: overrides.address ?? 'Test Address',
      educationLevel: overrides.educationLevel ?? EducationLevel.MIDDLE_1,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
