import { PrismaClient } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createCourse(
  prisma: PrismaClient,
  overrides: Partial<{
    name: string;
    description: string;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.course.create({
    data: {
      name: overrides.name ?? `Test Course ${n}`,
      description: overrides.description,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}

export async function createCourseTerm(
  prisma: PrismaClient,
  courseId: string,
  overrides: Partial<{
    name: string;
    startDate: Date;
    endDate: Date;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.courseTerm.create({
    data: {
      courseId,
      name: overrides.name ?? `Test Term ${n}`,
      startDate: overrides.startDate ?? new Date('2026-01-01'),
      endDate: overrides.endDate ?? new Date('2026-06-01'),
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
