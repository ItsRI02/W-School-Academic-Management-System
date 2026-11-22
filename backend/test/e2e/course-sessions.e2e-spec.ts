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
  createAcademicChain,
  createRoom,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Course Sessions (e2e)', () => {
  let testApp: TestApp;

  let branchA: any;
  let branchB: any;
  let tokenSuperAdmin: string;
  let tokenAdminA: string;
  let tokenAdminB: string;

  const DATE = '2026-09-10';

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

  it('creates a valid dated course session (status SCHEDULED)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    const res = await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    expect(res.body).toEqual(
      expect.objectContaining({
        groupId: chain.group.id,
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        status: 'SCHEDULED',
      }),
    );
  });

  it('rejects unwhitelisted CourseTerm-shaped fields (courseId/groupId/name/startDate/endDate) with 400', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
        courseId: chain.course.id,
        groupId: chain.group.id,
        name: 'Not a real field here',
      })
      .expect(400);
  });

  it('rejects an unknown teaching assignment (404)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: '00000000-0000-0000-0000-000000000000',
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(404);
  });

  it('rejects an unknown room (404)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: '00000000-0000-0000-0000-000000000000',
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(404);
  });

  it("rejects a room from a different branch than the group's (400)", async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const roomB = await createRoom(testApp.prisma, branchB.id);

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: roomB.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(400);
  });

  it("rejects an ADMIN scheduling a session in another branch's group (403)", async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminB))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(403);
  });

  it('rejects an overlapping session for the same group on the same date (409)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '10:00',
        endTime: '11:00',
      })
      .expect(409);
  });

  it('cancels a session — status becomes CANCELLED, record is not deleted, and a cancelled session cannot be updated', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const created = await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    const cancelled = await request(server())
      .patch(`/course-sessions/${created.body.id}/cancel`)
      .set(...bearer(tokenAdminA))
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');

    // still fetchable (not soft-deleted)
    await request(server())
      .get(`/course-sessions/${created.body.id}`)
      .set(...bearer(tokenAdminA))
      .expect(200);

    // a cancelled session can no longer be updated
    await request(server())
      .patch(`/course-sessions/${created.body.id}`)
      .set(...bearer(tokenAdminA))
      .send({ startTime: '12:00', endTime: '13:00' })
      .expect(400);
  });

  it('a cancelled session no longer blocks a new overlapping session for the same group/date', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const created = await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    await request(server())
      .patch(`/course-sessions/${created.body.id}/cancel`)
      .set(...bearer(tokenAdminA))
      .expect(200);

    await request(server())
      .post('/course-sessions')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        date: DATE,
        startTime: '09:30',
        endTime: '11:00',
      })
      .expect(201);
  });
});
