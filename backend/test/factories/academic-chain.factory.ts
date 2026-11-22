import { PrismaClient } from '../../generated/prisma/client';

import { createBranch } from './branch.factory';
import { createCourse, createCourseTerm } from './course.factory';
import { createGroup } from './group.factory';
import { createRoom } from './room.factory';
import { createSubject } from './subject.factory';
import { createTeacher } from './teacher.factory';
import { createTeachingAssignment } from './schedule.factory';

/**
 * Builds the full chain a Schedule/CourseSession/Enrollment test needs — Branch, Course, CourseTerm,
 * Group, Teacher, Subject, Room, and the TeachingAssignment tying teacher+subject+group together —
 * so individual test files don't repeat this setup block.
 */
export async function createAcademicChain(
  prisma: PrismaClient,
  overrides: { branchId?: string } = {},
) {
  const branch = overrides.branchId
    ? { id: overrides.branchId }
    : await createBranch(prisma);
  const course = await createCourse(prisma);
  const courseTerm = await createCourseTerm(prisma, course.id);
  const group = await createGroup(prisma, courseTerm.id, branch.id);
  const teacher = await createTeacher(prisma, branch.id);
  const subject = await createSubject(prisma);
  const room = await createRoom(prisma, branch.id);
  const teachingAssignment = await createTeachingAssignment(prisma, {
    teacherId: teacher.id,
    subjectId: subject.id,
    groupId: group.id,
  });

  return {
    branch,
    course,
    courseTerm,
    group,
    teacher,
    subject,
    room,
    teachingAssignment,
  };
}
