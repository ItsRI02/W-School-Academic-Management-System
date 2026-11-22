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
  createSuperAdmin,
  createStudent,
  createAcademicChain,
  createCourseSession,
  createEnrollment,
  DEFAULT_PASSWORD,
} from '../factories';

function today(): Date {
  return new Date(new Date().toISOString().slice(0, 10));
}

describe('Attendance (e2e)', () => {
  let testApp: TestApp;

  let branch: any;
  let tokenAdmin: string;
  let adminId: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    // Identity fixtures + login happen once for the whole file (see reset-db.ts for why).
    branch = await createBranch(testApp.prisma);
    const { user: admin } = await createAdmin(testApp.prisma, branch.id);
    adminId = admin.id;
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

  async function enrolledStudentWithSession(
    overrides: {
      branchId?: string;
      sessionDate?: Date;
      sessionStatus?: 'SCHEDULED' | 'CANCELLED';
      startTime?: string;
      endTime?: string;
    } = {},
  ) {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: overrides.branchId ?? branch.id,
    });
    const student = await createStudent(
      testApp.prisma,
      overrides.branchId ?? branch.id,
    );
    const enrollment = await createEnrollment(testApp.prisma, {
      studentId: student.id,
      courseId: chain.course.id,
      courseTermId: chain.courseTerm.id,
      groupId: chain.group.id,
    });
    const session = await createCourseSession(
      testApp.prisma,
      {
        groupId: chain.group.id,
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
      },
      {
        date: overrides.sessionDate ?? today(),
        status: overrides.sessionStatus ?? 'SCHEDULED',
        ...(overrides.startTime ? { startTime: overrides.startTime } : {}),
        ...(overrides.endTime ? { endTime: overrides.endTime } : {}),
      },
    );
    return { chain, student, enrollment, session };
  }

  it('1. a valid barcode scan creates attendance', async () => {
    const { student, session } = await enrolledStudentWithSession();

    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toHaveLength(1);
    expect(res.body.records[0].courseSessionId).toBe(session.id);
    expect(res.body.records[0].status).toBe('PRESENT');
  });

  it("2. every applicable session across all the student's active groups today is marked PRESENT", async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const sessions = [];
    for (const name of ['English', 'Math', 'Physics']) {
      const chain = await createAcademicChain(testApp.prisma, {
        branchId: branch.id,
      });
      await createEnrollment(testApp.prisma, {
        studentId: student.id,
        courseId: chain.course.id,
        courseTermId: chain.courseTerm.id,
        groupId: chain.group.id,
      });
      const session = await createCourseSession(testApp.prisma, {
        groupId: chain.group.id,
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
      });
      sessions.push(session);
    }

    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toHaveLength(3);
    expect(res.body.records.every((r: any) => r.status === 'PRESENT')).toBe(
      true,
    );
    expect(
      new Set(res.body.records.map((r: any) => r.courseSessionId)),
    ).toEqual(new Set(sessions.map((s) => s.id)));
  });

  it('3. sessions belonging to a group the student is NOT enrolled in are not marked', async () => {
    const { student } = await enrolledStudentWithSession();
    const otherChain = await createAcademicChain(testApp.prisma, {
      branchId: branch.id,
    });
    await createCourseSession(testApp.prisma, {
      groupId: otherChain.group.id,
      teachingAssignmentId: otherChain.teachingAssignment.id,
      roomId: otherChain.room.id,
    });

    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toHaveLength(1); // only the one group the student IS enrolled in
  });

  it('5. sessions from another branch are not marked, even if somehow enrolled', async () => {
    const otherBranch = await createBranch(testApp.prisma);
    const otherAdmin = await createAdmin(testApp.prisma, otherBranch.id);
    const otherToken = (
      await loginAs(testApp.app, otherAdmin.user.email, DEFAULT_PASSWORD)
    ).accessToken;

    const { student } = await enrolledStudentWithSession({
      branchId: otherBranch.id,
    });

    // Admin from `branch` cannot even check in a student from `otherBranch`
    await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(403);

    // but the correct branch's admin can
    await request(server())
      .post('/attendance/check-in')
      .set(...bearer(otherToken))
      .send({ studentCode: student.studentCode })
      .expect(201);
  });

  it('6. cancelled CourseSessions are not marked PRESENT', async () => {
    const { student } = await enrolledStudentWithSession({
      sessionStatus: 'CANCELLED',
    });

    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toHaveLength(0);
  });

  it('7. soft-deleted group is ignored — no attendance created for its sessions', async () => {
    const { student, chain } = await enrolledStudentWithSession();
    await testApp.prisma.group.update({
      where: { id: chain.group.id },
      data: { isDeleted: true },
    });

    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toHaveLength(0);
  });

  it('8. repeated scan on the same day is idempotent — no duplicate records', async () => {
    const { student, session } = await enrolledStudentWithSession();

    const first = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);
    const second = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(first.body.records[0].wasCreated).toBe(true);
    expect(second.body.records[0].wasCreated).toBe(false);
    expect(second.body.records[0].attendanceId).toBe(
      first.body.records[0].attendanceId,
    );

    const rows = await testApp.prisma.attendance.findMany({
      where: { studentId: student.id, courseSessionId: session.id },
    });
    expect(rows).toHaveLength(1);
  });

  it('9. concurrent scans are safe — at most one Attendance row per (student, session)', async () => {
    const { student, session } = await enrolledStudentWithSession();

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(server())
          .post('/attendance/check-in')
          .set(...bearer(tokenAdmin))
          .send({ studentCode: student.studentCode }),
      ),
    );

    expect(results.every((r) => r.status === 201)).toBe(true);

    const rows = await testApp.prisma.attendance.findMany({
      where: { studentId: student.id, courseSessionId: session.id },
    });
    expect(rows).toHaveLength(1);
  });

  it('10. invalid barcode returns 404', async () => {
    await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: 'DOES_NOT_EXIST' })
      .expect(404);
  });

  it('11. a soft-deleted student cannot check in', async () => {
    const student = await createStudent(testApp.prisma, branch.id, {
      isDeleted: true,
    });
    await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(404);
  });

  it('12. a student with no applicable sessions today gets an empty records array (still 201)', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const res = await request(server())
      .post('/attendance/check-in')
      .set(...bearer(tokenAdmin))
      .send({ studentCode: student.studentCode })
      .expect(201);

    expect(res.body.records).toEqual([]);
  });

  describe('cancellation / correction', () => {
    it('cancels a specific PRESENT record: it stays in the DB with status CANCELLED and audit metadata', async () => {
      const { student, session } = await enrolledStudentWithSession();
      const checkIn = await request(server())
        .post('/attendance/check-in')
        .set(...bearer(tokenAdmin))
        .send({ studentCode: student.studentCode })
        .expect(201);
      const attendanceId = checkIn.body.records[0].attendanceId;

      const res = await request(server())
        .patch(`/attendance/${attendanceId}/cancel`)
        .set(...bearer(tokenAdmin))
        .send({ reason: 'Left early' })
        .expect(200);

      expect(res.body.status).toBe('CANCELLED');
      expect(res.body.cancellationReason).toBe('Left early');
      expect(res.body.cancelledById).toBe(adminId);
      expect(res.body.cancelledAt).toEqual(expect.any(String));

      const stillExists = await testApp.prisma.attendance.findUnique({
        where: { id: attendanceId },
      });
      expect(stillExists).not.toBeNull(); // never hard-deleted
      expect(stillExists?.courseSessionId).toBe(session.id);
    });

    it('multi-session scenario: cancelling one session leaves the others PRESENT', async () => {
      const student = await createStudent(testApp.prisma, branch.id);
      const attendanceIds: string[] = [];
      for (const _name of ['English', 'Math', 'Physics']) {
        const chain = await createAcademicChain(testApp.prisma, {
          branchId: branch.id,
        });
        await createEnrollment(testApp.prisma, {
          studentId: student.id,
          courseId: chain.course.id,
          courseTermId: chain.courseTerm.id,
          groupId: chain.group.id,
        });
        await createCourseSession(testApp.prisma, {
          groupId: chain.group.id,
          teachingAssignmentId: chain.teachingAssignment.id,
          roomId: chain.room.id,
        });
      }

      const checkIn = await request(server())
        .post('/attendance/check-in')
        .set(...bearer(tokenAdmin))
        .send({ studentCode: student.studentCode })
        .expect(201);
      checkIn.body.records.forEach((r: any) =>
        attendanceIds.push(r.attendanceId),
      );

      await request(server())
        .patch(`/attendance/${attendanceIds[2]}/cancel`)
        .set(...bearer(tokenAdmin))
        .send({})
        .expect(200);

      const history = await request(server())
        .get(`/attendance/students/${student.id}`)
        .set(...bearer(tokenAdmin))
        .expect(200);
      const statuses = history.body.data.map((r: any) => r.status).sort();
      expect(statuses).toEqual(['CANCELLED', 'PRESENT', 'PRESENT']);
    });

    it('ADMIN cannot cancel attendance for a student in another branch (403)', async () => {
      const otherBranch = await createBranch(testApp.prisma);
      const otherAdmin = await createAdmin(testApp.prisma, otherBranch.id);
      const otherToken = (
        await loginAs(testApp.app, otherAdmin.user.email, DEFAULT_PASSWORD)
      ).accessToken;

      const { student } = await enrolledStudentWithSession();
      const checkIn = await request(server())
        .post('/attendance/check-in')
        .set(...bearer(tokenAdmin))
        .send({ studentCode: student.studentCode })
        .expect(201);

      await request(server())
        .patch(`/attendance/${checkIn.body.records[0].attendanceId}/cancel`)
        .set(...bearer(otherToken))
        .send({})
        .expect(403);
    });

    it('SUPER_ADMIN can cancel attendance across branches', async () => {
      const { user: superAdmin } = await createSuperAdmin(testApp.prisma);
      const superToken = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;

      const { student } = await enrolledStudentWithSession();
      const checkIn = await request(server())
        .post('/attendance/check-in')
        .set(...bearer(tokenAdmin))
        .send({ studentCode: student.studentCode })
        .expect(201);

      await request(server())
        .patch(`/attendance/${checkIn.body.records[0].attendanceId}/cancel`)
        .set(...bearer(superToken))
        .send({})
        .expect(200);
    });
  });

  describe('GET /attendance/groups/:groupId/history', () => {
    /**
     * Scans the student in, then cancels the *session* (not the attendance).
     * Cancelling a session only flips CourseSession.status to CANCELLED, so the
     * session row and the PRESENT record it holds both survive — and both must
     * still be visible in the historical view.
     */
    async function groupWithAttendanceOnACancelledSession() {
      // A window spanning the whole day, so the scan lands whatever the clock
      // says when the suite runs — check-in only accepts a session that has
      // not ended yet.
      const { chain, student, session } = await enrolledStudentWithSession({
        startTime: '00:00',
        endTime: '23:59',
      });

      const checkIn = await request(server())
        .post('/attendance/check-in')
        .set(...bearer(tokenAdmin))
        .send({ studentCode: student.studentCode })
        .expect(201);
      expect(checkIn.body.records[0].status).toBe('PRESENT');

      await request(server())
        .patch(`/course-sessions/${session.id}/cancel`)
        .set(...bearer(tokenAdmin))
        .send({})
        .expect(200);

      return { chain, student, session };
    }

    it('ADMIN still sees a cancelled-but-not-deleted session and its PRESENT record', async () => {
      const { chain, student, session } =
        await groupWithAttendanceOnACancelledSession();

      const res = await request(server())
        .get(`/attendance/groups/${chain.group.id}/history`)
        .set(...bearer(tokenAdmin))
        .expect(200);

      expect(res.body.group.id).toBe(chain.group.id);
      expect(res.body.sessions.map((s: any) => s.id)).toContain(session.id);
      expect(res.body.students.length).toBeGreaterThan(0);

      const row = res.body.students.find((s: any) => s.studentId === student.id);
      expect(row).toBeDefined();
      const record = row.records.find((r: any) => r.sessionId === session.id);
      expect(record.status).toBe('PRESENT');
      expect(record.attendanceId).toBeTruthy();
    });

    it('SUPER_ADMIN sees the same cancelled session and record', async () => {
      const { user: superAdmin } = await createSuperAdmin(testApp.prisma);
      const superToken = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;

      const { chain, student, session } =
        await groupWithAttendanceOnACancelledSession();

      const res = await request(server())
        .get(`/attendance/groups/${chain.group.id}/history`)
        .set(...bearer(superToken))
        .expect(200);

      expect(res.body.sessions.map((s: any) => s.id)).toContain(session.id);
      const row = res.body.students.find((s: any) => s.studentId === student.id);
      const record = row.records.find((r: any) => r.sessionId === session.id);
      expect(record.status).toBe('PRESENT');
    });

    it('cancelling a session deletes neither the session nor the attendance row', async () => {
      const { session } = await groupWithAttendanceOnACancelledSession();

      const stored = await testApp.prisma.courseSession.findUnique({
        where: { id: session.id },
      });
      expect(stored).not.toBeNull();
      expect(stored!.status).toBe('CANCELLED');
      expect(stored!.isDeleted).toBe(false);

      const records = await testApp.prisma.attendance.findMany({
        where: { courseSessionId: session.id },
      });
      expect(records).toHaveLength(1);
      expect(records[0].status).toBe('PRESENT');
    });

    it('a soft-deleted session stays out of history', async () => {
      const { chain, session } = await groupWithAttendanceOnACancelledSession();
      await testApp.prisma.courseSession.update({
        where: { id: session.id },
        data: { isDeleted: true },
      });

      const res = await request(server())
        .get(`/attendance/groups/${chain.group.id}/history`)
        .set(...bearer(tokenAdmin))
        .expect(200);

      expect(res.body.sessions.map((s: any) => s.id)).not.toContain(session.id);
    });
  });
});
