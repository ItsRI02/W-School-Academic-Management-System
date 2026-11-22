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
  createSuperAdmin,
  createAdmin,
  createTeacher,
  createRoom,
  createStudent,
  createGuardian,
  linkGuardian,
  DEFAULT_PASSWORD,
} from '../factories';

/**
 * "Admin A -> Branch A: ALLOWED, Admin A -> Branch B: DENIED, Admin B -> Branch A: DENIED,
 *  SUPER_ADMIN -> either: ALLOWED" repeated across every branch-scoped resource, plus the malicious
 * branchId-override case. Enrollment/Attendance/Sessions get their own dedicated, deeper suites —
 * this file covers the matrix generically via Students, Teachers, and Rooms.
 */
describe('Branch isolation matrix (e2e)', () => {
  let testApp: TestApp;

  let branchA: any;
  let branchB: any;
  let tokenAdminA: string;
  let tokenAdminB: string;
  let tokenSuperAdmin: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    // Identity fixtures + logins happen ONCE for the whole file and are reused by every test below —
    // POST /auth/login is throttled to 5 req/60s in production, and no test here mutates these users'
    // branch or tokenVersion, so re-logging-in per test would only blow that budget for no benefit.
    branchA = await createBranch(testApp.prisma);
    branchB = await createBranch(testApp.prisma);

    const { user: adminA } = await createAdmin(testApp.prisma, branchA.id);
    const { user: adminB } = await createAdmin(testApp.prisma, branchB.id);
    const { user: superAdmin } = await createSuperAdmin(testApp.prisma);

    tokenAdminA = (await loginAs(testApp.app, adminA.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenAdminB = (await loginAs(testApp.app, adminB.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenSuperAdmin = (
      await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
    ).accessToken;
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  beforeEach(async () => {
    // Wipes only domain data (Students, Teachers, Rooms, ...) — never User/Branch/RefreshToken, so
    // the tokens obtained above keep resolving via JwtStrategy's DB lookup for the whole file.
    await resetDomainData(testApp.prisma);
  });

  const server = () => testApp.app.getHttpServer();

  describe('Students', () => {
    it('Admin A -> own student: ALLOWED', async () => {
      const student = await createStudent(testApp.prisma, branchA.id);
      await request(server())
        .get(`/students/${student.id}`)
        .set(...bearer(tokenAdminA))
        .expect(200);
    });

    it('Admin A -> Branch B student: DENIED (403)', async () => {
      const student = await createStudent(testApp.prisma, branchB.id);
      await request(server())
        .get(`/students/${student.id}`)
        .set(...bearer(tokenAdminA))
        .expect(403);
    });

    it('Admin B -> Branch A student: DENIED (403)', async () => {
      const student = await createStudent(testApp.prisma, branchA.id);
      await request(server())
        .get(`/students/${student.id}`)
        .set(...bearer(tokenAdminB))
        .expect(403);
    });

    it('SUPER_ADMIN -> any branch student: ALLOWED', async () => {
      const studentA = await createStudent(testApp.prisma, branchA.id);
      const studentB = await createStudent(testApp.prisma, branchB.id);
      await request(server())
        .get(`/students/${studentA.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      await request(server())
        .get(`/students/${studentB.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
    });

    it('Admin A listing students never returns Branch B rows', async () => {
      await createStudent(testApp.prisma, branchA.id, { firstName: 'InA' });
      await createStudent(testApp.prisma, branchB.id, { firstName: 'InB' });

      const res = await request(server())
        .get('/students')
        .set(...bearer(tokenAdminA))
        .expect(200);
      expect(res.body.every((s: any) => s.branchId === branchA.id)).toBe(true);
    });

    it('malicious request: Admin A cannot escape Branch A by supplying Branch B as branchId', async () => {
      const res = await request(server())
        .post('/students')
        .set(...bearer(tokenAdminA))
        .send({
          firstName: 'Sneaky',
          lastName: 'Student',
          dateOfBirth: '2012-01-01',
          address: 'x',
          educationLevel: 'MIDDLE_1',
          branchId: branchB.id,
        })
        .expect(201);

      expect(res.body.branchId).toBe(branchA.id);
      expect(res.body.branchId).not.toBe(branchB.id);
    });
  });

  describe('Teachers', () => {
    it('Admin A -> own teacher: ALLOWED, Branch B teacher: DENIED', async () => {
      const teacherA = await createTeacher(testApp.prisma, branchA.id);
      const teacherB = await createTeacher(testApp.prisma, branchB.id);

      await request(server())
        .get(`/teachers/${teacherA.id}`)
        .set(...bearer(tokenAdminA))
        .expect(200);
      await request(server())
        .get(`/teachers/${teacherB.id}`)
        .set(...bearer(tokenAdminA))
        .expect(403);
    });

    it('Admin B -> Branch A teacher: DENIED', async () => {
      const teacherA = await createTeacher(testApp.prisma, branchA.id);
      await request(server())
        .get(`/teachers/${teacherA.id}`)
        .set(...bearer(tokenAdminB))
        .expect(403);
    });

    it('SUPER_ADMIN -> any branch teacher: ALLOWED', async () => {
      const teacherA = await createTeacher(testApp.prisma, branchA.id);
      await request(server())
        .get(`/teachers/${teacherA.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
    });

    it('malicious request: Admin A cannot create a teacher in Branch B via branchId override', async () => {
      const res = await request(server())
        .post('/teachers')
        .set(...bearer(tokenAdminA))
        .send({
          firstName: 'Sneaky',
          lastName: 'Teacher',
          branchId: branchB.id,
        })
        .expect(201);

      expect(res.body.branchId).toBe(branchA.id);
    });
  });

  describe('Rooms', () => {
    it('Admin A -> own room: ALLOWED, Branch B room: DENIED', async () => {
      const roomA = await createRoom(testApp.prisma, branchA.id);
      const roomB = await createRoom(testApp.prisma, branchB.id);

      await request(server())
        .get(`/rooms/${roomA.id}`)
        .set(...bearer(tokenAdminA))
        .expect(200);
      await request(server())
        .get(`/rooms/${roomB.id}`)
        .set(...bearer(tokenAdminA))
        .expect(403);
    });

    it('SUPER_ADMIN -> any branch room: ALLOWED', async () => {
      const roomB = await createRoom(testApp.prisma, branchB.id);
      await request(server())
        .get(`/rooms/${roomB.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
    });

    it('malicious request: Admin A cannot create a room in Branch B via branchId override', async () => {
      const res = await request(server())
        .post('/rooms')
        .set(...bearer(tokenAdminA))
        .send({ name: 'Sneaky Room', branchId: branchB.id })
        .expect(201);

      expect(res.body.branchId).toBe(branchA.id);
    });
  });

  describe('Guardians (branch derived through the linked student)', () => {
    it("Admin A can view guardians of their own branch student but not Branch B's", async () => {
      const studentA = await createStudent(testApp.prisma, branchA.id);
      const studentB = await createStudent(testApp.prisma, branchB.id);
      const guardian = await createGuardian(testApp.prisma);
      await linkGuardian(testApp.prisma, studentA.id, guardian.id);
      await linkGuardian(testApp.prisma, studentB.id, guardian.id);

      await request(server())
        .get(`/guardians/students/${studentA.id}`)
        .set(...bearer(tokenAdminA))
        .expect(200);
      await request(server())
        .get(`/guardians/students/${studentB.id}`)
        .set(...bearer(tokenAdminA))
        .expect(403);
    });
  });

  describe('Unauthenticated', () => {
    it('cannot access any protected branch-scoped resource', async () => {
      const student = await createStudent(testApp.prisma, branchA.id);
      await request(server()).get(`/students/${student.id}`).expect(401);
      await request(server()).get('/teachers').expect(401);
      await request(server()).get('/rooms').expect(401);
    });
  });
});
