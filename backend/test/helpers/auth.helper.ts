import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';

/**
 * Logs in through the real POST /auth/login endpoint (not a shortcut) so every e2e test that needs an
 * authenticated user goes through the actual credential check, JWT signing, and refresh-cookie issuance.
 */
export async function loginAs(
  app: INestApplication,
  email: string,
  password: string,
): Promise<{ accessToken: string; refreshCookie: string }> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(201);

  const setCookie = res.headers['set-cookie'];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const refreshCookie = (cookieHeader ?? '').split(';')[0];

  return { accessToken: res.body.accessToken, refreshCookie };
}

export function bearer(accessToken: string): [string, string] {
  return ['Authorization', `Bearer ${accessToken}`];
}
