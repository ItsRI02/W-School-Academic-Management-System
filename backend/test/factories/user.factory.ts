import * as bcrypt from 'bcrypt';

import { PrismaClient, UserRole } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export const DEFAULT_PASSWORD = 'TestPass123!';

async function createUser(
  prisma: PrismaClient,
  role: UserRole,
  branchId: string | null,
  overrides: Partial<{
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    isActive: boolean;
    isDeleted: boolean;
    tokenVersion: number;
  }> = {},
) {
  const n = next();
  const password = overrides.password ?? DEFAULT_PASSWORD;
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: {
      firstName: overrides.firstName ?? 'Test',
      lastName: overrides.lastName ?? `User${n}`,
      email: overrides.email ?? `test.user.${n}@daradjat.test`,
      passwordHash,
      role,
      branchId: branchId ?? undefined,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
      tokenVersion: overrides.tokenVersion ?? 0,
    },
  });

  return { user, password };
}

export function createSuperAdmin(
  prisma: PrismaClient,
  overrides: Parameters<typeof createUser>[3] = {},
) {
  return createUser(prisma, UserRole.SUPER_ADMIN, null, overrides);
}

export function createAdmin(
  prisma: PrismaClient,
  branchId: string,
  overrides: Parameters<typeof createUser>[3] = {},
) {
  return createUser(prisma, UserRole.ADMIN, branchId, overrides);
}
