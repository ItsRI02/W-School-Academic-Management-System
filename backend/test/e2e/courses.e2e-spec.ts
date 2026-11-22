import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import { bearer, loginAs } from '../helpers/auth.helper';
import {
  createAcademicChain,
  createAdmin,
  createSuperAdmin,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';
import { MigrationStatusService } from '../../src/prisma/migration-status.service';

/**
 * Course creation and editing through the API — the regression suite for
 * "creating a course does not work".
 *
 * Three ways it could fail were found and are pinned here:
 *   1. the database is behind the code (Course.specialization missing) — every
 *      course query then answers 500; see also migration-status.service.spec.ts;
 *   2. the name belongs to a deleted, invisible course — used to answer 409;
 *   3. an empty name was accepted and created an unusable, nameless course.
 *
 * 3 logins.
 */
describe('Courses (e2e)', () => {
  let testApp: TestApp;
  let tokenSuperAdmin: string;
  let tokenAdmin: string;
  let tokenTeacher: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    const { prisma, app } = testApp;
    await resetDatabase(prisma);

    const chain = await createAcademicChain(prisma);
    const { user: superAdmin } = await createSuperAdmin(prisma);
    const { user: admin } = await createAdmin(prisma, chain.branch.id);
    const teacher = await createTeacherAccount(prisma, chain.teacher);
    await prisma.course.deleteMany({ where: { terms: { none: {} } } });

    tokenSuperAdmin = (await loginAs(app, superAdmin.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenAdmin = (await loginAs(app, admin.email, DEFAULT_PASSWORD))
      .accessToken;
    tokenTeacher = (await loginAs(app, teacher.user.email, teacher.password))
      .accessToken;
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  const server = () => testApp.app.getHttpServer();
  const create = (body: object, token: string = tokenSuperAdmin) =>
    request(server())
      .post('/courses')
      .set(...bearer(token))
      .send(body);
  const listed = async (token: string = tokenSuperAdmin) =>
    (
      await request(server())
        .get('/courses?limit=100')
        .set(...bearer(token))
        .expect(200)
    ).body.data as {
      id: string;
      name: string;
      specializations: string[];
    }[];

  it('the database has every migration the code needs, including Course.specializations', async () => {
    expect(await testApp.app.get(MigrationStatusService).pending()).toEqual([]);
    const columns = await testApp.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'Course' AND column_name = 'specializations'`;
    expect(columns).toHaveLength(1);
  });

  // ---------------------------------------------------------------- creation

  it('creates a course from a name alone: active, no specialization, and listed', async () => {
    const res = await create({ name: 'Robotics Level 1' }).expect(201);
    expect(res.body).toMatchObject({
      name: 'Robotics Level 1',
      description: null,
      isActive: true,
      isDeleted: false,
      specializations: [],
    });
    // The legacy single-value column never appears in a response.
    expect(res.body.specialization).toBeUndefined();

    expect((await listed()).map((c) => c.name)).toContain('Robotics Level 1');
    const stored = await testApp.prisma.course.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(stored.name).toBe('Robotics Level 1');
  });

  it('accepts exactly what the Programs form sends', async () => {
    // Empty description and no specialization ticked — the form's defaults.
    const res = await create({
      name: 'Python Basics',
      description: '',
      isActive: true,
      specializations: [],
    }).expect(201);
    expect(res.body).toMatchObject({
      name: 'Python Basics',
      specializations: [],
    });

    // And then the course term the form adds when a year is entered.
    await request(server())
      .post(`/courses/${res.body.id}/terms`)
      .set(...bearer(tokenSuperAdmin))
      .send({
        name: 'Python Basics',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
      })
      .expect(201);
  });

  it.each(['CODING', 'ROBOTICS', 'LANGUAGES'])(
    'creates a course with the single specialization %s',
    async (specialization) => {
      const res = await create({
        name: `Course ${specialization}`,
        specializations: [specialization],
      }).expect(201);
      expect(res.body.specializations).toEqual([specialization]);
    },
  );

  it('creates a course with several specializations, stored once each', async () => {
    const res = await create({
      name: 'Robotics with Python',
      specializations: ['ROBOTICS', 'CODING', 'ROBOTICS'],
    }).expect(201);
    expect(res.body.specializations).toEqual(['CODING', 'ROBOTICS']);

    const all = await create({
      name: 'Summer camp',
      specializations: ['LANGUAGES', 'ROBOTICS', 'CODING'],
    }).expect(201);
    expect(all.body.specializations).toEqual([
      'CODING',
      'ROBOTICS',
      'LANGUAGES',
    ]);

    // Exactly what was chosen is what is stored and listed — nothing inferred from the name.
    const listedCourse = (await listed()).find(
      (c) => c.name === 'Robotics with Python',
    )!;
    expect(listedCourse.specializations).toEqual(['CODING', 'ROBOTICS']);
    const stored = await testApp.prisma.course.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(stored.specializations).toEqual(['CODING', 'ROBOTICS']);
  });

  it('editing replaces the whole list, and an edit that omits it leaves it untouched', async () => {
    const course = (await listed()).find(
      (c) => c.name === 'Robotics with Python',
    )!;
    const patch = (body: object) =>
      request(server())
        .patch(`/courses/${course.id}`)
        .set(...bearer(tokenSuperAdmin))
        .send(body);

    const kept = await patch({
      description: 'Arduino driven from Python',
    }).expect(200);
    expect(kept.body.specializations).toEqual(['CODING', 'ROBOTICS']);

    const replaced = await patch({
      specializations: ['LANGUAGES', 'CODING'],
    }).expect(200);
    expect(replaced.body.specializations).toEqual(['CODING', 'LANGUAGES']);

    const cleared = await patch({ specializations: [] }).expect(200);
    expect(cleared.body.specializations).toEqual([]);

    const back = await patch({
      specializations: ['ROBOTICS', 'CODING'],
    }).expect(200);
    expect(back.body.specializations).toEqual(['CODING', 'ROBOTICS']);
  });

  it('trims the name', async () => {
    const res = await create({ name: '  English A1  ' }).expect(201);
    expect(res.body.name).toBe('English A1');
  });

  // ---------------------------------------------------------------- validation

  it.each([
    ['no name', {}],
    ['an empty name', { name: '' }],
    ['a name of only spaces', { name: '   ' }],
    ['a name that is not text', { name: 42 }],
    ['a name over 150 characters', { name: 'x'.repeat(151) }],
    [
      'an unknown specialization',
      { name: 'Cooking', specializations: ['COOKING'] },
    ],
    [
      'a lower-case specialization',
      { name: 'Cooking', specializations: ['coding'] },
    ],
    ['a field the course does not have', { name: 'Cooking', branchId: 'abc' }],
    [
      'specializations that are not a list',
      { name: 'Cooking', specializations: 'CODING' },
    ],
    [
      'one valid and one unknown specialization',
      { name: 'Cooking', specializations: ['CODING', 'COOKING'] },
    ],
    [
      'the old single-value field',
      { name: 'Cooking', specialization: 'CODING' },
    ],
    ['a non-boolean isActive', { name: 'Cooking', isActive: 'yes' }],
  ])('refuses %s with a 400 and creates nothing', async (_label, body) => {
    const before = await testApp.prisma.course.count();
    const res = await create(body).expect(400);
    expect(res.body.message).toBeDefined();
    expect(await testApp.prisma.course.count()).toBe(before);
  });

  it('refuses a name already used by a live course, with a message', async () => {
    const res = await create({ name: 'Python Basics' }).expect(409);
    expect(res.body.message).toBe('A course with this name already exists');
    expect(
      await testApp.prisma.course.count({ where: { name: 'Python Basics' } }),
    ).toBe(1);
  });

  // ---------------------------------------------------------------- deleted names

  it('a deleted course does not block its name: it can be created again', async () => {
    const [first] = (await listed()).filter((c) => c.name === 'Python Basics');
    await request(server())
      .delete(`/courses/${first.id}`)
      .set(...bearer(tokenSuperAdmin))
      .expect(200);
    expect((await listed()).map((c) => c.name)).not.toContain('Python Basics');

    // This used to answer 409 "already exists" for a course nobody could see.
    const again = await create({ name: 'Python Basics' }).expect(201);
    expect(again.body.id).not.toBe(first.id);
    expect(
      (await listed()).filter((c) => c.name === 'Python Basics'),
    ).toHaveLength(1);

    // The deleted course is still there — same id, same term — only recognisably renamed.
    const old = await testApp.prisma.course.findUniqueOrThrow({
      where: { id: first.id },
      include: { terms: true },
    });
    expect(old).toMatchObject({
      isDeleted: true,
      name: `Python Basics (deleted ${first.id.slice(0, 8)})`,
    });
    expect(old.terms).toHaveLength(1);
  });

  it('and it can be deleted and created a third time', async () => {
    const [current] = (await listed()).filter(
      (c) => c.name === 'Python Basics',
    );
    await request(server())
      .delete(`/courses/${current.id}`)
      .set(...bearer(tokenSuperAdmin))
      .expect(200);
    await create({ name: 'Python Basics' }).expect(201);
    expect(
      await testApp.prisma.course.count({
        where: { name: { startsWith: 'Python Basics' } },
      }),
    ).toBe(3);
  });

  it('renaming works the same way: onto a deleted name yes, onto a live name no', async () => {
    const courses = await listed();
    const robotics = courses.find((c) => c.name === 'Robotics Level 1')!;
    const english = courses.find((c) => c.name === 'English A1')!;
    await request(server())
      .delete(`/courses/${english.id}`)
      .set(...bearer(tokenSuperAdmin))
      .expect(200);

    const patch = (body: object) =>
      request(server())
        .patch(`/courses/${robotics.id}`)
        .set(...bearer(tokenSuperAdmin))
        .send(body);
    await patch({ name: 'Python Basics' }).expect(409);
    await patch({ name: '' }).expect(400);
    const renamed = await patch({ name: 'English A1' }).expect(200);
    expect(renamed.body).toMatchObject({ id: robotics.id, name: 'English A1' });
  });

  // ---------------------------------------------------------------- authorization

  it('only Super Admin creates, edits or deletes courses; an ADMIN may read them', async () => {
    const [course] = await listed();
    for (const token of [tokenAdmin, tokenTeacher]) {
      await create({ name: 'Not allowed' }, token).expect(403);
      await request(server())
        .patch(`/courses/${course.id}`)
        .set(...bearer(token))
        .send({ specializations: ['CODING'] })
        .expect(403);
      await request(server())
        .delete(`/courses/${course.id}`)
        .set(...bearer(token))
        .expect(403);
    }
    await request(server())
      .post('/courses')
      .send({ name: 'Anonymous' })
      .expect(401);

    expect((await listed(tokenAdmin)).length).toBeGreaterThan(0);
    await request(server())
      .get('/courses')
      .set(...bearer(tokenTeacher))
      .expect(403);
    expect(
      await testApp.prisma.course.count({
        where: { name: { in: ['Not allowed', 'Anonymous'] } },
      }),
    ).toBe(0);
  });
});
