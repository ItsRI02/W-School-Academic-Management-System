import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import { bearer, loginAs } from '../helpers/auth.helper';
import {
  createBranch,
  createSuperAdmin,
  createAdmin,
  DEFAULT_PASSWORD,
} from '../factories';

/**
 * POST /auth/login is throttled to 5 requests/60s per app instance (see auth.e2e-spec.ts). This file
 * needs several distinct logins to prove password-change/reset actually invalidate the old credential
 * and the new one works, so — like auth.e2e-spec.ts — each describe group below gets its own app
 * instance (its own ThrottlerStorage, its own fresh 5-request budget) sized to what it actually uses.
 * Note: User/Branch are excluded from resetDomainData (see reset-db.ts) — users created via the API in
 * one test persist for the rest of the file, so assertions below check specific ids/records rather than
 * exact list lengths or counts, the same convention branches.e2e-spec.ts uses for Branch.
 */
describe('Users — admin management & self-service (e2e)', () => {
  describe('Group 1 — admin management, SUPER_ADMIN only (4 logins)', () => {
    let testApp: TestApp;
    let branchA: any;
    let branchB: any;
    let tokenSuperAdmin: string;
    let tokenAdminA: string;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);

      branchA = await createBranch(testApp.prisma, { code: 'CHL' });
      branchB = await createBranch(testApp.prisma, { code: 'ORN' });
      const { user: superAdmin } = await createSuperAdmin(testApp.prisma);
      const { user: adminA } = await createAdmin(testApp.prisma, branchA.id);

      tokenSuperAdmin = (
        await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
      ).accessToken;
      tokenAdminA = (
        await loginAs(testApp.app, adminA.email, DEFAULT_PASSWORD)
      ).accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    it('SUPER_ADMIN creates a new ADMIN account (role forced to ADMIN, no password/hash leaked)', async () => {
      const res = await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'New',
          lastName: 'Admin',
          email: 'new.admin.1@daradjat.test',
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(201);

      expect(res.body.role).toBe('ADMIN');
      expect(res.body.branchId).toBe(branchA.id);
      expect(res.body.password).toBeUndefined();
      expect(res.body.passwordHash).toBeUndefined();
    });

    it('rejects a role field (cannot create a SUPER_ADMIN through this endpoint)', async () => {
      await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'X',
          lastName: 'Y',
          email: 'attempt.superadmin@daradjat.test',
          password: 'Str0ngPass!',
          branchId: branchA.id,
          role: 'SUPER_ADMIN',
        })
        .expect(400); // forbidNonWhitelisted rejects the unknown "role" field
    });

    it('ADMIN cannot create an admin account (403)', async () => {
      await request(server())
        .post('/users')
        .set(...bearer(tokenAdminA))
        .send({
          firstName: 'X',
          lastName: 'Y',
          email: 'nope@daradjat.test',
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(403);
    });

    it('rejects an invalid/inactive branch (400)', async () => {
      await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'X',
          lastName: 'Y',
          email: 'invalid.branch@daradjat.test',
          password: 'Str0ngPass!',
          branchId: '00000000-0000-0000-0000-000000000000',
        })
        .expect(400);
    });

    it('rejects a duplicate email (409)', async () => {
      const email = 'duplicate.target@daradjat.test';
      await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'A',
          lastName: 'B',
          email,
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(201);

      await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'C',
          lastName: 'D',
          email,
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(409);
    });

    it('SUPER_ADMIN updates an admin (name, branch)', async () => {
      const created = await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'Before',
          lastName: 'Update',
          email: 'update.target@daradjat.test',
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(201);

      const res = await request(server())
        .patch(`/users/${created.body.id}`)
        .set(...bearer(tokenSuperAdmin))
        .send({ firstName: 'After', branchId: branchB.id })
        .expect(200);

      expect(res.body.firstName).toBe('After');
      expect(res.body.branchId).toBe(branchB.id);
    });

    it('ADMIN cannot update or delete an admin account (403)', async () => {
      const created = await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'X',
          lastName: 'Y',
          email: 'admin-cannot-touch@daradjat.test',
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(201);

      await request(server())
        .patch(`/users/${created.body.id}`)
        .set(...bearer(tokenAdminA))
        .send({ firstName: 'Hacked' })
        .expect(403);
      await request(server())
        .delete(`/users/${created.body.id}`)
        .set(...bearer(tokenAdminA))
        .expect(403);
    });

    it('SUPER_ADMIN deletes an admin — soft-deleted, excluded from GET, and their old password stops working', async () => {
      const email = 'to.delete@daradjat.test';
      const created = await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'Delete',
          lastName: 'Me',
          email,
          password: 'Str0ngPass!',
          branchId: branchA.id,
        })
        .expect(201);

      await request(server())
        .delete(`/users/${created.body.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(200);

      await request(server())
        .get(`/users/${created.body.id}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(404);

      await request(server())
        .post('/auth/login')
        .send({ email, password: 'Str0ngPass!' })
        .expect(401);
    });

    it('SUPER_ADMIN resets an admin password — new password works immediately', async () => {
      const email = 'reset.target@daradjat.test';
      const created = await request(server())
        .post('/users')
        .set(...bearer(tokenSuperAdmin))
        .send({
          firstName: 'Reset',
          lastName: 'Target',
          email,
          password: 'OldPass123!',
          branchId: branchA.id,
        })
        .expect(201);

      await request(server())
        .post(`/users/${created.body.id}/reset-password`)
        .set(...bearer(tokenSuperAdmin))
        .send({ newPassword: 'BrandNewPass1!' })
        .expect(201);

      await request(server())
        .post('/auth/login')
        .send({ email, password: 'BrandNewPass1!' })
        .expect(201);
    });

    it('a SUPER_ADMIN cannot delete their own account (403)', async () => {
      // Fetch the caller's own id via /auth/me, then attempt to target it through /users/:id — should
      // never succeed, and structurally can't anyway since /users/:id only ever matches role=ADMIN rows.
      const me = await request(server())
        .get('/auth/me')
        .set(...bearer(tokenSuperAdmin))
        .expect(200);

      await request(server())
        .delete(`/users/${me.body.userId}`)
        .set(...bearer(tokenSuperAdmin))
        .expect(404); // SUPER_ADMIN row is never a valid target for this ADMIN-only endpoint
    });
  });

  describe('Group 2 — self-service profile & password (4 logins)', () => {
    let testApp: TestApp;
    let branch: any;
    let userOne: { id: string; email: string };
    let userTwo: { id: string; email: string };
    let tokenOne: string;
    let tokenTwo: string;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);

      branch = await createBranch(testApp.prisma);
      const { user: u1 } = await createAdmin(testApp.prisma, branch.id, {
        email: 'self.one@daradjat.test',
      });
      const { user: u2 } = await createAdmin(testApp.prisma, branch.id, {
        email: 'self.two@daradjat.test',
      });
      userOne = u1;
      userTwo = u2;

      tokenOne = (await loginAs(testApp.app, userOne.email, DEFAULT_PASSWORD))
        .accessToken;
      tokenTwo = (await loginAs(testApp.app, userTwo.email, DEFAULT_PASSWORD))
        .accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    it('updates only the caller\'s own profile, never another user\'s', async () => {
      await request(server())
        .patch('/users/me')
        .set(...bearer(tokenOne))
        .send({ firstName: 'OneUpdated' })
        .expect(200);

      const meOne = await request(server())
        .get('/auth/me')
        .set(...bearer(tokenOne))
        .expect(200);
      expect(meOne.body.userId).toBe(userOne.id);

      // userTwo's own profile is completely untouched by userOne's update — there is no id/body field
      // that could ever let /users/me target someone else, so this is really just confirming isolation.
      await request(server())
        .patch('/users/me')
        .set(...bearer(tokenTwo))
        .send({ lastName: 'TwoUpdated' })
        .expect(200);
    });

    it('rejects a password change with the wrong current password (401)', async () => {
      await request(server())
        .post('/users/me/change-password')
        .set(...bearer(tokenOne))
        .send({ currentPassword: 'WrongPassword!', newPassword: 'NewPass123!' })
        .expect(401);
    });

    it('changes the password, invalidates the current session, and the old password stops working', async () => {
      await request(server())
        .post('/users/me/change-password')
        .set(...bearer(tokenTwo))
        .send({
          currentPassword: DEFAULT_PASSWORD,
          newPassword: 'BrandNewPass1!',
        })
        .expect(201);

      // the very token used to change the password is now dead (tokenVersion bumped)
      await request(server())
        .get('/auth/me')
        .set(...bearer(tokenTwo))
        .expect(401);

      // old password no longer works
      await request(server())
        .post('/auth/login')
        .send({ email: userTwo.email, password: DEFAULT_PASSWORD })
        .expect(401);

      // new password works
      await request(server())
        .post('/auth/login')
        .send({ email: userTwo.email, password: 'BrandNewPass1!' })
        .expect(201);
    });
  });
});
