import { PrismaClient } from '../../generated/prisma/client';

export async function createTeachingAssignment(
  prisma: PrismaClient,
  params: { teacherId: string; subjectId: string; groupId: string },
) {
  return prisma.teachingAssignment.create({
    data: {
      teacherId: params.teacherId,
      subjectId: params.subjectId,
      groupId: params.groupId,
    },
  });
}

export async function createSchedule(
  prisma: PrismaClient,
  params: { groupId: string; teachingAssignmentId: string; roomId: string },
  overrides: Partial<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
  }> = {},
) {
  return prisma.schedule.create({
    data: {
      groupId: params.groupId,
      teachingAssignmentId: params.teachingAssignmentId,
      roomId: params.roomId,
      dayOfWeek: overrides.dayOfWeek ?? 1,
      startTime: overrides.startTime ?? '09:00',
      endTime: overrides.endTime ?? '10:30',
    },
  });
}
