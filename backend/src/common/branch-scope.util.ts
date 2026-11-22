import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Resolves the branch a write/list operation should run against.
 * SUPER_ADMIN must explicitly pick a branch (has none of their own).
 * ADMIN always uses their own branch; any requested value is ignored — matching
 * the existing Students module convention (see students.controller.ts `create`).
 */
export function resolveBranchId(
  user: AuthUser,
  requestedBranchId?: string,
): string {
  if (user.role === UserRole.SUPER_ADMIN) {
    if (!requestedBranchId) {
      throw new ForbiddenException('SUPER_ADMIN must specify a branchId');
    }
    return requestedBranchId;
  }

  if (!user.branchId) {
    throw new ForbiddenException('Admin user is not assigned to a branch');
  }

  return user.branchId;
}

/** Throws unless the caller is SUPER_ADMIN or the resource's branch matches their own. */
export function assertBranchAccess(
  user: AuthUser,
  resourceBranchId: string,
): void {
  if (user.role === UserRole.SUPER_ADMIN) return;

  if (!user.branchId) {
    throw new ForbiddenException('Admin user is not assigned to a branch');
  }

  if (user.branchId !== resourceBranchId) {
    throw new ForbiddenException(
      "You do not have access to this branch's resources",
    );
  }
}

/** Throws unless the branch exists, is not soft-deleted, and is active. Used before creating any branch-scoped resource. */
export async function assertBranchActive(
  prisma: PrismaService,
  branchId: string,
): Promise<void> {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, isDeleted: false },
  });
  if (!branch) {
    throw new BadRequestException('Branch not found');
  }
  if (!branch.isActive) {
    throw new BadRequestException('Branch is not active');
  }
}
