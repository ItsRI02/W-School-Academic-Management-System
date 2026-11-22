import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase, resetDomainData } from '../helpers/reset-db';
import { bearer, loginAs } from '../helpers/auth.helper';
import {
  createBranch,
  createAdmin,
  createStudent,
  createCourse,
  createCourseTerm,
  createGroup,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Enrollments (e2e)', () => {
  let testApp: TestApp;

  let branch: any;
  let tokenAdmin: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    // Identity fixtures + login happen once for the whole file (see reset-db.ts for why).
    branch = await createBranch(testApp.prisma);
    const { user: admin } = await createAdmin(testApp.prisma, branch.id);
    tokenAdmin = (await loginAs(testApp.app, admin.email, DEFAULT_PASSWORD))
      .accessToken;
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  beforeEach(async () => {
    await resetDomainData(testApp.prisma);
  });

  const server = () => testApp.app.getHttpServer();

  async function courseWithGroup(overrides: { branchId?: string } = {}) {
    const course = await createCourse(testApp.prisma);
    const term = await createCourseTerm(testApp.prisma, course.id);
    const group = await createGroup(
      testApp.prisma,
      term.id,
      overrides.branchId ?? branch.id,
    );
    return { course, term, group };
  }

  it('1. student can enroll in Course A', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group } = await courseWithGroup();

    const res = await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(201);

    expect(res.body.status).toBe('ACTIVE');
  });

  it('2. the same student can also enroll in Course B', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group: groupA } = await courseWithGroup();
    const { group: groupB } = await courseWithGroup();

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupA.id })
      .expect(201);
    const res = await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupB.id })
      .expect(201);

    expect(res.body.status).toBe('ACTIVE');
  });

  it('3. student cannot have two ACTIVE enrollments in the same course (409), even via a second group in the same course', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const course = await createCourse(testApp.prisma);
    const term = await createCourseTerm(testApp.prisma, course.id);
    const groupA = await createGroup(testApp.prisma, term.id, branch.id, {
      name: 'Group A',
    });
    const groupB = await createGroup(testApp.prisma, term.id, branch.id, {
      name: 'Group B',
    });

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupA.id })
      .expect(201);

    // 4. student cannot belong to Group A and Group B within the SAME course
    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupB.id })
      .expect(409);
  });

  it('5. student can belong to Course A -> Group A and Course B -> Group B simultaneously', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group: groupA } = await courseWithGroup();
    const { group: groupB } = await courseWithGroup();

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupA.id })
      .expect(201);
    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: groupB.id })
      .expect(201);

    const list = await request(server())
      .get('/enrollments')
      .set(...bearer(tokenAdmin))
      .query({ studentId: student.id })
      .expect(200);
    expect(list.body.data).toHaveLength(2);
  });

  it('6. group must belong to the selected course (implicit — course/term are derived from the group, so this can never mismatch)', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group } = await courseWithGroup();

    const res = await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(201);

    expect(res.body.courseId).toBeDefined();
  });

  it('7. student must belong to the same branch as the group', async () => {
    const otherBranch = await createBranch(testApp.prisma);
    const student = await createStudent(testApp.prisma, otherBranch.id);
    const { group } = await courseWithGroup(); // group is in `branch`, student is in `otherBranch`

    // the caller (ADMIN of `branch`) IS authorized for this group — the group's own branch is theirs.
    // The failure is that studentId and groupId reference incompatible branches, which is a request
    // consistency problem (400), the same class of error as tests 9/10 below (deleted course/group) —
    // not an authorization problem (403). assertBranchAccess only gates the group side.
    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(400);
  });

  it('8. deleted student cannot enroll', async () => {
    const student = await createStudent(testApp.prisma, branch.id, {
      isDeleted: true,
    });
    const { group } = await courseWithGroup();

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(404);
  });

  it('9. deleted course cannot receive enrollment', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const course = await createCourse(testApp.prisma, { isDeleted: true });
    const term = await createCourseTerm(testApp.prisma, course.id);
    const group = await createGroup(testApp.prisma, term.id, branch.id);

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(400);
  });

  it('10. deleted group cannot receive enrollment', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group } = await courseWithGroup();
    await testApp.prisma.group.update({
      where: { id: group.id },
      data: { isDeleted: true },
    });

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(404);
  });

  it('11. duplicate enrollment returns 409 with a meaningful message', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group } = await courseWithGroup();

    await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(201);
    const res = await request(server())
      .post('/enrollments')
      .set(...bearer(tokenAdmin))
      .send({ studentId: student.id, groupId: group.id })
      .expect(409);

    expect(res.body.message).toMatch(/already/i);
  });

  it('12. concurrent duplicate-enrollment requests do not create two active enrollments', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const { group } = await courseWithGroup();

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server())
          .post('/enrollments')
          .set(...bearer(tokenAdmin))
          .send({ studentId: student.id, groupId: group.id }),
      ),
    );

    const succeeded = results.filter((r) => r.status === 201);
    const conflicted = results.filter((r) => r.status === 409);
    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(4);

    const rows = await testApp.prisma.enrollment.findMany({
      where: { studentId: student.id, status: 'ACTIVE' },
    });
    expect(rows).toHaveLength(1);
  });

  describe('group capacity', () => {
    it('the last available slot succeeds', async () => {
      const { group } = await courseWithGroup();
      await testApp.prisma.group.update({
        where: { id: group.id },
        data: { capacity: 1 },
      });
      const student = await createStudent(testApp.prisma, branch.id);

      await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: student.id, groupId: group.id })
        .expect(201);
    });

    it('over-capacity enrollment is rejected with 409', async () => {
      const { group } = await courseWithGroup();
      await testApp.prisma.group.update({
        where: { id: group.id },
        data: { capacity: 1 },
      });
      const s1 = await createStudent(testApp.prisma, branch.id);
      const s2 = await createStudent(testApp.prisma, branch.id);

      await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: s1.id, groupId: group.id })
        .expect(201);
      await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: s2.id, groupId: group.id })
        .expect(409);
    });

    it('concurrent enrollment requests cannot exceed capacity', async () => {
      const { group } = await courseWithGroup();
      await testApp.prisma.group.update({
        where: { id: group.id },
        data: { capacity: 3 },
      });
      const students = await Promise.all(
        Array.from({ length: 8 }, () =>
          createStudent(testApp.prisma, branch.id),
        ),
      );

      const results = await Promise.all(
        students.map((s) =>
          request(server())
            .post('/enrollments')
            .set(...bearer(tokenAdmin))
            .send({ studentId: s.id, groupId: group.id }),
        ),
      );

      const succeeded = results.filter((r) => r.status === 201);
      expect(succeeded).toHaveLength(3);

      const rows = await testApp.prisma.enrollment.findMany({
        where: { groupId: group.id, status: 'ACTIVE' },
      });
      expect(rows).toHaveLength(3);
    });
  });

  describe('move between groups and cancel', () => {
    it('moves an active enrollment to another group in the same term', async () => {
      const student = await createStudent(testApp.prisma, branch.id);
      const course = await createCourse(testApp.prisma);
      const term = await createCourseTerm(testApp.prisma, course.id);
      const groupA = await createGroup(testApp.prisma, term.id, branch.id, {
        name: 'Group A',
      });
      const groupB = await createGroup(testApp.prisma, term.id, branch.id, {
        name: 'Group B',
      });

      const enr = await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: student.id, groupId: groupA.id })
        .expect(201);

      const moved = await request(server())
        .patch(`/enrollments/${enr.body.id}`)
        .set(...bearer(tokenAdmin))
        .send({ groupId: groupB.id })
        .expect(200);

      expect(moved.body.groupId).toBe(groupB.id);
    });

    it('cancelling preserves the record and frees the student to re-enroll', async () => {
      const student = await createStudent(testApp.prisma, branch.id);
      const { group } = await courseWithGroup();

      const enr = await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: student.id, groupId: group.id })
        .expect(201);
      await request(server())
        .post(`/enrollments/${enr.body.id}/cancel`)
        .set(...bearer(tokenAdmin))
        .expect(201);

      const cancelled = await testApp.prisma.enrollment.findUnique({
        where: { id: enr.body.id },
      });
      expect(cancelled?.status).toBe('CANCELLED');
      expect(cancelled?.isDeleted).toBe(false); // never hard-deleted

      // re-enrollment now succeeds
      await request(server())
        .post('/enrollments')
        .set(...bearer(tokenAdmin))
        .send({ studentId: student.id, groupId: group.id })
        .expect(201);
    });
  });
});
