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
  createRoom,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Rooms (e2e)', () => {
  let testApp: TestApp;

  let branchA: any;
  let branchB: any;
  let tokenSuperAdmin: string;
  let tokenAdminA: string;
  let tokenAdminB: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);

    branchA = await createBranch(testApp.prisma, { code: 'CHL' });
    branchB = await createBranch(testApp.prisma, { code: 'ORN' });
    const { user: superAdmin } = await createSuperAdmin(testApp.prisma);
    const { user: adminA } = await createAdmin(testApp.prisma, branchA.id);
    const { user: adminB } = await createAdmin(testApp.prisma, branchB.id);

    tokenSuperAdmin = (
      await loginAs(testApp.app, superAdmin.email, DEFAULT_PASSWORD)
    ).accessToken;
    tokenAdminA = (await loginAs(testApp.app, adminA.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenAdminB = (await loginAs(testApp.app, adminB.email, DEFAULT_PASSWORD))
      .accessToken;
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  beforeEach(async () => {
    await resetDomainData(testApp.prisma);
  });

  const server = () => testApp.app.getHttpServer();

  it("ADMIN creates a room scoped to their own branch regardless of a submitted branchId", async () => {
    const res = await request(server())
      .post('/rooms')
      .set(...bearer(tokenAdminA))
      .send({ name: 'Room 101', branchId: branchB.id })
      .expect(201);

    expect(res.body.branchId).toBe(branchA.id);
  });

  it('SUPER_ADMIN must specify a branchId (403 otherwise)', async () => {
    await request(server())
      .post('/rooms')
      .set(...bearer(tokenSuperAdmin))
      .send({ name: 'Room 101' })
      .expect(403);
  });

  it('rejects a duplicate room name within the same branch (409)', async () => {
    await createRoom(testApp.prisma, branchA.id, { name: 'Room A' });

    await request(server())
      .post('/rooms')
      .set(...bearer(tokenAdminA))
      .send({ name: 'Room A' })
      .expect(409);
  });

  it('allows the same room name in two different branches', async () => {
    await createRoom(testApp.prisma, branchA.id, { name: 'Room Shared' });

    await request(server())
      .post('/rooms')
      .set(...bearer(tokenAdminB))
      .send({ name: 'Room Shared' })
      .expect(201);
  });

  it("ADMIN cannot read, update, or delete another branch's room (403)", async () => {
    const room = await createRoom(testApp.prisma, branchA.id);

    await request(server())
      .get(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminB))
      .expect(403);
    await request(server())
      .patch(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminB))
      .send({ name: 'Hacked' })
      .expect(403);
    await request(server())
      .delete(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminB))
      .expect(403);
  });

  it("ADMIN's list only shows their own branch; SUPER_ADMIN sees every branch", async () => {
    const roomA = await createRoom(testApp.prisma, branchA.id);
    const roomB = await createRoom(testApp.prisma, branchB.id);

    const listA = await request(server())
      .get('/rooms')
      .set(...bearer(tokenAdminA))
      .expect(200);
    const idsA = listA.body.data.map((r: any) => r.id);
    expect(idsA).toContain(roomA.id);
    expect(idsA).not.toContain(roomB.id);

    const listSuper = await request(server())
      .get('/rooms')
      .set(...bearer(tokenSuperAdmin))
      .expect(200);
    const idsSuper = listSuper.body.data.map((r: any) => r.id);
    expect(idsSuper).toContain(roomA.id);
    expect(idsSuper).toContain(roomB.id);
  });

  it('updates and soft-deletes a room within the same branch', async () => {
    const room = await createRoom(testApp.prisma, branchA.id);

    const updated = await request(server())
      .patch(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminA))
      .send({ capacity: 40 })
      .expect(200);
    expect(updated.body.capacity).toBe(40);

    await request(server())
      .delete(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminA))
      .expect(200);

    await request(server())
      .get(`/rooms/${room.id}`)
      .set(...bearer(tokenAdminA))
      .expect(404);
  });
});
