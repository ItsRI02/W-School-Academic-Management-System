import { EnrollmentStatus, PrismaClient } from '../../generated/prisma/client';

export async function createEnrollment(
  prisma: PrismaClient,
  params: {
    studentId: string;
    courseId: string;
    courseTermId: string;
    groupId: string;
  },
  overrides: Partial<{ status: EnrollmentStatus; isDeleted: boolean }> = {},
) {
  return prisma.enrollment.create({
    data: {
      studentId: params.studentId,
      courseId: params.courseId,
      courseTermId: params.courseTermId,
      groupId: params.groupId,
      status: overrides.status ?? EnrollmentStatus.ACTIVE,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
