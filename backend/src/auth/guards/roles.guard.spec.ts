import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { RolesGuard } from './roles.guard';
import { UserRole } from '../../../generated/prisma/client';
import { CoursesController } from '../../courses/courses.controller';
import { SubjectsController } from '../../subjects/subjects.controller';
import { BranchesController } from '../../branches/branches.controller';
import { TeachersController } from '../../teachers/teachers.controller';
import { GroupsController } from '../../groups/groups.controller';
import { StudentsController } from '../../students/students.controller';
import { EnrollmentsController } from '../../enrollments/enrollments.controller';
import { AttendanceController } from '../../attendance/attendance.controller';
import { UsersController } from '../../users/users.controller';
import { AuthController } from '../auth.controller';
import { AppController } from '../../app.controller';
import { TeacherSelfController } from '../../teachers/teacher-self.controller';
import { ObservationsController } from '../../observations/observations.controller';
import { TeacherRanksController } from '../../teacher-ranks/teacher-ranks.controller';
import { RoomsController } from '../../rooms/rooms.controller';
import { SchedulesController } from '../../schedules/schedules.controller';
import { TeachingAssignmentsController } from '../../teaching-assignments/teaching-assignments.controller';
import { CourseSessionsController } from '../../course-sessions/course-sessions.controller';
import { GuardiansController } from '../../guardians/guardians.controller';
import { TeacherWeeklyReportsController } from '../../weekly-reports/teacher-weekly-reports.controller';
import { WeeklyReportsController } from '../../weekly-reports/weekly-reports.controller';
import { MANAGER_ROLES, TEACHER_ROLES } from '../roles.constants';

/**
 * BUG-002 regression suite.
 *
 * Courses, CourseTerms and Subjects are a single academy-wide catalog shared by
 * every branch ("Head office defines the curriculum once" — schema.prisma), but
 * their controllers carried no @Roles decorator. RolesGuard allows everything
 * when no roles are declared, so any authenticated branch ADMIN could rename,
 * deactivate or soft-delete curriculum that every other branch depends on.
 *
 * These tests drive the real RolesGuard with a real Reflector against the real
 * controller metadata, so they assert the actual authorization decision rather
 * than merely that a decorator is present somewhere.
 */

const guard = new RolesGuard(new Reflector());

const superAdmin = { userId: 'u-super', role: UserRole.SUPER_ADMIN };
const admin = { userId: 'u-admin', role: UserRole.ADMIN, branchId: 'b1' };

/** An ExecutionContext pointing at a real controller method, as Nest builds it. */
type ControllerClass = new (...args: any[]) => any;

/** Method names on a controller, as plain strings — Nest reads them the same way. */
const methodsOf = (controller: ControllerClass): string[] => {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter(
    (name) => name !== 'constructor' && typeof proto[name] === 'function',
  );
};

