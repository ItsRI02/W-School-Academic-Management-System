import { BadRequestException, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Either the request-scoped Prisma client or a transaction client. */
export type PrismaClientLike = PrismaService | Prisma.TransactionClient;

/**
 * Loads a TeachingAssignment and asserts everything it depends on is still usable,
 * for both CourseSession and Schedule creation.
 *
 * CourseSessions and Schedules each used to carry their own copy of these checks, and
 * the two had drifted: the Schedule copy validated only the group and the teacher, so a
 * recurring slot could be created for a soft-deleted course that the Session path
 * correctly rejected (P2-005), and neither copy ever looked at the Subject at all, so a
 * session could be booked on a retired module (P2-004). One helper, called from both,
 * is what stops them drifting again.
 *
 * The TeacherSubject re-check matters because a TeachingAssignment row outlives the
 * qualification that justified it: revoking a teacher's subject leaves the old
 * assignment in place, and without this check it could still be used to book new work.
 * Existing sessions keep their history — only new bookings are refused.
 */
export async function loadUsableTeachingAssignment(
  db: PrismaClientLike,
  id: string,
) {
  const ta = await db.teachingAssignment.findFirst({
    where: { id, isDeleted: false },
    include: {
      group: { include: { courseTerm: { include: { course: true } } } },
      teacher: true,
      subject: true,
    },
  });

  if (!ta) {
    throw new NotFoundException('Teaching assignment not found');
  }
  // group.isActive is deliberately NOT checked: the Session path never checked it,
  // and deactivating a group is not currently defined as closing it to scheduling.
  if (ta.group.isDeleted) {
    throw new BadRequestException('Group is deleted');
  }
  if (ta.group.courseTerm.isDeleted || ta.group.courseTerm.course.isDeleted) {
    throw new BadRequestException('Course is deleted');
  }
  if (!ta.group.courseTerm.course.isActive) {
    throw new BadRequestException('Course is not active');
  }
  if (ta.teacher.isDeleted || !ta.teacher.isActive) {
    throw new BadRequestException('Teacher is not active');
  }
  if (ta.subject.isDeleted) {
    throw new BadRequestException('Subject is deleted');
  }
  if (!ta.subject.isActive) {
    throw new BadRequestException('Subject is not active');
  }

  const qualified = await db.teacherSubject.findUnique({
    where: {
      teacherId_subjectId: { teacherId: ta.teacherId, subjectId: ta.subjectId },
    },
    select: { teacherId: true },
  });
  if (!qualified) {
    throw new BadRequestException(
      'This teacher is not registered to teach this subject',
    );
  }

  return ta;
}

/** Loads a Room and asserts it is usable for the given branch. */
export async function loadUsableRoom(
  db: PrismaClientLike,
  id: string,
  branchId: string,
) {
  const room = await db.room.findFirst({ where: { id, isDeleted: false } });

  if (!room) {
    throw new NotFoundException('Room not found');
  }
  if (!room.isActive) {
    throw new BadRequestException('Room is not active');
  }
  if (room.branchId !== branchId) {
    throw new BadRequestException(
      "Room's branch does not match the group's branch",
    );
  }

  return room;
}
