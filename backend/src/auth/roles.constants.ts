import { UserRole } from '../../generated/prisma/client';

/** Back-office staff. This is what a route without @Roles() is restricted to (see RolesGuard). */
export const STAFF_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

/** Teachers who additionally hold a pedagogical-monitoring role. */
export const MANAGER_ROLES: UserRole[] = [
  UserRole.PEDAGOGIES,
  UserRole.ROBOTICS_MANAGER,
  UserRole.CODING_MANAGER,
  UserRole.LANGUAGES_MANAGER,
];

/** Every role a teacher account (User 1—1 Teacher) can carry. */
export const TEACHER_ROLES: UserRole[] = [UserRole.TEACHER, ...MANAGER_ROLES];

/** For self-service routes any signed-in account may call (identity, logout, own password). */
export const ALL_ROLES: UserRole[] = Object.values(UserRole);

export function isTeacherRole(role: UserRole): boolean {
  return TEACHER_ROLES.includes(role);
}
