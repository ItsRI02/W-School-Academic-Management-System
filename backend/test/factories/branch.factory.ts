import { PrismaClient } from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createBranch(
  prisma: PrismaClient,
  overrides: Partial<{
    name: string;
    address: string;
    phone: string;
    code: string;
    isActive: boolean;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.branch.create({
    data: {
      name: overrides.name ?? `Test Branch ${n}`,
      address: overrides.address ?? `Address ${n}`,
      phone: overrides.phone ?? `05500000${String(n).padStart(2, '0')}`,
      code: overrides.code ?? `TB${n}`,
      isActive: overrides.isActive ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
