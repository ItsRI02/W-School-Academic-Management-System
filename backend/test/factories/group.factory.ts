import { PrismaClient } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createGroup(
  prisma: PrismaClient,
  courseTermId: string,
  branchId: string,
  overrides: Partial<{
    name: string;
    capacity: number;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.group.create({
    data: {
      courseTermId,
      branchId,
      name: overrides.name ?? `Test Group ${n}`,
      capacity: overrides.capacity,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
