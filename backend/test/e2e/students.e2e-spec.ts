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
  createStudent,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Students (e2e)', () => {
  let testApp: TestApp;

  let branch: any;
  let tokenAdmin: string;
  let tokenSuperAdmin: string;

  const validPayload = (overrides: Record<string, any> = {}) => ({
    firstName: 'Sara',
    lastName: 'Ben',
    dateOfBirth: '2012-05-01',
    address: 'Chlef, Algeria',
    educationLevel: 'MIDDLE_2',
    ...overrides,
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    // Shared identity fixtures, created once (see reset-db.ts — Branch/User survive resetDomainData,
    // so re-logging-in per test isn't needed and won't blow the 5-req/60s login throttle).
    branch = await createBranch(testApp.prisma, { code: 'CHL' });
    const { user: admin } = await createAdmin(testApp.prisma, branch.id);
    const { user: superAdmin } = await createSuperAdmin(testApp.prisma);

    tokenAdmin = (await loginAs(testApp.app, admin.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenSuperAdmin = (
      await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
    ).accessToken;
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  beforeEach(async () => {
    await resetDomainData(testApp.prisma);
  });

  const server = () => testApp.app.getHttpServer();

  describe('generated student code', () => {
    // Branch survives resetDomainData, so its studentSequence accumulates across this file's tests —
    // these three assertions care about the ABSOLUTE sequence value, so each gets its own fresh branch
    // (via SUPER_ADMIN + explicit branchId, no extra login needed) instead of sharing the counter.
    it('is correctly formatted as STU_<branchCode>_<4-digit sequence>', async () => {
      const freshBranch = await createBranch(testApp.prisma, { code: 'SEQ1' });

      const res = await request(server())
        .post('/students')
        .set(...bearer(tokenSuperAdmin))
        .send(validPayload({ branchId: freshBranch.id }))
        .expect(201);

      expect(res.body.studentCode).toBe('STU_SEQ1_0001');
      expect(res.body.branchId).toBe(freshBranch.id);
    });

    it('increments the sequence for each subsequent student in the same branch', async () => {
      const freshBranch = await createBranch(testApp.prisma, { code: 'SEQ2' });

      const r1 = await request(server())
        .post('/students')
        .set(...bearer(tokenSuperAdmin))
        .send(validPayload({ branchId: freshBranch.id }))
        .expect(201);
      const r2 = await request(server())
        .post('/students')
        .set(...bearer(tokenSuperAdmin))
        .send(validPayload({ branchId: freshBranch.id }))
        .expect(201);

      expect(r1.body.studentCode).toBe('STU_SEQ2_0001');
      expect(r2.body.studentCode).toBe('STU_SEQ2_0002');
    });

    it('never generates duplicate codes under concurrent creation', async () => {
      const freshBranch = await createBranch(testApp.prisma, { code: 'SEQ3' });

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          request(server())
            .post('/students')
            .set(...bearer(tokenSuperAdmin))
            .send(validPayload({ branchId: freshBranch.id })),
        ),
      );

      expect(results.every((r) => r.status === 201)).toBe(true);
      const codes = results.map((r) => r.body.studentCode);
      expect(new Set(codes).size).toBe(codes.length); // all unique — no duplicates under concurrency
    });
  });

  it("lists students for the admin's own branch only", async () => {
    await createStudent(testApp.prisma, branch.id);
    const otherBranch = await createBranch(testApp.prisma);
    await createStudent(testApp.prisma, otherBranch.id);

    const res = await request(server())
      .get('/students')
      .set(...bearer(tokenAdmin))
      .expect(200);
    expect(res.body).toHaveLength(1);
  });

  it('gets a single student', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const res = await request(server())
      .get(`/students/${student.id}`)
      .set(...bearer(tokenAdmin))
      .expect(200);
    expect(res.body.id).toBe(student.id);
  });

  it('updates a student', async () => {
    const student = await createStudent(testApp.prisma, branch.id);
    const res = await request(server())
      .patch(`/students/${student.id}`)
      .set(...bearer(tokenAdmin))
      .send({ address: 'New Address' })
      .expect(200);
    expect(res.body.address).toBe('New Address');
  });

  it('soft-deletes a student — excluded from list/get afterwards', async () => {
    const student = await createStudent(testApp.prisma, branch.id);

    await request(server())
      .delete(`/students/${student.id}`)
      .set(...bearer(tokenAdmin))
      .expect(200);

    await request(server())
      .get(`/students/${student.id}`)
      .set(...bearer(tokenAdmin))
      .expect(404);
    const list = await request(server())
      .get('/students')
      .set(...bearer(tokenAdmin))
      .expect(200);
    expect(list.body.find((s: any) => s.id === student.id)).toBeUndefined();
  });

  describe('validation', () => {
    it('rejects a missing required field', async () => {
      const { firstName, ...rest } = validPayload();
      await request(server())
        .post('/students')
        .set(...bearer(tokenAdmin))
        .send(rest)
        .expect(400);
    });

    it('rejects an invalid enum value for educationLevel', async () => {
      await request(server())
        .post('/students')
        .set(...bearer(tokenAdmin))
        .send(validPayload({ educationLevel: 'NOT_A_LEVEL' }))
        .expect(400);
    });

    it('rejects an invalid date for dateOfBirth', async () => {
      await request(server())
        .post('/students')
        .set(...bearer(tokenAdmin))
        .send(validPayload({ dateOfBirth: 'not-a-date' }))
        .expect(400);
    });

    it('rejects unknown fields (whitelist validation)', async () => {
      await request(server())
        .post('/students')
        .set(...bearer(tokenAdmin))
        .send(validPayload({ hackerField: 'nope' }))
        .expect(400);
    });
  });

  describe('SUPER_ADMIN branch selection', () => {
    it('requires branchId when SUPER_ADMIN creates a student', async () => {
      await request(server())
        .post('/students')
        .set(...bearer(tokenSuperAdmin))
        .send(validPayload())
        .expect(403);
    });

    it('creates the student in the specified branch', async () => {
      const res = await request(server())
        .post('/students')
        .set(...bearer(tokenSuperAdmin))
        .send(validPayload({ branchId: branch.id }))
        .expect(201);
      expect(res.body.branchId).toBe(branch.id);
    });
  });
});
