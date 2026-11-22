import { PrismaClient } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createSubject(
  prisma: PrismaClient,
  overrides: Partial<{
    name: string;
    description: string;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.subject.create({
    data: {
      name: overrides.name ?? `Test Subject ${n}`,
      description: overrides.description,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
