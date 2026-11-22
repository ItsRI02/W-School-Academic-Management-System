import {
  GuardianRelationship,
  PrismaClient,
} from '../../generated/prisma/client';

let seq = 0;
function next() {
  seq += 1;
  return seq;
}

export async function createGuardian(
  prisma: PrismaClient,
  overrides: Partial<{
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
    isDeleted: boolean;
  }> = {},
) {
  const n = next();
  return prisma.guardian.create({
    data: {
      firstName: overrides.firstName ?? 'Guardian',
      lastName: overrides.lastName ?? `Number${n}`,
      phone: overrides.phone ?? `05500001${String(n).padStart(2, '0')}`,
      email: overrides.email,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}

export async function linkGuardian(
  prisma: PrismaClient,
  studentId: string,
  guardianId: string,
  overrides: Partial<{
    relationship: GuardianRelationship;
    isPrimary: boolean;
    isDeleted: boolean;
  }> = {},
) {
  return prisma.studentGuardian.create({
    data: {
      studentId,
      guardianId,
      relationship: overrides.relationship ?? GuardianRelationship.FATHER,
      isPrimary: overrides.isPrimary ?? false,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}
