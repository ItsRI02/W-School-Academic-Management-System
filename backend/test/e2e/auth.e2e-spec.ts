import * as request from 'supertest';
import * as jwt from 'jsonwebtoken';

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
 * POST /auth/login is throttled to 5 requests/60s in production (by design — this file has a
 * dedicated test for exactly that). This file genuinely needs more than 5 real login calls across its
 * scenarios, and unlike the other e2e suites it can't just log in once and reuse the token (many of
 * these tests are specifically about what happens TO that login/session). Since ThrottlerStorage is
 * in-memory per Nest application instance, each group below gets its OWN app (and therefore its own
 * fresh 5-request budget) sized so it never exceeds that real limit — no production code is touched
 * and no request is skipped or faked.
 */
describe('Auth (e2e)', () => {
  describe('Group 1 — login outcomes, guard rejections, tokenVersion, rotation start (5 logins)', () => {
    let testApp: TestApp;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    describe('1. login with valid credentials', () => {
      it('returns an access token and sets the refresh cookie', async () => {
        const { user, password } = await createSuperAdmin(testApp.prisma);

        const res = await request(server())
          .post('/auth/login')
          .send({ email: user.email, password })
          .expect(201);

        expect(res.body.accessToken).toEqual(expect.any(String));
        expect(res.body.refreshToken).toBeUndefined(); // never in the body
        expect(res.body.user.email).toBe(user.email);

        const setCookie = res.headers['set-cookie'];
        const cookieStr = Array.isArray(setCookie)
          ? setCookie.join(';')
          : String(setCookie);
        expect(cookieStr).toMatch(/rt=/);
        expect(cookieStr).toMatch(/HttpOnly/i);
        expect(cookieStr).toMatch(/Path=\/auth/i);
      });
    });

    describe('2. login with invalid password', () => {
      it('returns 401', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);

        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password: 'WrongPassword1!' })
          .expect(401);
      });
    });

    describe('3. login with nonexistent user', () => {
      it('returns 401 (same generic error as wrong password — no user enumeration)', async () => {
        const res = await request(server())
          .post('/auth/login')
          .send({ email: 'nobody@daradjat.test', password: 'WhateverPass1!' })
          .expect(401);

        expect(res.body.message).toBe('Invalid credentials');
      });
    });

    describe('4. protected endpoint without access token', () => {
      it('returns 401', async () => {
        await request(server()).get('/auth/me').expect(401);
      });
    });

    describe('5. protected endpoint with invalid JWT', () => {
      it('returns 401', async () => {
        await request(server())
          .get('/auth/me')
          .set(...bearer('not-a-real-jwt'))
          .expect(401);
      });
    });

    describe('6. protected endpoint with expired JWT', () => {
      it('returns 401', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const expired = jwt.sign(
          { sub: user.id, role: user.role, tv: 0 },
          process.env.JWT_SECRET!,
          {
            algorithm: 'HS256',
            issuer: 'academy-api',
            audience: 'academy-admin',
            expiresIn: -10,
          },
        );

        await request(server())
          .get('/auth/me')
          .set(...bearer(expired))
          .expect(401);
      });
    });

    describe('7. JWT issuer/audience validation', () => {
      it('rejects a token with the wrong issuer', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const badIssuer = jwt.sign(
          { sub: user.id, role: user.role, tv: 0 },
          process.env.JWT_SECRET!,
          {
            algorithm: 'HS256',
            issuer: 'someone-else',
            audience: 'academy-admin',
            expiresIn: '15m',
          },
        );

        await request(server())
          .get('/auth/me')
          .set(...bearer(badIssuer))
          .expect(401);
      });

      it('rejects a token with the wrong audience', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const badAudience = jwt.sign(
          { sub: user.id, role: user.role, tv: 0 },
          process.env.JWT_SECRET!,
          {
            algorithm: 'HS256',
            issuer: 'academy-api',
            audience: 'someone-else',
            expiresIn: '15m',
          },
        );

        await request(server())
          .get('/auth/me')
          .set(...bearer(badAudience))
          .expect(401);
      });

      it('rejects a token signed with the wrong secret', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const wrongSecret = jwt.sign(
          { sub: user.id, role: user.role, tv: 0 },
          'not-the-real-secret',
          {
            algorithm: 'HS256',
            issuer: 'academy-api',
            audience: 'academy-admin',
            expiresIn: '15m',
          },
        );

        await request(server())
          .get('/auth/me')
          .set(...bearer(wrongSecret))
          .expect(401);
      });
    });

    describe('8. tokenVersion invalidation via logout-all', () => {
      it('an access token issued before logout-all is rejected afterwards', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const { accessToken } = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );

        await request(server())
          .get('/auth/me')
          .set(...bearer(accessToken))
          .expect(200);
        await request(server())
          .post('/auth/logout-all')
          .set(...bearer(accessToken))
          .expect(201);
        await request(server())
          .get('/auth/me')
          .set(...bearer(accessToken))
          .expect(401);
      });
    });

    describe('9. refresh token rotation', () => {
      it('the old refresh token becomes invalid immediately after a successful rotation', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const { refreshCookie } = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );

        const rotated = await request(server())
          .post('/auth/refresh')
          .set('Cookie', refreshCookie)
          .expect(201);
        expect(rotated.body.accessToken).toEqual(expect.any(String));

        // replaying the ORIGINAL (now-rotated) cookie must fail
        await request(server())
          .post('/auth/refresh')
          .set('Cookie', refreshCookie)
          .expect(401);
      });
    });
  });

  describe('Group 2 — replay detection, logout, logout-all (4 logins)', () => {
    let testApp: TestApp;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    describe('10. refresh token replay/theft detection', () => {
      it('replaying an already-rotated token revokes the whole family — the newly-rotated token also stops working', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const { refreshCookie: original } = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );

        const rotatedRes = await request(server())
          .post('/auth/refresh')
          .set('Cookie', original)
          .expect(201);
        const newCookie = (
          rotatedRes.headers['set-cookie'] as unknown as string[]
        )[0].split(';')[0];

        // theft scenario: the stolen ORIGINAL token is replayed after it was already rotated
        await request(server())
          .post('/auth/refresh')
          .set('Cookie', original)
          .expect(401);

        // the legitimate, newly-rotated token must ALSO be dead now (family revoked)
        await request(server())
          .post('/auth/refresh')
          .set('Cookie', newCookie)
          .expect(401);
      });
    });

    describe('11. logout', () => {
      it('revokes the refresh-token family and clears the cookie', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const { refreshCookie } = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );

        const res = await request(server())
          .post('/auth/logout')
          .set('Cookie', refreshCookie)
          .expect(201);
        const clearedCookie = (
          res.headers['set-cookie'] as unknown as string[]
        )[0];
        expect(clearedCookie).toMatch(/rt=;/);

        await request(server())
          .post('/auth/refresh')
          .set('Cookie', refreshCookie)
          .expect(401);
      });

      it('is idempotent and never fails even with no cookie', async () => {
        await request(server()).post('/auth/logout').expect(201);
      });
    });

    describe('12. logout-all', () => {
      it('invalidates every live refresh token for the user, not just the current one', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        const session1 = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );
        const session2 = await loginAs(
          testApp.app,
          user.email,
          DEFAULT_PASSWORD,
        );

        await request(server())
          .post('/auth/logout-all')
          .set(...bearer(session1.accessToken))
          .expect(201);

        await request(server())
          .post('/auth/refresh')
          .set('Cookie', session1.refreshCookie)
          .expect(401);
        await request(server())
          .post('/auth/refresh')
          .set('Cookie', session2.refreshCookie)
          .expect(401);
      });
    });
  });

  describe('Group 3 — branch-gated login, DTO validation (5 logins)', () => {
    let testApp: TestApp;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    describe('branch-gated login', () => {
      it('rejects an ADMIN login when their branch is inactive', async () => {
        const branch = await createBranch(testApp.prisma, { isActive: false });
        const { user, password } = await createAdmin(testApp.prisma, branch.id);

        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password })
          .expect(401);
      });

      it('rejects an ADMIN login when their branch is soft-deleted', async () => {
        const branch = await createBranch(testApp.prisma, { isDeleted: true });
        const { user, password } = await createAdmin(testApp.prisma, branch.id);

        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password })
          .expect(401);
      });
    });

    describe('DTO validation on login', () => {
      it('rejects an invalid email format', async () => {
        await request(server())
          .post('/auth/login')
          .send({ email: 'not-an-email', password: 'whatever1' })
          .expect(400);
      });

      it('rejects a password shorter than the minimum length', async () => {
        const { user } = await createSuperAdmin(testApp.prisma);
        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password: '123' })
          .expect(400);
      });

      it('rejects unknown fields (whitelist validation)', async () => {
        const { user, password } = await createSuperAdmin(testApp.prisma);
        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password, isAdmin: true })
          .expect(400);
      });
    });
  });

  describe('Group 4 — login rate limiting (6 logins, deliberately over budget)', () => {
    let testApp: TestApp;

    beforeAll(async () => {
      testApp = await createTestApp();
      await resetDatabase(testApp.prisma);
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();

    it('throttles after more than 5 login attempts within a minute', async () => {
      const { user } = await createSuperAdmin(testApp.prisma);

      for (let i = 0; i < 5; i++) {
        await request(server())
          .post('/auth/login')
          .send({ email: user.email, password: 'wrong' });
      }
      const res = await request(server())
        .post('/auth/login')
        .send({ email: user.email, password: 'wrong' });
      expect(res.status).toBe(429);
    });
  });
});
