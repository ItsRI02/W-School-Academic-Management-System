import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase, resetDomainData } from '../helpers/reset-db';
import {
  createBranch,
  createAcademicChain,
  createTeacher,
  createCourse,
  createCourseTerm,
  createGroup,
  createSubject,
} from '../factories';
import { TeachingAssignmentsService } from '../../src/teaching-assignments/teaching-assignments.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../../src/auth/types/auth-user.type';

/**
 * Integration tests: the real TeachingAssignmentsService wired against a real Postgres database (via the
 * booted Nest app's DI container — no HTTP layer, no guards, unlike the e2e suite). These exist
 * specifically because TeachingAssignment's DB-level unique constraint on [teacherId, subjectId, groupId]
 * is NOT partial/conditional (unlike Enrollment's), so a soft-deleted row still blocks a raw INSERT at
 * the database level — the service's reactivate-on-soft-delete branch only proves itself against a real
 * unique-constraint violation, which mocked unit tests cannot exercise honestly.
 */
describe('TeachingAssignments (integration, real DB)', () => {
  let testApp: TestApp;
  let service: TeachingAssignmentsService;

  const superAdmin: AuthUser = {
    userId: 'na',
    email: 'sa@x.com',
    role: UserRole.SUPER_ADMIN,
    branchId: null,
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);
    service = testApp.app.get(TeachingAssignmentsService);
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  beforeEach(async () => {
    await resetDomainData(testApp.prisma);
  });

  it('persists a real row enforcing the [teacherId, subjectId, groupId] unique constraint', async () => {
    // Deliberately does NOT use createAcademicChain: that helper pre-creates a TeachingAssignment for
    // the exact (teacher, subject, group) triple it returns (see academic-chain.factory.ts), which would
    // make this create() call collide with a row that already exists rather than proving a fresh insert
    // works. Build the same prerequisites by hand, minus the teaching assignment itself.
    const branch = await createBranch(testApp.prisma);
    const course = await createCourse(testApp.prisma);
    const courseTerm = await createCourseTerm(testApp.prisma, course.id);
    const group = await createGroup(testApp.prisma, courseTerm.id, branch.id);
    const teacher = await createTeacher(testApp.prisma, branch.id);
    const subject = await createSubject(testApp.prisma);

    const created = await service.create(
      {
        teacherId: teacher.id,
        subjectId: subject.id,
        groupId: group.id,
      },
      superAdmin,
    );

    const row = await testApp.prisma.teachingAssignment.findUnique({
      where: { id: created.id },
    });
    expect(row).not.toBeNull();
    expect(row!.isDeleted).toBe(false);
  });

  it('a second create() for the same active triple hits the real unique index and is rejected as a conflict', async () => {
    const branch = await createBranch(testApp.prisma);
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branch.id,
    });

    await expect(
      service.create(
        {
          teacherId: chain.teacher.id,
          subjectId: chain.subject.id,
          groupId: chain.group.id,
        },
        superAdmin,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('re-creating a soft-deleted triple reactivates the SAME row (proves the constraint is not partial, and the workaround is correct)', async () => {
    const branch = await createBranch(testApp.prisma);
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branch.id,
    });
    const original = chain.teachingAssignment;

    await service.softDelete(original.id, superAdmin);
    const deletedRow = await testApp.prisma.teachingAssignment.findUnique({
      where: { id: original.id },
    });
    expect(deletedRow!.isDeleted).toBe(true);

    // A raw INSERT of the identical triple would violate the real unique index at this point (the
    // constraint has no `WHERE isDeleted = false` clause) — proving create() must reactivate, not insert.
    await expect(
      testApp.prisma.teachingAssignment.create({
        data: {
          teacherId: chain.teacher.id,
          subjectId: chain.subject.id,
          groupId: chain.group.id,
        },
      }),
    ).rejects.toThrow();

    const reactivated = await service.create(
      {
        teacherId: chain.teacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      },
      superAdmin,
    );

    expect(reactivated.id).toBe(original.id);
    expect(reactivated.isDeleted).toBe(false);

    const count = await testApp.prisma.teachingAssignment.count({
      where: {
        teacherId: chain.teacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      },
    });
    expect(count).toBe(1); // exactly one row for this triple, ever
  });

  it('update() moving to a colliding (teacher, subject) pair for the same group hits the real unique index (409)', async () => {
    const branch = await createBranch(testApp.prisma);
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branch.id,
    });
    const secondTeacher = await createTeacher(testApp.prisma, branch.id);
    const second = await service.create(
      {
        teacherId: secondTeacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      },
      superAdmin,
    );

    await expect(
      service.update(second.id, { teacherId: chain.teacher.id }, superAdmin),
    ).rejects.toMatchObject({ status: 409 });
  });
});
