import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../../generated/prisma/client';
import { StudentSelfController } from './student-self.controller';
import { StudentsModule } from './students.module';
import { StudentsController } from './students.controller';

describe('Student portal role boundary', () => {
  const methods = [
    'profile',
    'dashboard',
    'courses',
    'groups',
    'teachers',
    'schedule',
    'attendance',
    'card',
  ] as const;
  const guard = new RolesGuard(new Reflector());
  const context = (method: (typeof methods)[number], user: unknown) =>
    ({
      getHandler: () => StudentSelfController.prototype[method],
      getClass: () => StudentSelfController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;
  it.each(methods)(
    '%s requires a fully activated student account',
    (method) => {
      expect(
        guard.canActivate(context(method, { role: UserRole.STUDENT })),
      ).toBe(true);
      expect(
        guard.canActivate(
          context(method, { role: UserRole.STUDENT, mustChangePassword: true }),
        ),
      ).toBe(false);
      expect(guard.canActivate(context(method, undefined))).toBe(false);
      for (const role of Object.values(UserRole).filter(
        (r) => r !== UserRole.STUDENT,
      ))
        expect(guard.canActivate(context(method, { role }))).toBe(false);
    },
  );
  it('registers literal self-service routes before the existing students/:id route', () => {
    expect(Reflect.getMetadata('controllers', StudentsModule)).toEqual([
      StudentSelfController,
      StudentsController,
    ]);
  });
});
