import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { AuthUser } from '../auth/types/auth-user.type';
import { PrismaClientLike } from './teaching-assignment.util';

/**
 * Resolves the Teacher behind the authenticated account. This is the only way a
 * "my …" teacher route learns which teacher it is acting for — never a teacherId
 * taken from the request.
 */
export async function loadCurrentTeacher(db: PrismaClientLike, user: AuthUser) {
  const teacher = await db.teacher.findFirst({
    where: { userId: user.userId, isDeleted: false },
  });

  if (!teacher) {
    throw new NotFoundException('No teacher profile is linked to this account');
  }
  if (!teacher.isActive) {
    throw new ForbiddenException('Teacher account is inactive');
  }

  return teacher;
}

/** Parses a "YYYY-MM-DD" (or ISO) string into midnight UTC, the way @db.Date columns round-trip. */
export function toDateOnly(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

/** Formats a @db.Date value back to "YYYY-MM-DD". */
export function formatDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}
