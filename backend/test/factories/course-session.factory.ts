import {
  CourseSessionStatus,
  PrismaClient,
} from '../../generated/prisma/client';

export async function createCourseSession(
  prisma: PrismaClient,
  params: { groupId: string; teachingAssignmentId: string; roomId: string },
  overrides: Partial<{
    date: Date;
    startTime: string;
    endTime: string;
    status: CourseSessionStatus;
    isDeleted: boolean;
  }> = {},
) {
  return prisma.courseSession.create({
    data: {
      groupId: params.groupId,
      teachingAssignmentId: params.teachingAssignmentId,
      roomId: params.roomId,
      date: overrides.date ?? new Date(new Date().toISOString().slice(0, 10)),
      startTime: overrides.startTime ?? '09:00',
      endTime: overrides.endTime ?? '10:30',
      status: overrides.status ?? CourseSessionStatus.SCHEDULED,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
