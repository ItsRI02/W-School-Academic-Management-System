import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ReviewController } from '../../registration/review.controller';
import { UsersController } from '../../users/users.controller';
import { AuthController } from '../auth.controller';
import { TeacherSelfController } from '../../teachers/teacher-self.controller';
const guard = new RolesGuard(new Reflector());
const allowed = (
  controller: any,
  method: string,
  role: string,
  mustChangePassword = false,
) =>
  guard.canActivate({
    getHandler: () => controller.prototype[method],
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ user: { role, mustChangePassword } }),
    }),
  } as unknown as ExecutionContext);
describe('V3 registration and activation permissions', () => {
  it.each([
    'list',
    'detail',
    'cv',
    'approve',
    'deny',
    'existing',
    'activate',
    'reissue',
  ])('only staff can access review %s', (method) => {
    expect(allowed(ReviewController, method, 'ADMIN')).toBe(true);
    expect(allowed(ReviewController, method, 'SUPER_ADMIN')).toBe(true);
    for (const role of [
      'STUDENT',
      'TEACHER',
      'PEDAGOGIES',
      'CODING_MANAGER',
      'LANGUAGES_MANAGER',
      'ROBOTICS_MANAGER',
    ])
      expect(allowed(ReviewController, method, role)).toBe(false);
  });
  it.each(['STUDENT', 'TEACHER'])(
    'requires %s to change a temporary password before protected access',
    (role) => {
      expect(allowed(UsersController, 'changeOwnPassword', role, true)).toBe(
        true,
      );
      expect(allowed(AuthController, 'me', role, true)).toBe(false);
      expect(allowed(ReviewController, 'list', role, true)).toBe(false);
      expect(allowed(TeacherSelfController, 'getDashboard', role, true)).toBe(
        false,
      );
    },
  );
});
