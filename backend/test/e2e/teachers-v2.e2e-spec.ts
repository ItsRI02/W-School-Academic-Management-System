import * as bcrypt from 'bcrypt';
import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import { bearer, loginAs } from '../helpers/auth.helper';
import {
  createAcademicChain,
  createAdmin,
  createBranch,
  createCourseSession,
  createEnrollment,
  createSchedule,
  createStudent,
  createSuperAdmin,
  createTeacher,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';
import { UserRole } from '../../generated/prisma/client';

const SESSION_DATE = '2026-09-28';

const observationBody = (groupId: string, overrides: object = {}) => ({
  date: SESSION_DATE,
  groupId,
  goals: 'DOM manipulation and event handling',
  content: 'Events bound to page elements, with a practical exercise.',
  problems: 'Some students needed extra time.',
  progress: 80,
  ...overrides,
});

/**
 * Teachers V2: teacher accounts, the /teachers/me surface, observations, pedagogical monitoring, and
 * SUPER_ADMIN management of a teacher's account/rank/score.
 *
 * POST /auth/login is throttled to 5 requests/60s per app instance, so — like users.e2e-spec.ts — each
 * group below boots its own app and stays within 5 logins. Tests inside a group build on each other
 * (create, then read, then update), so nothing is reset between them.
 */
describe('Teachers V2 (e2e)', () => {
  describe('Group 1 — teacher platform & authorization matrix (5 logins)', () => {
    let testApp: TestApp;
    let chainA: Awaited<ReturnType<typeof createAcademicChain>>;
    let chainB: Awaited<ReturnType<typeof createAcademicChain>>;
    let tokenSuperAdmin: string;
    let tokenAdmin: string;
    let tokenTeacherA: string;
    let tokenTeacherB: string;
    let tokenManager: string;
    let sessionA: any;
    let sessionB: any;
    let observationId: string;

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma } = testApp;
      await resetDatabase(prisma);

      const branch = await createBranch(prisma, { code: 'CHL' });
      // Two independent teacher+group chains in the same branch: A must never reach B's data.
      chainA = await createAcademicChain(prisma, { branchId: branch.id });
      chainB = await createAcademicChain(prisma, { branchId: branch.id });
      // A third teacher holding a manager role, teaching nothing.
      const chainManager = await createAcademicChain(prisma, {
        branchId: branch.id,
      });
      // The manager below is a CODING_MANAGER: a specialization manager only follows
      // courses of its own specialization, so these are coding courses.
      await prisma.course.updateMany({ data: { specializations: ['CODING'] } });

      const student = await createStudent(prisma, branch.id);
      await createEnrollment(prisma, {
        studentId: student.id,
        courseId: chainA.course.id,
        courseTermId: chainA.courseTerm.id,
        groupId: chainA.group.id,
      });
      await createSchedule(
        prisma,
        {
          groupId: chainA.group.id,
          teachingAssignmentId: chainA.teachingAssignment.id,
          roomId: chainA.room.id,
        },
        { dayOfWeek: 6, startTime: '14:00', endTime: '16:00' },
      );
      sessionA = await createCourseSession(
        prisma,
        {
          groupId: chainA.group.id,
          teachingAssignmentId: chainA.teachingAssignment.id,
          roomId: chainA.room.id,
        },
        { date: new Date(SESSION_DATE) },
      );
      sessionB = await createCourseSession(
        prisma,
        {
          groupId: chainB.group.id,
          teachingAssignmentId: chainB.teachingAssignment.id,
          roomId: chainB.room.id,
        },
        { date: new Date(SESSION_DATE) },
      );

      const { user: superAdmin } = await createSuperAdmin(prisma);
      const { user: admin } = await createAdmin(prisma, branch.id);
      const a = await createTeacherAccount(prisma, chainA.teacher);
      const b = await createTeacherAccount(prisma, chainB.teacher);
      const m = await createTeacherAccount(
        prisma,
        chainManager.teacher,
        UserRole.CODING_MANAGER,
      );

      const login = async (email: string, password = DEFAULT_PASSWORD) =>
        (await loginAs(testApp.app, email, password)).accessToken;
      tokenSuperAdmin = await login(superAdmin.email);
      tokenAdmin = await login(admin.email);
      tokenTeacherA = await login(a.user.email, a.password);
      tokenTeacherB = await login(b.user.email, b.password);
      tokenManager = await login(m.user.email, m.password);
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const get = (path: string, token: string) =>
      request(server())
        .get(path)
        .set(...bearer(token));

    // ---------------------------------------------------------------- profile

    it('a teacher retrieves their own profile, with no password material', async () => {
      const res = await get('/teachers/me', tokenTeacherA).expect(200);

      expect(res.body.id).toBe(chainA.teacher.id);
      expect(res.body.role).toBe('TEACHER');
      expect(res.body.isManager).toBe(false);
      expect(res.body.branch.id).toBe(chainA.teacher.branchId);
      expect(res.body.rank).toBeNull();
      expect(res.body.score).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    });

    it('a manager role is reported as a manager on its own profile', async () => {
      const res = await get('/teachers/me', tokenManager).expect(200);
      expect(res.body.role).toBe('CODING_MANAGER');
      expect(res.body.isManager).toBe(true);
    });

    it('an ADMIN has no teacher platform', async () => {
      await get('/teachers/me', tokenAdmin).expect(403);
    });

    it("a SUPER_ADMIN without a teacher record gets 404, not someone else's profile", async () => {
      await get('/teachers/me', tokenSuperAdmin).expect(404);
    });

    // ------------------------------------------- teacher accounts vs admin API

    it.each([
      '/students',
      '/teachers',
      '/groups',
      '/enrollments',
      '/course-sessions',
      '/schedules',
      '/users',
      '/teacher-ranks',
    ])(
      'a teacher account is refused on the back-office route %s',
      async (path) => {
        await get(path, tokenTeacherA).expect(403);
        await get(path, tokenManager).expect(403);
      },
    );

    it('a teacher cannot read another teacher through the admin route', async () => {
      await get(`/teachers/${chainB.teacher.id}`, tokenTeacherA).expect(403);
      await get(`/teachers/${chainB.teacher.id}/account`, tokenTeacherA).expect(
        403,
      );
    });

    it('the existing admin routes keep working for ADMIN and SUPER_ADMIN', async () => {
      await get('/teachers', tokenAdmin).expect(200);
      await get('/groups', tokenAdmin).expect(200);
      await get(`/teachers/${chainA.teacher.id}`, tokenSuperAdmin).expect(200);
    });

    // ----------------------------------------------------------------- groups

    it('a teacher sees only the groups they teach', async () => {
      const res = await get('/teachers/me/groups', tokenTeacherA).expect(200);

      expect(res.body.map((g: any) => g.id)).toEqual([chainA.group.id]);
      expect(res.body[0].studentCount).toBe(1);
      expect(res.body[0].course.id).toBe(chainA.course.id);
      expect(res.body[0].schedules).toEqual([
        expect.objectContaining({
          dayOfWeek: 6,
          startTime: '14:00',
          endTime: '16:00',
        }),
      ]);
      expect(res.body[0].progress).toBeNull();

      const other = await get('/teachers/me/groups', tokenTeacherB).expect(200);
      expect(other.body.map((g: any) => g.id)).toEqual([chainB.group.id]);
    });

    it('a teacher sees only their own weekly schedule', async () => {
      const mine = await get('/teachers/me/schedule', tokenTeacherA).expect(
        200,
      );
      expect(mine.body).toHaveLength(1);
      expect(mine.body[0].group.id).toBe(chainA.group.id);

      const other = await get('/teachers/me/schedule', tokenTeacherB).expect(
        200,
      );
      expect(other.body).toEqual([]);
    });

    // ----------------------------------------------------------- observations

    it('a teacher creates an observation for their own group, linked to the matching session', async () => {
      const res = await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(observationBody(chainA.group.id))
        .expect(201);

      observationId = res.body.id;
      expect(res.body.teacher.id).toBe(chainA.teacher.id);
      expect(res.body.group.id).toBe(chainA.group.id);
      expect(res.body.date).toBe(SESSION_DATE);
      expect(res.body.progress).toBe(80);
      expect(res.body.courseSessionId).toBe(sessionA.id);
    });

    it('a second observation for the same session is a 409', async () => {
      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(observationBody(chainA.group.id))
        .expect(409);
    });

    it('a teacherId in the body is rejected — the teacher always comes from the token', async () => {
      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(
          observationBody(chainA.group.id, {
            date: '2026-09-21',
            teacherId: chainB.teacher.id,
          }),
        )
        .expect(400);

      const forB = await testApp.prisma.observation.count({
        where: { teacherId: chainB.teacher.id },
      });
      expect(forB).toBe(0);
    });

    it("a teacher cannot create an observation for another teacher's group", async () => {
      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(observationBody(chainB.group.id))
        .expect(403);
    });

    it("a teacher cannot attach an observation to another teacher's session", async () => {
      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(
          observationBody(chainA.group.id, {
            date: '2026-09-21',
            courseSessionId: sessionB.id,
          }),
        )
        .expect(403);
    });

    it.each([
      ['progress above 100', { progress: 101 }],
      ['negative progress', { progress: -5 }],
      ['non-integer progress', { progress: 50.5 }],
      ['missing progress', { progress: undefined }],
      ['missing goals', { goals: undefined }],
      ['blank goals', { goals: '   ' }],
      ['missing content', { content: undefined }],
      ['missing date', { date: undefined }],
      ['impossible date', { date: '2026-02-30' }],
      ['missing group', { groupId: undefined }],
      ['malformed group id', { groupId: 'g1' }],
    ])('validation rejects %s', async (_label, overrides) => {
      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(
          observationBody(chainA.group.id, {
            date: '2026-09-21',
            ...overrides,
          }),
        )
        .expect(400);
    });

    it('problems is optional and progress is not restricted to steps of 5', async () => {
      const res = await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(
          observationBody(chainA.group.id, {
            date: '2025-12-20',
            problems: undefined,
            progress: 37,
          }),
        )
        .expect(201);

      expect(res.body.problems).toBeNull();
      expect(res.body.progress).toBe(37);
      // No session exists on that date, so there is nothing to link to.
      expect(res.body.courseSessionId).toBeNull();
    });

    it('a teacher views and lists their own observations, with filters', async () => {
      const one = await get(
        `/teachers/me/observations/${observationId}`,
        tokenTeacherA,
      ).expect(200);
      expect(one.body.id).toBe(observationId);

      const all = await get('/teachers/me/observations', tokenTeacherA).expect(
        200,
      );
      expect(all.body.meta.total).toBe(2);
      expect(all.body.data[0].id).toBe(observationId); // newest date first

      const y2025 = await get(
        '/teachers/me/observations?year=2025',
        tokenTeacherA,
      ).expect(200);
      expect(y2025.body.data.map((o: any) => o.date)).toEqual(['2025-12-20']);

      const ranged = await get(
        '/teachers/me/observations?dateFrom=2026-01-01&dateTo=2026-12-31',
        tokenTeacherA,
      ).expect(200);
      expect(ranged.body.data.map((o: any) => o.id)).toEqual([observationId]);

      const byGroup = await get(
        `/teachers/me/observations?groupId=${chainB.group.id}`,
        tokenTeacherA,
      ).expect(200);
      expect(byGroup.body.data).toEqual([]);
    });

    it("a teacher cannot view or update another teacher's observation", async () => {
      await get(
        `/teachers/me/observations/${observationId}`,
        tokenTeacherB,
      ).expect(404);

      await request(server())
        .patch(`/teachers/me/observations/${observationId}`)
        .set(...bearer(tokenTeacherB))
        .send({ progress: 0 })
        .expect(404);

      const other = await get(
        '/teachers/me/observations',
        tokenTeacherB,
      ).expect(200);
      expect(other.body.data).toEqual([]);
    });

    it('a teacher updates their own observation', async () => {
      const res = await request(server())
        .patch(`/teachers/me/observations/${observationId}`)
        .set(...bearer(tokenTeacherA))
        .send({ progress: 95, problems: '' })
        .expect(200);

      expect(res.body.progress).toBe(95);
      expect(res.body.problems).toBeNull();
      expect(res.body.goals).toBe('DOM manipulation and event handling');
      expect(res.body.courseSessionId).toBe(sessionA.id);

      await request(server())
        .patch(`/teachers/me/observations/${observationId}`)
        .set(...bearer(tokenTeacherA))
        .send({ groupId: chainB.group.id })
        .expect(400);
    });

    it('group progress and the dashboard are computed from the observations', async () => {
      const groups = await get('/teachers/me/groups', tokenTeacherA).expect(
        200,
      );
      expect(groups.body[0].observationCount).toBe(2);
      expect(groups.body[0].progress).toBe(66); // (95 + 37) / 2

      const res = await get('/teachers/me/dashboard', tokenTeacherA).expect(
        200,
      );
      expect(res.body.groupCount).toBe(1);
      expect(res.body.observationCount).toBe(2);
      expect(res.body.averageProgress).toBe(66);
      expect(res.body.groupProgress).toEqual([
        { groupId: chainA.group.id, name: chainA.group.name, progress: 66 },
      ]);
      expect(res.body.recentObservations).toHaveLength(2);
      expect(typeof res.body.sessionsThisWeek).toBe('number');
    });

    // ------------------------------------------------------------- monitoring

    it('a plain teacher and an ADMIN cannot reach pedagogical monitoring', async () => {
      await get('/observations', tokenTeacherA).expect(403);
      await get('/observations/stats', tokenTeacherA).expect(403);
      await get('/observations', tokenAdmin).expect(403);
    });

    it('a manager views observations of teachers in their branch', async () => {
      const res = await get('/observations', tokenManager).expect(200);
      expect(res.body.meta.total).toBe(2);
      expect(res.body.data[0].teacher).toEqual({
        id: chainA.teacher.id,
        firstName: chainA.teacher.firstName,
        lastName: chainA.teacher.lastName,
      });

      const searched = await get(
        `/observations?search=${encodeURIComponent(chainA.teacher.lastName)}`,
        tokenManager,
      ).expect(200);
      expect(searched.body.meta.total).toBe(2);

      const none = await get(
        '/observations?search=nobody-by-this-name',
        tokenManager,
      ).expect(200);
      expect(none.body.data).toEqual([]);

      const byTeacher = await get(
        `/observations?teacherId=${chainB.teacher.id}`,
        tokenManager,
      ).expect(200);
      expect(byTeacher.body.data).toEqual([]);

      const stats = await get('/observations/stats', tokenManager).expect(200);
      expect(stats.body.activeTeacherCount).toBe(3);
      expect(stats.body.averageProgress).toBe(66);
    });

    it('SUPER_ADMIN views every observation', async () => {
      const res = await get('/observations', tokenSuperAdmin).expect(200);
      expect(res.body.meta.total).toBe(2);
    });

    // ------------------------------------- account management is SUPER_ADMIN only

    it.each([
      ['a teacher (on themselves)', () => tokenTeacherA],
      ['a manager', () => tokenManager],
      ['an ADMIN', () => tokenAdmin],
    ])(
      '%s cannot change role, rank, score, email or password',
      async (_l, token) => {
        await request(server())
          .patch(`/teachers/${chainA.teacher.id}/account`)
          .set(...bearer(token()))
          .send({ role: 'PEDAGOGIES', score: 100, password: 'Hijacked123!' })
          .expect(403);

        const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
          where: { id: chainA.teacher.id },
          include: { user: true },
        });
        expect(teacher.score).toBeNull();
        expect(teacher.user!.role).toBe('TEACHER');
      },
    );

    it('rank and score cannot be slipped in through the ordinary teacher update', async () => {
      await request(server())
        .patch(`/teachers/${chainA.teacher.id}`)
        .set(...bearer(tokenAdmin))
        .send({ score: 100 })
        .expect(400);
    });

    // ------------------------------------------------------- id tampering

    it('no /teachers/me route can be pointed at another teacher by adding an id', async () => {
      const other = chainB.teacher.id;

      // Profile, groups, schedule and dashboard take no id at all: an added one changes nothing.
      const profile = await get(
        `/teachers/me?teacherId=${other}&id=${other}`,
        tokenTeacherA,
      ).expect(200);
      expect(profile.body.id).toBe(chainA.teacher.id);

      const groups = await get(
        `/teachers/me/groups?teacherId=${other}`,
        tokenTeacherA,
      ).expect(200);
      expect(groups.body.map((g: any) => g.id)).toEqual([chainA.group.id]);

      const schedule = await get(
        `/teachers/me/schedule?teacherId=${other}`,
        tokenTeacherA,
      ).expect(200);
      expect(
        schedule.body.every((s: any) => s.group.id === chainA.group.id),
      ).toBe(true);

      const dashboard = await get(
        `/teachers/me/dashboard?teacherId=${other}`,
        tokenTeacherA,
      ).expect(200);
      expect(dashboard.body.groupCount).toBe(1);
      expect(
        dashboard.body.recentObservations.every(
          (o: any) => o.teacher.id === chainA.teacher.id,
        ),
      ).toBe(true);

      // The observation list validates its query: an unknown teacherId is refused outright.
      await get(
        `/teachers/me/observations?teacherId=${other}`,
        tokenTeacherA,
      ).expect(400);

      // "me" is not a wildcard: another teacher's id in the path is the admin route.
      for (const path of [
        '',
        '/groups',
        '/schedule',
        '/dashboard',
        '/observations',
      ]) {
        const res = await get(`/teachers/${other}${path}`, tokenTeacherA);
        expect([403, 404]).toContain(res.status);
      }
    });

    it('a manager cannot widen monitoring beyond its branch, and a plain teacher gets nothing', async () => {
      const widened = await get(
        '/observations?branchId=3fa85f64-5717-4562-b3fc-2c963f66afa6',
        tokenManager,
      ).expect(200);
      // branchId is ignored for a manager: still exactly its own branch's rows.
      expect(
        widened.body.data.every((o: any) => o.teacher.id === chainA.teacher.id),
      ).toBe(true);
      expect(widened.body.meta.total).toBeGreaterThan(0);

      await get(
        `/observations?teacherId=${chainA.teacher.id}`,
        tokenTeacherB,
      ).expect(403);
    });

    // --------------------------------------------------- configurable rules

    it('"one observation per session" is an application rule that can be switched off', async () => {
      process.env.OBSERVATION_ONE_PER_SESSION = 'false';
      try {
        const res = await request(server())
          .post('/teachers/me/observations')
          .set(...bearer(tokenTeacherA))
          .send(observationBody(chainA.group.id))
          .expect(201);
        // Still linked to the same session — no database constraint stands in the way.
        expect(res.body.courseSessionId).toBe(sessionA.id);
      } finally {
        delete process.env.OBSERVATION_ONE_PER_SESSION;
      }

      await request(server())
        .post('/teachers/me/observations')
        .set(...bearer(tokenTeacherA))
        .send(observationBody(chainA.group.id))
        .expect(409);
    });

    it('group progress follows OBSERVATION_GROUP_PROGRESS_MODE', async () => {
      // Observations for the group now: 95 and 80 on the session date, 37 in 2025.
      const average = await get('/teachers/me/groups', tokenTeacherA).expect(
        200,
      );
      expect(average.body[0].progress).toBe(71); // (95 + 80 + 37) / 3

      process.env.OBSERVATION_GROUP_PROGRESS_MODE = 'latest';
      try {
        const latest = await get('/teachers/me/groups', tokenTeacherA).expect(
          200,
        );
        expect(latest.body[0].progress).toBe(80); // the most recently filed one
      } finally {
        delete process.env.OBSERVATION_GROUP_PROGRESS_MODE;
      }
    });

    it('the dashboard week follows ACADEMY_WEEK_START_DAY', async () => {
      const dayOf = (ymd: string) => new Date(ymd).getUTCDay();

      const saturday = await get(
        '/teachers/me/dashboard',
        tokenTeacherA,
      ).expect(200);
      expect(saturday.body.weekStartDay).toBe(6);
      expect(dayOf(saturday.body.weekStart)).toBe(6);
      expect(dayOf(saturday.body.weekEnd)).toBe(5);

      process.env.ACADEMY_WEEK_START_DAY = '1';
      try {
        const monday = await get(
          '/teachers/me/dashboard',
          tokenTeacherA,
        ).expect(200);
        expect(dayOf(monday.body.weekStart)).toBe(1);
        expect(dayOf(monday.body.weekEnd)).toBe(0);
      } finally {
        delete process.env.ACADEMY_WEEK_START_DAY;
      }
    });
  });

  describe('Group 2 — SUPER_ADMIN account management, passwords, manager scope (5 logins)', () => {
    let testApp: TestApp;
    let chain: Awaited<ReturnType<typeof createAcademicChain>>;
    let otherBranchChain: Awaited<ReturnType<typeof createAcademicChain>>;
    let tokenSuperAdmin: string;
    let tokenOtherBranchManager: string;
    let rankId: string;

    const EMAIL = 'new.teacher@daradjat.test';
    const FIRST_PASSWORD = 'FirstPass123!';
    const SECOND_PASSWORD = 'SecondPass456!';

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma } = testApp;
      await resetDatabase(prisma);

      chain = await createAcademicChain(prisma);
      otherBranchChain = await createAcademicChain(prisma);
      await prisma.observation.create({
        data: {
          teacherId: chain.teacher.id,
          groupId: chain.group.id,
          date: new Date(SESSION_DATE),
          goals: 'g',
          content: 'c',
          progress: 50,
        },
      });

      const { user: superAdmin } = await createSuperAdmin(prisma);
      const manager = await createTeacherAccount(
        prisma,
        otherBranchChain.teacher,
        UserRole.PEDAGOGIES,
      );

      tokenSuperAdmin = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;
      tokenOtherBranchManager = (
        await loginAs(testApp.app, manager.user.email, manager.password)
      ).accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const patchAccount = (body: object, teacherId = chain.teacher.id) =>
      request(server())
        .patch(`/teachers/${teacherId}/account`)
        .set(...bearer(tokenSuperAdmin))
        .send(body);

    it('a manager does not see observations from another branch', async () => {
      const res = await request(server())
        .get(`/observations?branchId=${chain.branch.id}`)
        .set(...bearer(tokenOtherBranchManager))
        .expect(200);
      expect(res.body.data).toEqual([]);

      const all = await request(server())
        .get('/observations')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(all.body.meta.total).toBe(1);
    });

    it('SUPER_ADMIN manages the rank catalog', async () => {
      const res = await request(server())
        .post('/teacher-ranks')
        .set(...bearer(tokenSuperAdmin))
        .send({ name: 'Placeholder rank', sortOrder: 1 })
        .expect(201);
      rankId = res.body.id;

      await request(server())
        .post('/teacher-ranks')
        .set(...bearer(tokenSuperAdmin))
        .send({ name: 'Placeholder rank' })
        .expect(409);

      const renamed = await request(server())
        .patch(`/teacher-ranks/${rankId}`)
        .set(...bearer(tokenSuperAdmin))
        .send({ name: 'Renamed rank' })
        .expect(200);
      expect(renamed.body.name).toBe('Renamed rank');
    });

    it('a teacher without an account needs both email and password to get one', async () => {
      await patchAccount({ email: EMAIL }).expect(400);
      await patchAccount({ role: 'PEDAGOGIES' }).expect(400);
    });

    it.each([
      ['score above 100', { score: 101 }],
      ['negative score', { score: -1 }],
      ['a staff role', { role: 'SUPER_ADMIN' }],
      ['an unknown role', { role: 'ROBOTIC MANAGER' }],
      ['a short password', { email: EMAIL, password: 'short' }],
      ['an unknown rank', { rankId: '3fa85f64-5717-4562-b3fc-2c963f66afa6' }],
    ])('account update rejects %s', async (_label, body) => {
      await patchAccount(body).expect(400);
    });

    it('SUPER_ADMIN creates the account and sets role, rank and score — password is hashed and never returned', async () => {
      const res = await patchAccount({
        email: EMAIL.toUpperCase(),
        password: FIRST_PASSWORD,
        role: 'ROBOTICS_MANAGER',
        rankId,
        score: 92,
      }).expect(200);

      expect(res.body).toMatchObject({
        teacherId: chain.teacher.id,
        hasAccount: true,
        email: EMAIL,
        role: 'ROBOTICS_MANAGER',
        rank: { id: rankId, name: 'Renamed rank' },
        score: 92,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);

      const user = await testApp.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      expect(user.passwordHash).not.toBe(FIRST_PASSWORD);
      expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
      expect(await bcrypt.compare(FIRST_PASSWORD, user.passwordHash)).toBe(
        true,
      );
      expect(user.branchId).toBe(chain.teacher.branchId);
    });

    it('the admin teacher routes never expose password material', async () => {
      for (const path of [
        '/teachers',
        `/teachers/${chain.teacher.id}`,
        `/teachers/${chain.teacher.id}/account`,
      ]) {
        const res = await request(server())
          .get(path)
          .set(...bearer(tokenSuperAdmin))
          .expect(200);
        expect(JSON.stringify(res.body)).not.toMatch(/password/i);
      }
    });

    it('another teacher cannot be given an email that is already taken', async () => {
      await patchAccount(
        { email: EMAIL, password: FIRST_PASSWORD },
        otherBranchChain.teacher.id,
      ).expect(409);
    });

    it('a rank still held by a teacher cannot be deleted', async () => {
      await request(server())
        .delete(`/teacher-ranks/${rankId}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(409);
    });

    it('the teacher signs in, sees the real role/rank/score, and changes their own password', async () => {
      const { accessToken } = await loginAs(testApp.app, EMAIL, FIRST_PASSWORD);

      const profile = await request(server())
        .get('/teachers/me')
        .set(...bearer(accessToken))
        .expect(200);
      expect(profile.body).toMatchObject({
        email: EMAIL,
        role: 'ROBOTICS_MANAGER',
        isManager: true,
        rank: { id: rankId, name: 'Renamed rank' },
        score: 92,
      });

      await request(server())
        .post('/users/me/change-password')
        .set(...bearer(accessToken))
        .send({
          currentPassword: 'WrongPass000!',
          newPassword: SECOND_PASSWORD,
        })
        .expect(401);

      const changed = await request(server())
        .post('/users/me/change-password')
        .set(...bearer(accessToken))
        .send({ currentPassword: FIRST_PASSWORD, newPassword: SECOND_PASSWORD })
        .expect(201);
      expect(JSON.stringify(changed.body)).not.toMatch(/password/i);

      // The change signs the account out everywhere, including this token.
      await request(server())
        .get('/teachers/me')
        .set(...bearer(accessToken))
        .expect(401);

      const user = await testApp.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      expect(await bcrypt.compare(SECOND_PASSWORD, user.passwordHash)).toBe(
        true,
      );
    });

    it('the score range follows TEACHER_SCORE_MIN / TEACHER_SCORE_MAX and is reported to the client', async () => {
      process.env.TEACHER_SCORE_MAX = '20';
      try {
        await patchAccount({ score: 92 }).expect(400);
        const res = await patchAccount({ score: 18 }).expect(200);
        expect(res.body.scoreRange).toEqual({ min: 0, max: 20 });
      } finally {
        delete process.env.TEACHER_SCORE_MAX;
      }

      const res = await patchAccount({ score: 92 }).expect(200);
      expect(res.body.scoreRange).toEqual({ min: 0, max: 100 });
    });

    it('SUPER_ADMIN updates role, score and rank in place, and a password reset revokes sessions', async () => {
      const { accessToken } = await loginAs(
        testApp.app,
        EMAIL,
        SECOND_PASSWORD,
      );

      const res = await patchAccount({
        role: 'TEACHER',
        score: null,
        rankId: null,
      }).expect(200);
      expect(res.body).toMatchObject({
        role: 'TEACHER',
        score: null,
        rank: null,
      });

      // A role change alone leaves the session alive, and applies immediately.
      await request(server())
        .get('/observations')
        .set(...bearer(accessToken))
        .expect(403);

      await patchAccount({ password: FIRST_PASSWORD }).expect(200);
      await request(server())
        .get('/teachers/me')
        .set(...bearer(accessToken))
        .expect(401);

      expect(await testApp.prisma.user.count({ where: { email: EMAIL } })).toBe(
        1,
      );
    });

    it('a deactivated teacher can no longer sign in', async () => {
      await testApp.prisma.teacher.update({
        where: { id: chain.teacher.id },
        data: { isActive: false },
      });

      await request(server())
        .post('/auth/login')
        .send({ email: EMAIL, password: FIRST_PASSWORD })
        .expect(403);
    });
  });

  describe('Group 3 — deleting a teacher who has an account (3 logins)', () => {
    let testApp: TestApp;
    let chain: Awaited<ReturnType<typeof createAcademicChain>>;
    let otherChain: Awaited<ReturnType<typeof createAcademicChain>>;
    let tokenSuperAdmin: string;
    let teacherSession: { accessToken: string; refreshCookie: string };
    let account: Awaited<ReturnType<typeof createTeacherAccount>>;

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma } = testApp;
      await resetDatabase(prisma);

      chain = await createAcademicChain(prisma);
      otherChain = await createAcademicChain(prisma, {
        branchId: chain.branch.id,
      });
      account = await createTeacherAccount(prisma, chain.teacher);
      const { user: superAdmin } = await createSuperAdmin(prisma);

      tokenSuperAdmin = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;
      teacherSession = await loginAs(
        testApp.app,
        account.user.email,
        account.password,
      );
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    it('the teacher is signed in and working before the deletion', async () => {
      await request(server())
        .get('/teachers/me')
        .set(...bearer(teacherSession.accessToken))
        .expect(200);
    });

    it('SUPER_ADMIN soft-deletes the teacher — nothing is physically removed', async () => {
      const res = await request(server())
        .delete(`/teachers/${chain.teacher.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(res.body.isDeleted).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);

      const user = await testApp.prisma.user.findUniqueOrThrow({
        where: { id: account.user.id },
      });
      expect(user).toMatchObject({ isDeleted: true, isActive: false });
      expect(user.tokenVersion).toBe(account.user.tokenVersion + 1);
      const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: chain.teacher.id },
      });
      expect(teacher.userId).toBe(account.user.id);
    });

    it('the access token issued before the deletion stops working immediately', async () => {
      for (const path of ['/teachers/me', '/auth/me', '/teachers/me/groups']) {
        await request(server())
          .get(path)
          .set(...bearer(teacherSession.accessToken))
          .expect(401);
      }
    });

    it('the refresh cookie issued before the deletion cannot mint a new session', async () => {
      const live = await testApp.prisma.refreshToken.count({
        where: { userId: account.user.id, revokedAt: null },
      });
      expect(live).toBe(0);

      await request(server())
        .post('/auth/refresh')
        .set('Cookie', teacherSession.refreshCookie)
        .expect(401);
    });

    it('the deleted teacher cannot sign in again with the correct password', async () => {
      await request(server())
        .post('/auth/login')
        .send({ email: account.user.email, password: account.password })
        .expect(401);
    });

    it('the email stays reserved: no other teacher can be given it', async () => {
      await request(server())
        .patch(`/teachers/${otherChain.teacher.id}/account`)
        .set(...bearer(tokenSuperAdmin))
        .send({ email: account.user.email, password: 'AnotherPass123!' })
        .expect(409);

      const other = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: otherChain.teacher.id },
      });
      expect(other.userId).toBeNull();
    });

    it('the deleted teacher no longer appears in the admin list', async () => {
      const res = await request(server())
        .get('/teachers')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(res.body.data.map((t: any) => t.id)).not.toContain(
        chain.teacher.id,
      );
    });
  });

  describe('Group 4 — Super Admin account creation, account editing and evaluation (4 logins)', () => {
    let testApp: TestApp;
    let chain: Awaited<ReturnType<typeof createAcademicChain>>;
    let otherChain: Awaited<ReturnType<typeof createAcademicChain>>;
    let tokenSuperAdmin: string;
    let tokenAdmin: string;
    let userId: string;

    const EMAIL = 'flow.teacher@daradjat.test';
    const NEW_EMAIL = 'flow.teacher.renamed@daradjat.test';
    const PASSWORD = 'FlowPass123!';

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma } = testApp;
      await resetDatabase(prisma);

      chain = await createAcademicChain(prisma);
      otherChain = await createAcademicChain(prisma, {
        branchId: chain.branch.id,
      });
      const { user: superAdmin } = await createSuperAdmin(prisma);
      const { user: admin } = await createAdmin(prisma, chain.branch.id);

      tokenSuperAdmin = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;
      tokenAdmin = (await loginAs(testApp.app, admin.email, DEFAULT_PASSWORD))
        .accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const patchAccount = (
      body: object,
      teacherId: string = chain.teacher.id,
      token: string = tokenSuperAdmin,
    ) =>
      request(server())
        .patch(`/teachers/${teacherId}/account`)
        .set(...bearer(token))
        .send(body);
    const teacherUserCount = () =>
      testApp.prisma.user.count({
        where: { role: { in: ['TEACHER', 'PEDAGOGIES'] } },
      });
    const hasAccountInList = async (teacherId: string) => {
      const res = await request(server())
        .get('/teachers')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      return res.body.data.find((t: any) => t.id === teacherId).hasAccount;
    };

    it('the teacher list says who has no account yet', async () => {
      expect(await hasAccountInList(chain.teacher.id)).toBe(false);

      const account = await request(server())
        .get(`/teachers/${chain.teacher.id}/account`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(account.body).toMatchObject({
        hasAccount: false,
        email: null,
        role: null,
        scoreRange: { min: 0, max: 100 },
      });
    });

    it('an ADMIN can neither read nor create a teacher account, even in their own branch', async () => {
      await request(server())
        .get(`/teachers/${chain.teacher.id}/account`)
        .set(...bearer(tokenAdmin))
        .expect(403);
      await patchAccount(
        { email: EMAIL, password: PASSWORD },
        chain.teacher.id,
        tokenAdmin,
      ).expect(403);
      await request(server())
        .patch(`/teachers/${chain.teacher.id}/account`)
        .send({ email: EMAIL, password: PASSWORD })
        .expect(401);

      expect(await teacherUserCount()).toBe(0);
    });

    it.each([
      ['a malformed email', { email: 'not-an-email', password: PASSWORD }],
      ['an email without a domain', { email: 'teacher@', password: PASSWORD }],
      ['a fractional score', { email: EMAIL, password: PASSWORD, score: 7.5 }],
      [
        'a malformed rank id',
        { email: EMAIL, password: PASSWORD, rankId: 'gold' },
      ],
      [
        'an unsupported role',
        { email: EMAIL, password: PASSWORD, role: 'ADMIN' },
      ],
      [
        'a field the endpoint does not own',
        { email: EMAIL, password: PASSWORD, userId: 'x' },
      ],
    ])(
      'creation with %s is rejected and creates nothing',
      async (_label, body) => {
        await patchAccount(body).expect(400);
        expect(await teacherUserCount()).toBe(0);
      },
    );

    it('the teacher id is validated', async () => {
      await patchAccount(
        { email: EMAIL, password: PASSWORD },
        'not-a-uuid',
      ).expect(400);
      await patchAccount(
        { email: EMAIL, password: PASSWORD },
        '3fa85f64-5717-4562-b3fc-2c963f66afa6',
      ).expect(404);
      expect(await teacherUserCount()).toBe(0);
    });

    it('SUPER_ADMIN creates the account; the password is stored hashed and never returned', async () => {
      const res = await patchAccount({
        email: EMAIL,
        password: PASSWORD,
        role: 'TEACHER',
        rankId: null,
        score: 40,
      }).expect(200);
      expect(res.body).toMatchObject({
        hasAccount: true,
        email: EMAIL,
        role: 'TEACHER',
        score: 40,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);

      const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: chain.teacher.id },
        include: { user: true },
      });
      userId = teacher.userId!;
      expect(teacher.user!.passwordHash).not.toContain(PASSWORD);
      expect(await bcrypt.compare(PASSWORD, teacher.user!.passwordHash)).toBe(
        true,
      );
      expect(await teacherUserCount()).toBe(1);
      expect(await hasAccountInList(chain.teacher.id)).toBe(true);
    });

    it('the teacher signs in through POST /auth/login with the new credentials', async () => {
      const login = await request(server())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD })
        .expect(201);
      expect(login.body.user).toMatchObject({ email: EMAIL, role: 'TEACHER' });
      expect(JSON.stringify(login.body)).not.toMatch(/passwordHash/i);

      const me = await request(server())
        .get('/teachers/me')
        .set(...bearer(login.body.accessToken))
        .expect(200);
      expect(me.body).toMatchObject({ id: chain.teacher.id, score: 40 });
    });

    it('editing — even with a full email+password body — updates the same User and never adds one', async () => {
      const before = await testApp.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });

      // No password sent: the stored hash must not move.
      await patchAccount({ role: 'PEDAGOGIES', score: 55 }).expect(200);
      const afterRole = await testApp.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(afterRole.role).toBe('PEDAGOGIES');
      expect(afterRole.passwordHash).toBe(before.passwordHash);

      // The same body shape the create form sends.
      const res = await patchAccount({
        email: NEW_EMAIL,
        password: 'ChangedPass456!',
        role: 'TEACHER',
      }).expect(200);
      expect(res.body).toMatchObject({
        hasAccount: true,
        email: NEW_EMAIL,
        role: 'TEACHER',
        score: 55,
      });

      const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: chain.teacher.id },
        include: { user: true },
      });
      expect(teacher.userId).toBe(userId);
      expect(teacher.user!.email).toBe(NEW_EMAIL);
      expect(
        await bcrypt.compare('ChangedPass456!', teacher.user!.passwordHash),
      ).toBe(true);
      expect(await teacherUserCount()).toBe(1);
      expect(
        await testApp.prisma.user.findUnique({ where: { email: EMAIL } }),
      ).toBeNull();
    });

    it('a duplicate email is a 409 with a message, and leaves the other teacher without an account', async () => {
      const res = await patchAccount(
        { email: NEW_EMAIL.toUpperCase(), password: PASSWORD },
        otherChain.teacher.id,
      ).expect(409);
      expect(res.body.message).toBe('A user with this email already exists');

      const other = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: otherChain.teacher.id },
      });
      expect(other.userId).toBeNull();
      expect(await teacherUserCount()).toBe(1);
    });

    // ---------------------------------------------- POST: the create-only endpoint

    describe('POST /teachers/:id/account — create only', () => {
      let third: Awaited<ReturnType<typeof createTeacher>>;
      const THIRD_EMAIL = 'third.teacher@daradjat.test';
      const postAccount = (body: object, token: string = tokenSuperAdmin) =>
        request(server())
          .post(`/teachers/${third.id}/account`)
          .set(...bearer(token))
          .send(body);

      beforeAll(async () => {
        third = await createTeacher(testApp.prisma, chain.branch.id, {
          firstName: 'Third',
          lastName: 'Teacher',
        });
      });

      it('is SUPER_ADMIN only and requires both email and password', async () => {
        await postAccount(
          { email: THIRD_EMAIL, password: PASSWORD },
          tokenAdmin,
        ).expect(403);
        await request(server())
          .post(`/teachers/${third.id}/account`)
          .send({ email: THIRD_EMAIL, password: PASSWORD })
          .expect(401);
        await postAccount({ email: THIRD_EMAIL }).expect(400);
        await postAccount({ password: PASSWORD }).expect(400);
        await postAccount({
          email: THIRD_EMAIL,
          password: PASSWORD,
          score: 101,
        }).expect(400);
        await postAccount({
          email: THIRD_EMAIL,
          password: PASSWORD,
          role: 'SUPER_ADMIN',
        }).expect(400);

        expect(await teacherUserCount()).toBe(1);
      });

      it('creates the account and links it to that teacher — no teacher record is added', async () => {
        const teachersBefore = await testApp.prisma.teacher.count();

        const res = await postAccount({
          email: THIRD_EMAIL,
          password: PASSWORD,
          role: 'TEACHER',
          score: 12,
        }).expect(201);
        expect(res.body).toMatchObject({
          teacherId: third.id,
          firstName: 'Third',
          hasAccount: true,
          email: THIRD_EMAIL,
          role: 'TEACHER',
          score: 12,
        });
        expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);

        const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
          where: { id: third.id },
          include: { user: true },
        });
        expect(teacher.user).toMatchObject({
          email: THIRD_EMAIL,
          firstName: 'Third',
          lastName: 'Teacher',
          branchId: chain.branch.id,
        });
        expect(await bcrypt.compare(PASSWORD, teacher.user!.passwordHash)).toBe(
          true,
        );
        expect(await testApp.prisma.teacher.count()).toBe(teachersBefore);
        expect(await teacherUserCount()).toBe(2);
      });

      it('a second POST for the same teacher is a 409 and leaves the account untouched', async () => {
        const before = await testApp.prisma.user.findUniqueOrThrow({
          where: { email: THIRD_EMAIL },
        });

        const res = await postAccount({
          email: 'third.again@daradjat.test',
          password: 'AnotherPass789!',
        }).expect(409);
        expect(res.body.message).toBe('This teacher already has an account');

        const after = await testApp.prisma.user.findUniqueOrThrow({
          where: { id: before.id },
        });
        expect(after.email).toBe(THIRD_EMAIL);
        expect(after.passwordHash).toBe(before.passwordHash);
        expect(await teacherUserCount()).toBe(2);
      });

      it('the teacher created through POST signs in', async () => {
        const login = await request(server())
          .post('/auth/login')
          .send({ email: THIRD_EMAIL, password: PASSWORD })
          .expect(201);
        const me = await request(server())
          .get('/teachers/me')
          .set(...bearer(login.body.accessToken))
          .expect(200);
        expect(me.body).toMatchObject({ id: third.id, score: 12 });
      });
    });

    // ---------------------------------------------- evaluation: the score, with or without an account

    describe('evaluation — PATCH /teachers/:id/account with the score alone', () => {
      // otherChain.teacher still has no account (its creation above was a 409).
      const evaluate = (score: unknown, token: string = tokenSuperAdmin) =>
        patchAccount({ score }, otherChain.teacher.id, token);
      const storedScore = async () =>
        (
          await testApp.prisma.teacher.findUniqueOrThrow({
            where: { id: otherChain.teacher.id },
          })
        ).score;

      it('SUPER_ADMIN evaluates a teacher who has no login account, and the updated teacher comes back', async () => {
        const res = await evaluate(73).expect(200);
        expect(res.body).toMatchObject({
          teacherId: otherChain.teacher.id,
          hasAccount: false,
          email: null,
          score: 73,
          scoreRange: { min: 0, max: 100 },
        });
        expect(await storedScore()).toBe(73);

        const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
          where: { id: otherChain.teacher.id },
        });
        expect(teacher.userId).toBeNull(); // evaluating never creates an account
        expect(await teacherUserCount()).toBe(2);
      });

      it('a later evaluation replaces the score, and the teacher list shows it', async () => {
        await evaluate(81).expect(200);
        expect(await storedScore()).toBe(81);

        const list = await request(server())
          .get('/teachers')
          .set(...bearer(tokenSuperAdmin))
          .expect(200);
        expect(
          list.body.data.find((t: any) => t.id === otherChain.teacher.id).score,
        ).toBe(81);
      });

      it('both ends of the configured range are accepted', async () => {
        await evaluate(0).expect(200);
        await evaluate(100).expect(200);
        await evaluate(81).expect(200);
      });

      it.each([
        ['above the maximum', 101],
        ['below the minimum', -1],
        ['fractional', 80.5],
        ['a numeric string', '80'],
        ['not a number', 'excellent'],
      ])(
        'a score that is %s is rejected and the stored score does not move',
        async (_label, score) => {
          await evaluate(score).expect(400);
          expect(await storedScore()).toBe(81);
        },
      );

      it('an unknown teacher cannot be evaluated', async () => {
        await patchAccount(
          { score: 50 },
          '3fa85f64-5717-4562-b3fc-2c963f66afa6',
        ).expect(404);
        await patchAccount({ score: 50 }, 'not-a-uuid').expect(400);
      });

      it('an ADMIN, and an anonymous caller, cannot change a score', async () => {
        await evaluate(5, tokenAdmin).expect(403);
        await request(server())
          .patch(`/teachers/${otherChain.teacher.id}/account`)
          .send({ score: 5 })
          .expect(401);
        // Nor through the ordinary teacher update, whose DTO does not carry a score.
        await request(server())
          .patch(`/teachers/${otherChain.teacher.id}`)
          .set(...bearer(tokenAdmin))
          .send({ score: 5 })
          .expect(400);
        expect(await storedScore()).toBe(81);
      });
    });
  });
});
