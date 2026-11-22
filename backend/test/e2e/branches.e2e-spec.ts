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

describe('Branches (e2e)', () => {
  let testApp: TestApp;

  let tokenSuperAdmin: string;
  let tokenAdmin: string;
  let branch: any;

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    // `branch` and both tokens are created ONCE and reused across the whole file (POST /auth/login is
    // throttled to 5 req/60s in production; re-logging-in per test would exhaust that immediately).
    // Branch itself is excluded from resetDomainData, so tests are free to update/query it — the only
    // thing that must never happen to it is a successful delete, and the one test that attempts that
    // is expected to fail (still has an active student), so `branch` survives for the whole file.
    branch = await createBranch(testApp.prisma);
    const { user: superAdmin } = await createSuperAdmin(testApp.prisma);
    const { user: admin } = await createAdmin(testApp.prisma, branch.id);

    tokenSuperAdmin = (
      await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
    ).accessToken;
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

  describe('SUPER_ADMIN', () => {
    it('can create a branch', async () => {
      const res = await request(server())
        .post('/branches')
        .set(...bearer(tokenSuperAdmin))
        .send({ name: 'New Branch', address: 'Somewhere', code: 'NEW' })
        .expect(201);

      expect(res.body.id).toEqual(expect.any(String));
      expect(res.body.code).toBe('NEW');
    });

    it('rejects a duplicate branch code with 409', async () => {
      await request(server())
        .post('/branches')
        .set(...bearer(tokenSuperAdmin))
        .send({ name: 'Dup Branch', address: 'X', code: branch.code })
        .expect(409);
    });

    it('can update a branch', async () => {
      const res = await request(server())
        .patch(`/branches/${branch.id}`)
        .set(...bearer(tokenSuperAdmin))
        .send({ address: 'Updated Address' })
        .expect(200);

      expect(res.body.address).toBe('Updated Address');
    });

    it('can soft-delete an empty branch', async () => {
      const empty = await createBranch(testApp.prisma);

      await request(server())
        .delete(`/branches/${empty.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);

      const listed = await request(server())
        .get('/branches')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(listed.body.find((b: any) => b.id === empty.id)).toBeUndefined();
    });

    it('rejects soft-deleting a branch that still has active resources (409)', async () => {
      await createStudent(testApp.prisma, branch.id);

      await request(server())
        .delete(`/branches/${branch.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(409);
    });
  });

  describe('ADMIN restrictions', () => {
    it('cannot create a branch (403)', async () => {
      await request(server())
        .post('/branches')
        .set(...bearer(tokenAdmin))
        .send({ name: 'Nope', address: 'X', code: 'NOP' })
        .expect(403);
    });

    it('cannot update an arbitrary branch (403)', async () => {
      await request(server())
        .patch(`/branches/${branch.id}`)
        .set(...bearer(tokenAdmin))
        .send({ address: 'Hacked' })
        .expect(403);
    });

    it('cannot delete a branch (403)', async () => {
      await request(server())
        .delete(`/branches/${branch.id}`)
        .set(...bearer(tokenAdmin))
        .expect(403);
    });

    it('sees only their own branch via GET /branches (single object, not a list)', async () => {
      const res = await request(server())
        .get('/branches')
        .set(...bearer(tokenAdmin))
        .expect(200);
      expect(Array.isArray(res.body)).toBe(false);
      expect(res.body.id).toBe(branch.id);
    });
  });

  describe('soft-delete exclusion', () => {
    it('a soft-deleted branch is excluded from GET /branches and GET /branches/:id', async () => {
      const toDelete = await createBranch(testApp.prisma);
      await request(server())
        .delete(`/branches/${toDelete.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);

      const list = await request(server())
        .get('/branches')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);
      expect(list.body.find((b: any) => b.id === toDelete.id)).toBeUndefined();

      // regression test: this used to incorrectly return 403 instead of 404 for SUPER_ADMIN
      await request(server())
        .get(`/branches/${toDelete.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(404);
    });
  });
});
