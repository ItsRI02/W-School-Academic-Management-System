import { UserRole } from '../../../generated/prisma/client';

export type AuthUser = {
  userId: string;
  email: string;
  role: UserRole;
  branchId: string | null;
  mustChangePassword?: boolean;
};
