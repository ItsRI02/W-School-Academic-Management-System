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
  createTeachingAssignment,
  createTeacher,
  createGroup,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Schedules (e2e)', () => {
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

  it('creates a valid recurring schedule slot', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    const res = await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    expect(res.body).toEqual(
      expect.objectContaining({
        groupId: chain.group.id,
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
      }),
    );
    // groupId is never accepted in the request — it's derived, confirming forbidNonWhitelisted rejects it.
  });

  it('rejects an unwhitelisted groupId field (400)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        groupId: chain.group.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(400);
  });

  it('rejects an unknown teaching assignment (404)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: '00000000-0000-0000-0000-000000000000',
        roomId: chain.room.id,
        dayOfWeek: 1,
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
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: '00000000-0000-0000-0000-000000000000',
        dayOfWeek: 1,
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
      .post('/schedules')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: roomB.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(400);
  });

  it("rejects an ADMIN scheduling in another branch's group (403)", async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminB))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(403);
  });

  it('rejects an overlapping slot for the same group on the same day (409)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 1,
        startTime: '10:00',
        endTime: '11:00',
      })
      .expect(409);
  });

  it('rejects an overlapping slot for the same room but a different group/teacher (409)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 2,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    const otherGroup = await createGroup(
      testApp.prisma,
      chain.courseTerm.id,
      branchA.id,
    );
    const otherTeacher = await createTeacher(testApp.prisma, branchA.id);
    const otherAssignment = await createTeachingAssignment(testApp.prisma, {
      teacherId: otherTeacher.id,
      subjectId: chain.subject.id,
      groupId: otherGroup.id,
    });

    await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: otherAssignment.id,
        roomId: chain.room.id, // same room, overlapping time, same day
        dayOfWeek: 2,
        startTime: '10:00',
        endTime: '11:00',
      })
      .expect(409);
  });

  it('updates a schedule (day/time/room)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const created = await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 3,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    const updated = await request(server())
      .patch(`/schedules/${created.body.id}`)
      .set(...bearer(tokenAdminA))
      .send({ startTime: '11:00', endTime: '12:00' })
      .expect(200);

    expect(updated.body.startTime).toBe('11:00');
  });

  it('soft-deletes a schedule', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const created = await request(server())
      .post('/schedules')
      .set(...bearer(tokenAdminA))
      .send({
        teachingAssignmentId: chain.teachingAssignment.id,
        roomId: chain.room.id,
        dayOfWeek: 4,
        startTime: '09:00',
        endTime: '10:30',
      })
      .expect(201);

    await request(server())
      .delete(`/schedules/${created.body.id}`)
      .set(...bearer(tokenAdminA))
      .expect(200);

    await request(server())
      .get(`/schedules/${created.body.id}`)
      .set(...bearer(tokenAdminA))
      .expect(404);
  });
});
