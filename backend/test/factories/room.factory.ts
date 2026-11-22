import { PrismaClient } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createRoom(
  prisma: PrismaClient,
  branchId: string,
  overrides: Partial<{
    name: string;
    capacity: number;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.room.create({
    data: {
      branchId,
      name: overrides.name ?? `Test Room ${n}`,
      capacity: overrides.capacity,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
