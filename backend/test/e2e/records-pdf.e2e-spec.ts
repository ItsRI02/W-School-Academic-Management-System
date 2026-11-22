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
  createBranch,
  createTeacher,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';
import { Specialization, UserRole } from '../../generated/prisma/client';
import { currentWeekStart } from '../../src/common/weekly-report-rules.util';

/** superagent only buffers text by default: collect the PDF bytes ourselves. */
const binary = (
  res: any,
  callback: (error: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};
const pageCount = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

/**
 * PDF export of weekly reports, session observations and group progress records:
 * that each endpoint returns a real A4 PDF, and — above all — only for records the
 * caller is allowed to see. The rules are the ones of the screens: a teacher's own
 * records, a manager's branch and specialization, never a draft for a reviewer.
 *
 * 5 logins.
 */
describe('Records as PDF (e2e)', () => {
  let testApp: TestApp;
  let coding: Awaited<ReturnType<typeof createAcademicChain>>;
  let robotics: Awaited<ReturnType<typeof createAcademicChain>>;
  let elsewhere: Awaited<ReturnType<typeof createAcademicChain>>;
  const tokens: Record<string, string> = {};
  const reports: Record<string, string> = {};
  const observations: Record<string, string> = {};

  beforeAll(async () => {
    testApp = await createTestApp();
    const { prisma, app } = testApp;
    await resetDatabase(prisma);

    const branch = await createBranch(prisma);
    const otherBranch = await createBranch(prisma);
    coding = await createAcademicChain(prisma, { branchId: branch.id });
    robotics = await createAcademicChain(prisma, { branchId: branch.id });
    elsewhere = await createAcademicChain(prisma, { branchId: otherBranch.id });
    await prisma.course.update({
      where: { id: coding.course.id },
      data: { specializations: [Specialization.CODING] },
    });
    await prisma.course.update({
      where: { id: robotics.course.id },
      data: { specializations: [Specialization.ROBOTICS] },
    });
    await prisma.course.update({
      where: { id: elsewhere.course.id },
      data: { specializations: [Specialization.CODING] },
    });

    const weekStart = currentWeekStart();
    for (const [name, chain, status] of [
      ['coding', coding, 'SUBMITTED'],
      ['robotics', robotics, 'SUBMITTED'],
      ['elsewhere', elsewhere, 'SUBMITTED'],
    ] as const) {
      reports[name] = (
        await prisma.weeklyReport.create({
          data: {
            teacherId: chain.teacher.id,
            groupId: chain.group.id,
            subjectId: chain.subject.id,
            weekStart,
            status,
            firstSubmittedAt: new Date(),
            submittedAt: new Date(),
            previousSessionDate: weekStart,
            previousContent: 'الحلقات التكرارية والشروط.',
            previousGoals: 'أن يكتب الطالب حلقة for بمفرده.',
            previousProgress: 85,
            nextContent: 'الدوال والمعاملات.',
            nextGoals: 'تقسيم البرنامج إلى دوال.',
          },
        })
      ).id;
      observations[name] = (
        await prisma.observation.create({
          data: {
            teacherId: chain.teacher.id,
            groupId: chain.group.id,
            date: weekStart,
            goals: 'التعرّف على الحلقات.',
            content: `${name} observation`,
            progress: 70,
          },
        })
      ).id;
    }
    // A draft of last week, for "a reviewer never sees a draft".
    reports.draft = (
      await prisma.weeklyReport.create({
        data: {
          teacherId: coding.teacher.id,
          groupId: coding.group.id,
          subjectId: coding.subject.id,
          weekStart: new Date(weekStart.getTime() - 7 * 24 * 60 * 60 * 1000),
        },
      })
    ).id;

    const login = async (email: string, password: string) =>
      (await loginAs(app, email, password)).accessToken;
    const teacher = await createTeacherAccount(prisma, coding.teacher);
    tokens.teacher = await login(teacher.user.email, teacher.password);
    const other = await createTeacherAccount(prisma, robotics.teacher);
    tokens.otherTeacher = await login(other.user.email, other.password);
    for (const [name, role] of [
      ['codingManager', UserRole.CODING_MANAGER],
      ['pedagogy', UserRole.PEDAGOGIES],
    ] as const) {
      const account = await createTeacherAccount(
        prisma,
        await createTeacher(prisma, branch.id),
        role,
      );
      tokens[name] = await login(account.user.email, account.password);
    }
    const { user: admin } = await createAdmin(prisma, branch.id);
    tokens.admin = await login(admin.email, DEFAULT_PASSWORD);
  });

  afterAll(async () => {
    await closeTestApp(testApp);
  });

  const server = () => testApp.app.getHttpServer();
  const get = (path: string, token?: string) => {
    const req = request(server()).get(path);
    return token ? req.set(...bearer(token)) : req;
  };
  /** Fetches a PDF and checks the response is one. */
  const pdf = async (path: string, token: string) => {
    const res = await get(path, token).buffer(true).parse(binary).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="[A-Za-z0-9._-]+\.pdf"$/,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(body.toString('latin1')).toContain('/MediaBox [0 0 595.28 841.89]');
    return {
      body,
      name: /filename="([^"]+)"/.exec(res.headers['content-disposition'])![1],
    };
  };

  // ------------------------------------------------------------ weekly reports

  it('a teacher downloads their own weekly report — submitted or still a draft', async () => {
    const mine = await pdf(
      `/teachers/me/weekly-reports/${reports.coding}/pdf`,
      tokens.teacher,
    );
    expect(mine.name).toMatch(
      /^weekly-report-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.pdf$/,
    );
    expect(pageCount(mine.body)).toBeGreaterThanOrEqual(1);

    await pdf(
      `/teachers/me/weekly-reports/${reports.draft}/pdf`,
      tokens.teacher,
    );
    await pdf(
      `/teachers/me/weekly-reports/${reports.coding}/pdf?lang=en`,
      tokens.teacher,
    );
  });

  it("a teacher cannot download another teacher's report, by either route", async () => {
    await get(
      `/teachers/me/weekly-reports/${reports.robotics}/pdf`,
      tokens.teacher,
    ).expect(404);
    await get(
      `/weekly-reports/export/pdf?ids=${reports.robotics}`,
      tokens.teacher,
    ).expect(403);
    // Not even their own through the reviewers' route.
    await get(
      `/weekly-reports/export/pdf?ids=${reports.coding}`,
      tokens.teacher,
    ).expect(403);
  });

  it('a reviewer exports the selected reports as one PDF, each on its own page', async () => {
    const one = await pdf(
      `/weekly-reports/export/pdf?ids=${reports.coding}`,
      tokens.pedagogy,
    );
    const two = await pdf(
      `/weekly-reports/export/pdf?ids=${reports.coding},${reports.robotics}`,
      tokens.pedagogy,
    );
    expect(two.name).toBe('weekly-reports-2.pdf');
    expect(pageCount(two.body)).toBe(2 * pageCount(one.body));
  });

  it("a selection containing even one report outside the caller's scope is refused whole", async () => {
    // Coding manager: own specialization yes; robotics no; other branch no; a draft no.
    await pdf(
      `/weekly-reports/export/pdf?ids=${reports.coding}`,
      tokens.codingManager,
    );
    for (const outside of ['robotics', 'elsewhere', 'draft']) {
      await get(
        `/weekly-reports/export/pdf?ids=${reports[outside]}`,
        tokens.codingManager,
      ).expect(404);
      await get(
        `/weekly-reports/export/pdf?ids=${reports.coding},${reports[outside]}`,
        tokens.codingManager,
      ).expect(404);
    }
    // Pedagogy manager: every specialization of the branch, but not another branch, and no draft.
    await get(
      `/weekly-reports/export/pdf?ids=${reports.elsewhere}`,
      tokens.pedagogy,
    ).expect(404);
    await get(
      `/weekly-reports/export/pdf?ids=${reports.draft}`,
      tokens.pedagogy,
    ).expect(404);
  });

  it('a report on a course carrying two specializations can be exported by both managers', async () => {
    await testApp.prisma.course.update({
      where: { id: robotics.course.id },
      data: {
        specializations: [Specialization.ROBOTICS, Specialization.CODING],
      },
    });
    try {
      await pdf(
        `/weekly-reports/export/pdf?ids=${reports.coding},${reports.robotics}`,
        tokens.codingManager,
      );
    } finally {
      await testApp.prisma.course.update({
        where: { id: robotics.course.id },
        data: { specializations: [Specialization.ROBOTICS] },
      });
    }
  });

  it.each([
    ['no ids', ''],
    ['an empty list', '?ids='],
    ['something that is not an id', '?ids=1 OR 1=1'],
    ['a path instead of an id', '?ids=../../etc/passwd'],
    [
      'more than 50 ids',
      `?ids=${Array.from({ length: 51 }, (_, i) => `3fa85f64-5717-4562-b3fc-2c963f66${String(i).padStart(4, '0')}`).join(',')}`,
    ],
  ])('an export with %s is a 400', async (_label, query) => {
    await get(`/weekly-reports/export/pdf${query}`, tokens.pedagogy).expect(
      400,
    );
    await get(`/observations/export/pdf${query}`, tokens.pedagogy).expect(400);
  });

  // ------------------------------------------------------------ observations

  it("a teacher downloads their own observation, and nobody else's", async () => {
    const mine = await pdf(
      `/teachers/me/observations/${observations.coding}/pdf`,
      tokens.teacher,
    );
    expect(mine.name).toMatch(
      /^observation-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.pdf$/,
    );

    await get(
      `/teachers/me/observations/${observations.robotics}/pdf`,
      tokens.teacher,
    ).expect(404);
    await get(
      `/observations/export/pdf?ids=${observations.coding}`,
      tokens.teacher,
    ).expect(403);
  });

  it('a manager exports observations inside their scope only', async () => {
    const both = await pdf(
      `/observations/export/pdf?ids=${observations.coding},${observations.robotics}`,
      tokens.pedagogy,
    );
    expect(both.name).toBe('observations-2.pdf');
    expect(pageCount(both.body)).toBe(2);

    await pdf(
      `/observations/export/pdf?ids=${observations.coding}`,
      tokens.codingManager,
    );
    for (const outside of ['robotics', 'elsewhere']) {
      await get(
        `/observations/export/pdf?ids=${observations.coding},${observations[outside]}`,
        tokens.codingManager,
      ).expect(404);
    }
    await get(
      `/observations/export/pdf?ids=${observations.elsewhere}`,
      tokens.pedagogy,
    ).expect(404);
  });

  // ------------------------------------------------------------ group progress

  it('a teacher downloads the progress record of a group they teach, and of no other group', async () => {
    const record = await pdf(
      `/teachers/me/groups/${coding.group.id}/progress/pdf`,
      tokens.teacher,
    );
    expect(record.name).toMatch(/^group-progress-[0-9a-f]{8}\.pdf$/);

    await get(
      `/teachers/me/groups/${robotics.group.id}/progress/pdf`,
      tokens.teacher,
    ).expect(403);
    // A group with no observation yet still prints (and says so).
    await testApp.prisma.observation.deleteMany({
      where: { id: observations.robotics },
    });
    await pdf(
      `/teachers/me/groups/${robotics.group.id}/progress/pdf`,
      tokens.otherTeacher,
    );
  });

  it("a manager downloads a group's progress record inside their scope only", async () => {
    await pdf(
      `/observations/groups/${coding.group.id}/progress/pdf`,
      tokens.codingManager,
    );
    await pdf(
      `/observations/groups/${robotics.group.id}/progress/pdf`,
      tokens.pedagogy,
    );
    await get(
      `/observations/groups/${robotics.group.id}/progress/pdf`,
      tokens.codingManager,
    ).expect(404);
    for (const token of [tokens.codingManager, tokens.pedagogy]) {
      await get(
        `/observations/groups/${elsewhere.group.id}/progress/pdf`,
        token,
      ).expect(404);
    }
    await get(
      `/observations/groups/${coding.group.id}/progress/pdf`,
      tokens.teacher,
    ).expect(403);
  });

  // ------------------------------------------------------------ everyone else

  it('a branch ADMIN and an anonymous caller get no PDF at all', async () => {
    for (const path of [
      `/teachers/me/weekly-reports/${reports.coding}/pdf`,
      `/weekly-reports/export/pdf?ids=${reports.coding}`,
      `/teachers/me/observations/${observations.coding}/pdf`,
      `/observations/export/pdf?ids=${observations.coding}`,
      `/teachers/me/groups/${coding.group.id}/progress/pdf`,
      `/observations/groups/${coding.group.id}/progress/pdf`,
    ]) {
      const forbidden = await get(path, tokens.admin).expect(403);
      expect(forbidden.headers['content-type']).toMatch(/json/);
      await get(path).expect(401);
    }
  });

  it('a long report comes out as several A4 pages', async () => {
    const long = Array.from(
      { length: 150 },
      (_, i) =>
        `الفقرة رقم ${i + 1}: شرح مفصّل للدوال والمعاملات مع أمثلة تطبيقية وتمارين منزلية.`,
    ).join('\n');
    await testApp.prisma.weeklyReport.update({
      where: { id: reports.coding },
      data: { previousContent: long, nextContent: long },
    });
    const file = await pdf(
      `/teachers/me/weekly-reports/${reports.coding}/pdf`,
      tokens.teacher,
    );
    expect(pageCount(file.body)).toBeGreaterThanOrEqual(6);
    // Every page is A4: only one page size appears in the document.
    expect([
      ...new Set(file.body.toString('latin1').match(/\/MediaBox \[[^\]]*\]/g)),
    ]).toEqual(['/MediaBox [0 0 595.28 841.89]']);
  });
});
