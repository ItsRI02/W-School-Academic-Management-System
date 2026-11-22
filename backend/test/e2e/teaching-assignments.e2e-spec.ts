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
  createTeacher,
  createSubject,
  DEFAULT_PASSWORD,
} from '../factories';

describe('Teaching Assignments (e2e)', () => {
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

  it('SUPER_ADMIN creates a valid assignment', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const teacher = await createTeacher(testApp.prisma, branchA.id);
    const subject = await createSubject(testApp.prisma);

    const res = await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({ teacherId: teacher.id, subjectId: subject.id, groupId: chain.group.id })
      .expect(201);

    expect(res.body).toEqual(
      expect.objectContaining({
        teacherId: teacher.id,
        subjectId: subject.id,
        groupId: chain.group.id,
        branchId: branchA.id,
        isDeleted: false,
      }),
    );
  });

  it('rejects an unknown teacher (404)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const subject = await createSubject(testApp.prisma);

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teacherId: '00000000-0000-0000-0000-000000000000',
        subjectId: subject.id,
        groupId: chain.group.id,
      })
      .expect(404);
  });

  it('rejects an unknown subject (404)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const teacher = await createTeacher(testApp.prisma, branchA.id);

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teacherId: teacher.id,
        subjectId: '00000000-0000-0000-0000-000000000000',
        groupId: chain.group.id,
      })
      .expect(404);
  });

  it('rejects an unknown group (404)', async () => {
    const teacher = await createTeacher(testApp.prisma, branchA.id);
    const subject = await createSubject(testApp.prisma);

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teacherId: teacher.id,
        subjectId: subject.id,
        groupId: '00000000-0000-0000-0000-000000000000',
      })
      .expect(404);
  });

  it("rejects a teacher whose branch does not match the group's branch (400)", async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const teacherFromB = await createTeacher(testApp.prisma, branchB.id);
    const subject = await createSubject(testApp.prisma);

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teacherId: teacherFromB.id,
        subjectId: subject.id,
        groupId: chain.group.id,
      })
      .expect(400);
  });

  it('rejects a duplicate active assignment (409)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .send({
        teacherId: chain.teacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      })
      .expect(409);
  });

  it("rejects an ADMIN creating an assignment in another branch's group (403)", async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenAdminB))
      .send({
        teacherId: chain.teacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      })
      .expect(403);
  });

  it("SUPER_ADMIN can operate across branches; ADMIN's list is scoped to their own branch", async () => {
    const chainA = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const chainB = await createAcademicChain(testApp.prisma, {
      branchId: branchB.id,
    });

    const superList = await request(server())
      .get('/teaching-assignments')
      .set(...bearer(tokenSuperAdmin))
      .expect(200);
    const superIds = superList.body.data.map((a: any) => a.id);
    expect(superIds).toContain(chainA.teachingAssignment.id);
    expect(superIds).toContain(chainB.teachingAssignment.id);

    const adminAList = await request(server())
      .get('/teaching-assignments')
      .set(...bearer(tokenAdminA))
      .expect(200);
    const adminAIds = adminAList.body.data.map((a: any) => a.id);
    expect(adminAIds).toContain(chainA.teachingAssignment.id);
    expect(adminAIds).not.toContain(chainB.teachingAssignment.id);
  });

  it('GET :id — 404/403 for a wrong branch, 200 for the right one', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .get(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminB))
      .expect(403);

    await request(server())
      .get(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminA))
      .expect(200);
  });

  it('PATCH changes the teacher after re-validating branch/active state', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });
    const newTeacher = await createTeacher(testApp.prisma, branchA.id);

    const res = await request(server())
      .patch(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminA))
      .send({ teacherId: newTeacher.id })
      .expect(200);

    expect(res.body.teacherId).toBe(newTeacher.id);
  });

  it('PATCH rejects an unwhitelisted field (groupId cannot be changed)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .patch(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminA))
      .send({ groupId: chain.group.id })
      .expect(400);
  });

  it('DELETE soft-deletes; the same triple can then be re-created (reactivated)', async () => {
    const chain = await createAcademicChain(testApp.prisma, {
      branchId: branchA.id,
    });

    await request(server())
      .delete(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminA))
      .expect(200);

    await request(server())
      .get(`/teaching-assignments/${chain.teachingAssignment.id}`)
      .set(...bearer(tokenAdminA))
      .expect(404);

    const recreated = await request(server())
      .post('/teaching-assignments')
      .set(...bearer(tokenAdminA))
      .send({
        teacherId: chain.teacher.id,
        subjectId: chain.subject.id,
        groupId: chain.group.id,
      })
      .expect(201);

    expect(recreated.body.id).toBe(chain.teachingAssignment.id);
    expect(recreated.body.isDeleted).toBe(false);
  });
});
