import { ConflictException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

/** True for a Prisma unique-constraint violation (P2002). */
export function isUniqueConstraintError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Rethrows a unique-constraint violation as a domain-level 409, otherwise rethrows the original error. */
export function rethrowAsConflict(error: unknown, message: string): never {
  if (isUniqueConstraintError(error)) {
    throw new ConflictException(message);
  }
  throw error;
}
