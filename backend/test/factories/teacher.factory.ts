import * as bcrypt from 'bcrypt';

import { PrismaClient, UserRole } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createTeacher(
  prisma: PrismaClient,
  branchId: string,
  overrides: Partial<{
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.teacher.create({
    data: {
      branchId,
      firstName: overrides.firstName ?? 'Teacher',
      lastName: overrides.lastName ?? `Number${n}`,
      phone: overrides.phone,
      email: overrides.email,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}

/**
 * Gives an existing Teacher a login account (User 1—1 Teacher) the same way
 * PATCH /teachers/:id/account does, without going through the API.
 */
export async function createTeacherAccount(
  prisma: PrismaClient,
  teacher: {
    id: string;
    branchId: string;
    firstName: string;
    lastName: string;
  },
  role: UserRole = UserRole.TEACHER,
  overrides: Partial<{ email: string; password: string }> = {},
) {
  const n = next();
  const password = overrides.password ?? 'TestPass123!';
  const user = await prisma.user.create({
    data: {
      firstName: teacher.firstName,
      lastName: teacher.lastName,
      email: overrides.email ?? `test.teacher.${n}@daradjat.test`,
      passwordHash: await bcrypt.hash(password, 10),
      role,
      branchId: teacher.branchId,
    },
  });
  await prisma.teacher.update({
    where: { id: teacher.id },
    data: { userId: user.id },
  });
  return { user, password };
}