const contextFor = (
  controller: ControllerClass,
  method: string,
  user: unknown,
): ExecutionContext =>
  ({
    getHandler: () => (controller.prototype as Record<string, unknown>)[method],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

const allows = (controller: ControllerClass, method: string, user: unknown) =>
  guard.canActivate(contextFor(controller, method, user));

describe('RolesGuard', () => {
  describe('the guard itself', () => {
    it('allows back-office staff when no roles are declared', () => {
      expect(allows(TeachersController, 'findAll', admin)).toBe(true);
      expect(allows(TeachersController, 'create', admin)).toBe(true);
      expect(allows(TeachersController, 'findAll', superAdmin)).toBe(true);
    });

    it('lets a @Public() route through with no user at all', () => {
      expect(allows(AppController, 'getHello', undefined)).toBe(true);
      expect(allows(AuthController, 'login', undefined)).toBe(true);
    });

    it('denies when the request carries no user at all', () => {
      expect(allows(CoursesController, 'create', undefined)).toBe(false);
      expect(allows(CoursesController, 'create', null)).toBe(false);
    });

    it('denies a role that is not in the declared list', () => {
      // Pinned on purpose: adding a role must be a conscious decision about what
      // it may reach. A token forged or migrated with any other role value must
      // not satisfy a SUPER_ADMIN-only route.
      expect(Object.keys(UserRole).sort()).toEqual([
        'ADMIN',
        'CODING_MANAGER',
        'LANGUAGES_MANAGER',
        'PEDAGOGIES',
        'ROBOTICS_MANAGER',
        'STUDENT',
        'SUPER_ADMIN',
        'TEACHER',
      ]);

      for (const role of ['RECEPTIONIST', 'TEACHER', 'STUDENT', '', 'admin']) {
        expect(allows(CoursesController, 'create', { userId: 'x', role })).toBe(
          false,
        );
      }
    });
  });

  // ------------------------------------------------------------------ BUG-002

  describe('Courses — shared catalog, writes are SUPER_ADMIN only', () => {
    const writes = [
      'create',
      'update',
      'softDelete',
      'addSubject',
      'removeSubject',
      'createTerm',
      'updateTerm',
      'softDeleteTerm',
    ];
    const reads = [
      'findAll',
      'findOne',
      'listSubjects',
      'listTeachers',
      'listBranches',
      'listTerms',
      'findTerm',
    ];

    it.each(writes)('denies ADMIN on %s', (method) => {
      expect(allows(CoursesController, method, admin)).toBe(false);
    });

    it.each(writes)('allows SUPER_ADMIN on %s', (method) => {
      expect(allows(CoursesController, method, superAdmin)).toBe(true);
    });

    it.each(reads)('keeps %s readable by ADMIN', (method) => {
      // ADMINs must still be able to read the catalog: they need courses and
      // terms to open a Group, and subjects to register teacher qualifications.
      expect(allows(CoursesController, method, admin)).toBe(true);
    });

    it('covers every mutating route on the controller', () => {
      // Fails if a new write route is added without being considered here.
      const mutating = methodsOf(CoursesController).filter(
        (name) => !reads.includes(name),
      );
      expect(mutating.sort()).toEqual(writes.slice().sort());
    });
  });

  describe('Subjects — shared catalog, writes are SUPER_ADMIN only', () => {
    const writes = ['create', 'update', 'softDelete'];
    const reads = ['findAll', 'findOne', 'listCourses'];

    it.each(writes)('denies ADMIN on %s', (method) => {
      expect(allows(SubjectsController, method, admin)).toBe(false);
    });

    it.each(writes)('allows SUPER_ADMIN on %s', (method) => {
      expect(allows(SubjectsController, method, superAdmin)).toBe(true);
    });

    it.each(reads)('keeps %s readable by ADMIN', (method) => {
      expect(allows(SubjectsController, method, admin)).toBe(true);
    });

    it('covers every mutating route on the controller', () => {
      const mutating = methodsOf(SubjectsController).filter(
        (name) => !reads.includes(name),
      );
      expect(mutating.sort()).toEqual(writes.slice().sort());
    });
  });

  // -------------------------------------------------------- unchanged surface

  describe('the rest of the API keeps its existing authorization shape', () => {
    it('Branches writes stay SUPER_ADMIN only, reads stay open', () => {
      expect(allows(BranchesController, 'create', admin)).toBe(false);
      expect(allows(BranchesController, 'update', admin)).toBe(false);
      expect(allows(BranchesController, 'softDelete', admin)).toBe(false);
      expect(allows(BranchesController, 'findAll', admin)).toBe(true);
      expect(allows(BranchesController, 'findOne', admin)).toBe(true);
    });

    it('branch-scoped modules stay open to ADMIN — they are guarded per branch, not per role', () => {
      // Teachers and Groups are branch-scoped entities an ADMIN legitimately
      // manages; their protection is assertBranchAccess in the service, not a
      // role guard. This asserts BUG-002 did not over-reach into them.
      for (const method of ['create', 'update', 'softDelete']) {
        expect(allows(TeachersController, method, admin)).toBe(true);
        expect(allows(GroupsController, method, admin)).toBe(true);
      }
    });
  });

  // ------------------------------------------------------------ Students V3
  describe('student role foundation', () => {
    const student = { userId: 'u-student', role: UserRole.STUDENT, branchId: 'b1' };
    const protectedControllers: ControllerClass[] = [
      StudentsController, TeachersController, GroupsController,
      EnrollmentsController, AttendanceController, CoursesController,
      SubjectsController, BranchesController, TeacherRanksController,
      RoomsController, SchedulesController, TeachingAssignmentsController,
      CourseSessionsController, GuardiansController, TeacherSelfController,
      ObservationsController, TeacherWeeklyReportsController, WeeklyReportsController,
    ];

    it.each(protectedControllers)('denies STUDENT access to every %p route', (controller) => {
      for (const method of methodsOf(controller)) {
        expect(allows(controller, method, student)).toBe(false);
      }
    });

    it('restricts student access to existing identity and own-password routes', () => {
      for (const method of methodsOf(UsersController)) {
        expect(allows(UsersController, method, student)).toBe(
          ['getMe', 'changeOwnPassword'].includes(method),
        );
      }
      expect(allows(AuthController, 'me', student)).toBe(true);
      expect(allows(AuthController, 'logoutAll', student)).toBe(true);
    });
  });

  // ------------------------------------------------------------ Teachers V2

  describe('teacher accounts', () => {
    const as = (role: UserRole) => ({
      userId: `u-${role}`,
      role,
      branchId: 'b1',
    });
    const plainTeacher = as(UserRole.TEACHER);

    const backOffice: [string, ControllerClass][] = [
      ['Students', StudentsController],
      ['Teachers', TeachersController],
      ['Groups', GroupsController],
      ['Enrollments', EnrollmentsController],
      ['Attendance', AttendanceController],
      ['Courses', CoursesController],
      ['Subjects', SubjectsController],
      ['Branches', BranchesController],
      ['Teacher ranks', TeacherRanksController],
    ];

    it.each(backOffice)(
      'no teacher role reaches any %s route',
      (_name, controller) => {
        // Most of these controllers declare no @Roles at all: before the guard
        // defaulted to staff, a teacher token would have been a branch-admin token.
        for (const role of TEACHER_ROLES) {
          for (const method of methodsOf(controller)) {
            expect(allows(controller, method, as(role))).toBe(false);
          }
        }
      },
    );

    it('no teacher role reaches admin-user management', () => {
      for (const role of TEACHER_ROLES) {
        for (const method of [
          'create',
          'findAll',
          'findOne',
          'update',
          'remove',
          'resetPassword',
          'updateOwnProfile',
          'adminTest',
          'superAdminTest',
        ]) {
          expect(allows(UsersController, method, as(role))).toBe(false);
        }
      }
    });

    it('every role reaches the identity / logout / own-password routes', () => {
      for (const role of Object.values(UserRole)) {
        expect(allows(AuthController, 'me', as(role))).toBe(true);
        expect(allows(AuthController, 'logoutAll', as(role))).toBe(true);
        expect(allows(UsersController, 'getMe', as(role))).toBe(true);
        expect(allows(UsersController, 'changeOwnPassword', as(role))).toBe(
          true,
        );
      }
    });

    it('every teacher role reaches every /teachers/me route; ADMIN reaches none', () => {
      for (const method of methodsOf(TeacherSelfController)) {
        for (const role of TEACHER_ROLES) {
          expect(allows(TeacherSelfController, method, as(role))).toBe(true);
        }
        expect(allows(TeacherSelfController, method, superAdmin)).toBe(true);
        expect(allows(TeacherSelfController, method, admin)).toBe(false);
      }
    });

    it('pedagogical monitoring is manager roles and SUPER_ADMIN only', () => {
      for (const method of methodsOf(ObservationsController)) {
        for (const role of MANAGER_ROLES) {
          expect(allows(ObservationsController, method, as(role))).toBe(true);
        }
        expect(allows(ObservationsController, method, superAdmin)).toBe(true);
        expect(allows(ObservationsController, method, plainTeacher)).toBe(
          false,
        );
        expect(allows(ObservationsController, method, admin)).toBe(false);
      }
    });

    it("only SUPER_ADMIN manages a teacher's account, rank and score", () => {
      for (const method of ['getAccount', 'updateAccount']) {
        expect(allows(TeachersController, method, superAdmin)).toBe(true);
        expect(allows(TeachersController, method, admin)).toBe(false);
        for (const role of TEACHER_ROLES) {
          expect(allows(TeachersController, method, as(role))).toBe(false);
        }
      }
      for (const method of methodsOf(TeacherRanksController)) {
        expect(allows(TeacherRanksController, method, superAdmin)).toBe(true);
        expect(allows(TeacherRanksController, method, admin)).toBe(false);
      }
    });
  });
});
