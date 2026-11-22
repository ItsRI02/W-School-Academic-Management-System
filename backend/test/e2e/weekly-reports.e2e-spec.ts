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
  createSuperAdmin,
  createTeacher,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';
import { Specialization, UserRole } from '../../generated/prisma/client';
import {
  addDays,
  currentWeekStart,
  reportClock,
  weeklyReportWindow,
} from '../../src/common/weekly-report-rules.util';
import {
  classifyGmailError,
  EmailDeliveryError,
} from '../../src/notifications/email.errors';
import { EmailTransport } from '../../src/notifications/email.transport';
import { GmailClient } from '../../src/notifications/gmail.client';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { BackgroundWorkerService } from '../../src/weekly-reports/background-worker.service';
import { WeeklyReportIntegrationsService } from '../../src/weekly-reports/weekly-report-integrations.service';
import { WeeklyReportRemindersService } from '../../src/weekly-reports/weekly-report-reminders.service';

const FAKE_CLIENT_SECRET = 'FAKE-CLIENT-SECRET-MUST-NEVER-LEAK';
const FAKE_REFRESH_TOKEN = '1//FAKE-REFRESH-TOKEN-MUST-NEVER-LEAK';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

const previousSession = {
  previousSessionDate: ymd(addDays(currentWeekStart(), -2)),
  previousContent: 'Loops and conditions, with a small quiz.',
  previousGoals: 'Students can write a for loop on their own.',
  previousProgress: 85,
  previousProblems: 'Two students were absent.',
  previousNotes: 'Projector was replaced.',
};
const nextSession = {
  nextSessionDate: ymd(addDays(currentWeekStart(), 5)),
  nextContent: 'Functions and parameters.',
  nextGoals: 'Students can split a program into functions.',
  nextMaterials: 'Worksheet 4, laptops charged.',
};

/** Environment this file changes; restored in afterAll so no other suite sees it. */
const ENV_KEYS = [
  'WEEKLY_REPORT_DEADLINE_DAY',
  'WEEKLY_REPORT_DEADLINE_TIME',
  'WEEKLY_REPORT_REMINDER_DAYS_BEFORE',
  'WEEKLY_REPORT_REMINDER_TIME',
  'WEEKLY_REPORT_OVERDUE_REMINDER',
  'EMAIL_PROVIDER',
  'EMAIL_FROM_NAME',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_SENDER_EMAIL',
  'EMAIL_MAX_ATTEMPTS',
  'EMAIL_REDIRECT_ALL_TO',
  'APP_PUBLIC_URL',
];
const savedEnv: Record<string, string | undefined> = {};

/**
 * Weekly teacher reports: the submission workflow, review, role and
 * specialization scoping, the email outbox and
 * deadline reminders.
 *
 * The email provider is never contacted: EmailTransport.send is replaced per app,
 * so no message can reach a real mailbox. Everything else
 * — guards, validation, transactions, the outbox, the worker — is the real code
 * on the real test database.
 *
 * POST /auth/login is throttled to 5/60s per app, so each group boots its own
 * app and stays within 5 logins.
 */
describe('Weekly reports (e2e)', () => {
  beforeAll(() => {
    ENV_KEYS.forEach((key) => (savedEnv[key] = process.env[key]));
    // The deadline is the last minute of the academy week (week starts Saturday → Friday
    // 23:59), so a report for the current week is on time whenever this suite runs.
    process.env.WEEKLY_REPORT_DEADLINE_DAY = '5';
    delete process.env.WEEKLY_REPORT_DEADLINE_TIME;
    // No scheduled reminders in these groups: with a Friday deadline the reminder
    // would fall on Thursday, and the emails counted below must not depend on the
    // weekday the suite runs on. Groups 4 to 6 test the reminders themselves.
    process.env.WEEKLY_REPORT_REMINDER_DAYS_BEFORE = 'none';
    process.env.WEEKLY_REPORT_OVERDUE_REMINDER = 'false';
    process.env.EMAIL_PROVIDER = 'log';
    // Gmail credentials are present but unused (provider "log"): they must still never leak.
    process.env.GOOGLE_CLIENT_ID = 'fake-client.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = FAKE_CLIENT_SECRET;
    process.env.GMAIL_REFRESH_TOKEN = FAKE_REFRESH_TOKEN;
    process.env.GMAIL_SENDER_EMAIL = 'academy@gmail.com';
    process.env.APP_PUBLIC_URL = 'https://academy.example';
    delete process.env.EMAIL_REDIRECT_ALL_TO;
  });

  afterAll(() => {
    ENV_KEYS.forEach((key) => {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    });
  });

  // ==================================================================
  describe('Group 1 — submission, review and integrations (4 logins)', () => {
    let testApp: TestApp;
    let send: jest.SpyInstance;
    let coding: Awaited<ReturnType<typeof createAcademicChain>>;
    let robotics: Awaited<ReturnType<typeof createAcademicChain>>;
    let tokenSuperAdmin: string;
    let tokenPedagogy: string;
    let tokenTeacher: string;
    let tokenOtherTeacher: string;
    let superAdminId: string;
    let pedagogyUserId: string;
    let teacherEmail: string;
    let reportId: string;

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);

      const branch = await createBranch(prisma);
      coding = await createAcademicChain(prisma, { branchId: branch.id });
      robotics = await createAcademicChain(prisma, { branchId: branch.id });
      await prisma.course.update({
        where: { id: coding.course.id },
        data: { specializations: [Specialization.CODING] },
      });
      await prisma.course.update({
        where: { id: robotics.course.id },
        data: { specializations: [Specialization.ROBOTICS] },
      });

      const teacher = await createTeacherAccount(prisma, coding.teacher);
      const other = await createTeacherAccount(prisma, robotics.teacher);
      const pedagogyTeacher = await createTeacher(prisma, branch.id);
      const pedagogy = await createTeacherAccount(
        prisma,
        pedagogyTeacher,
        UserRole.PEDAGOGIES,
      );
      const { user: superAdmin } = await createSuperAdmin(prisma);
      superAdminId = superAdmin.id;
      pedagogyUserId = pedagogy.user.id;
      teacherEmail = teacher.user.email;

      tokenSuperAdmin = (await loginAs(app, superAdmin.email, DEFAULT_PASSWORD))
        .accessToken;
      tokenPedagogy = (
        await loginAs(app, pedagogy.user.email, pedagogy.password)
      ).accessToken;
      tokenTeacher = (await loginAs(app, teacher.user.email, teacher.password))
        .accessToken;
      tokenOtherTeacher = (await loginAs(app, other.user.email, other.password))
        .accessToken;

      send = jest
        .spyOn(app.get(EmailTransport), 'send')
        .mockResolvedValue(null);
    });

    afterAll(async () => {
      jest.restoreAllMocks();
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const as = (token: string) => ({
      get: (path: string) =>
        request(server())
          .get(path)
          .set(...bearer(token)),
      post: (path: string, body: object = {}) =>
        request(server())
          .post(path)
          .set(...bearer(token))
          .send(body),
      patch: (path: string, body: object) =>
        request(server())
          .patch(path)
          .set(...bearer(token))
          .send(body),
    });
    const mine = '/teachers/me/weekly-reports';
    const runWorker = () => testApp.app.get(BackgroundWorkerService).runOnce();
    const stored = () =>
      testApp.prisma.weeklyReport.findUniqueOrThrow({
        where: { id: reportId },
      });
    const notifications = (type?: string) =>
      testApp.prisma.notification.findMany({
        where: { reportId, ...(type ? { type } : {}) },
        orderBy: { createdAt: 'asc' },
      });

    // ------------------------------------------------------------ draft

    it('the teacher sees this week: the deadline and one report owed per teaching assignment', async () => {
      const res = await as(tokenTeacher).get(`${mine}/current`).expect(200);

      expect(res.body.week).toMatchObject({
        weekStart: ymd(currentWeekStart()),
        deadlineTime: '23:59',
        isPastDeadline: false,
        timezone: 'Africa/Algiers',
      });
      expect(res.body).toMatchObject({ expected: 1, submitted: 0, missing: 1 });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        group: { id: coding.group.id },
        subject: { id: coding.subject.id },
        specializations: ['CODING'],
        report: null,
      });
    });

    it('a half-written report is saved as a draft that reviewers cannot see', async () => {
      const res = await as(tokenTeacher)
        .post(mine, {
          groupId: coding.group.id,
          subjectId: coding.subject.id,
          previousContent: previousSession.previousContent,
        })
        .expect(201);
      reportId = res.body.id;

      expect(res.body).toMatchObject({
        status: 'DRAFT',
        isLate: false,
        weekStart: ymd(currentWeekStart()),
        teacher: { id: coding.teacher.id },
        previousContent: previousSession.previousContent,
        nextContent: null,
        submittedAt: null,
      });

      const list = await as(tokenSuperAdmin).get('/weekly-reports').expect(200);
      expect(list.body.meta.total).toBe(0);
      await as(tokenSuperAdmin).get(`/weekly-reports/${reportId}`).expect(404);
      await as(tokenSuperAdmin)
        .post(`/weekly-reports/${reportId}/review`)
        .expect(404);
    });

    it('a second report for the same group, subject and week is refused', async () => {
      const res = await as(tokenTeacher)
        .post(mine, { groupId: coding.group.id, subjectId: coding.subject.id })
        .expect(409);
      expect(res.body.message).toMatch(/already exists/);
      expect(await testApp.prisma.weeklyReport.count()).toBe(1);
    });

    it('the teacher is taken from the session: no teacherId, and no group they do not teach', async () => {
      // A teacherId in the body is rejected outright.
      await as(tokenTeacher)
        .post(mine, {
          groupId: robotics.group.id,
          subjectId: robotics.subject.id,
          teacherId: robotics.teacher.id,
        })
        .expect(400);
      // Another teacher's group and subject.
      await as(tokenTeacher)
        .post(mine, {
          groupId: robotics.group.id,
          subjectId: robotics.subject.id,
        })
        .expect(403);
      // Their own group with a subject they do not teach in it.
      await as(tokenTeacher)
        .post(mine, {
          groupId: coding.group.id,
          subjectId: robotics.subject.id,
        })
        .expect(403);
      // A future week.
      await as(tokenTeacher)
        .post(mine, {
          groupId: coding.group.id,
          subjectId: coding.subject.id,
          weekStart: ymd(addDays(currentWeekStart(), 7)),
        })
        .expect(400);

      expect(await testApp.prisma.weeklyReport.count()).toBe(1);
    });

    it("another teacher cannot read, edit or submit this teacher's report", async () => {
      await as(tokenOtherTeacher).get(`${mine}/${reportId}`).expect(404);
      await as(tokenOtherTeacher)
        .patch(`${mine}/${reportId}`, { previousContent: 'hijacked' })
        .expect(404);
      await as(tokenOtherTeacher)
        .post(`${mine}/${reportId}/submit`)
        .expect(404);
      // Nor through the reviewer routes, which a plain teacher cannot call at all.
      await as(tokenOtherTeacher).get('/weekly-reports').expect(403);
      await as(tokenOtherTeacher)
        .get(`/weekly-reports/${reportId}`)
        .expect(403);

      const list = await as(tokenOtherTeacher).get(mine).expect(200);
      expect(list.body.data).toEqual([]);
      expect((await stored()).previousContent).toBe(
        previousSession.previousContent,
      );
    });

    it('an incomplete report cannot be submitted, and the answer says what is missing', async () => {
      const res = await as(tokenTeacher)
        .post(`${mine}/${reportId}/submit`)
        .expect(400);
      expect(res.body.message).toMatch(/previousSessionDate/);
      expect(res.body.message).toMatch(/nextContent/);
      expect(res.body.message).toMatch(/nextGoals/);
      expect(res.body.message).not.toMatch(/previousContent/);
      expect((await stored()).status).toBe('DRAFT');
    });

    it.each([
      ['progress above 100', { previousProgress: 101 }],
      ['a fractional progress', { previousProgress: 50.5 }],
      ['a malformed date', { previousSessionDate: 'yesterday' }],
      ['a status slipped into the body', { status: 'REVIEWED' }],
      ['a late flag slipped into the body', { isLate: false }],
    ])('editing with %s is rejected', async (_label, body) => {
      await as(tokenTeacher).patch(`${mine}/${reportId}`, body).expect(400);
    });

    // ------------------------------------------------------------ submit

    it('submission survives a failing email provider', async () => {
      await as(tokenTeacher)
        .patch(`${mine}/${reportId}`, { ...previousSession, ...nextSession })
        .expect(200);

      send.mockRejectedValue(new Error('Email provider answered 503'));

      const res = await as(tokenTeacher)
        .post(`${mine}/${reportId}/submit`)
        .expect(200);

      // Both halves of the report are there.
      expect(res.body).toMatchObject({
        status: 'SUBMITTED',
        isLate: false,
        ...previousSession,
        ...nextSession,
      });
      expect(res.body.submittedAt).not.toBeNull();
      expect(res.body.events.map((e: any) => e.type)).toEqual(['SUBMITTED']);

      // Queued in the same transaction: Super Admin + Pedagogy Manager, and the teacher.
      const queued = await notifications();
      expect(queued.map((n) => n.type).sort()).toEqual([
        'WEEKLY_REPORT_CONFIRMATION',
        'WEEKLY_REPORT_SUBMITTED',
        'WEEKLY_REPORT_SUBMITTED',
      ]);
      expect(
        queued
          .filter((n) => n.type === 'WEEKLY_REPORT_SUBMITTED')
          .map((n) => n.recipientId)
          .sort(),
      ).toEqual([superAdminId, pedagogyUserId].sort());
      expect(queued.every((n) => n.status === 'PENDING')).toBe(true);
      expect(
        queued.find((n) => n.type === 'WEEKLY_REPORT_CONFIRMATION')!
          .recipientEmail,
      ).toBe(teacherEmail);

      // The worker runs; delivery fails.
      await runWorker();

      expect((await stored()).status).toBe('SUBMITTED');

      const failed = await notifications();
      expect(failed).toHaveLength(3);
      for (const n of failed) {
        expect(n).toMatchObject({
          status: 'PENDING',
          attempts: 1,
          lastError: 'Email provider answered 503',
        });
        expect(n.nextAttemptAt).not.toBeNull();
      }

      // The teacher sees a submitted report regardless.
      const current = await as(tokenTeacher).get(`${mine}/current`).expect(200);
      expect(current.body).toMatchObject({ submitted: 1, missing: 0 });
    });

    it('a submitted report can no longer be edited or submitted again', async () => {
      await as(tokenTeacher)
        .patch(`${mine}/${reportId}`, { previousContent: 'rewritten' })
        .expect(409);
      await as(tokenTeacher).post(`${mine}/${reportId}/submit`).expect(409);
      expect((await stored()).previousContent).toBe(
        previousSession.previousContent,
      );
    });

    it('once the provider is back each email is delivered exactly once', async () => {
      send.mockReset().mockResolvedValue(null);
      // Make the retry due now instead of waiting out the backoff.
      await testApp.prisma.notification.updateMany({
        data: { nextAttemptAt: null },
      });

      await runWorker();
      expect(send).toHaveBeenCalledTimes(3);
      const sent = await notifications();
      expect(sent.every((n) => n.status === 'SENT' && n.sentAt)).toBe(true);

      const toReviewer = send.mock.calls
        .map((call) => call[0])
        .find((m) => m.subject.includes('تقرير أسبوعي جديد'));
      expect(toReviewer.html).toContain('dir="rtl"');
      expect(toReviewer.html).toContain(coding.group.name);
      // Emails announce a report; they do not carry its content.
      expect(toReviewer.html).not.toContain(previousSession.previousContent);

      // Later passes do not send anything again.
      await runWorker();
      await runWorker();
      expect(send).toHaveBeenCalledTimes(3);
    });

    it('the integrations status covers email only, with no trace of Google Sheets and no secret', async () => {
      const res = await as(tokenSuperAdmin)
        .get('/weekly-reports/integrations/status')
        .expect(200);

      expect(res.body.email).toMatchObject({
        provider: 'log',
        configured: true,
        appUrl: 'https://academy.example',
        redirectAllTo: null,
      });
      expect(res.body.calendar).toMatchObject({
        timezone: 'Africa/Algiers',
        deadlineDay: 5,
        deadlineTime: '23:59',
      });
      // The deliveries above are listed, with what is needed to look them up.
      expect(res.body.email.counts.SENT).toBe(3);
      expect(res.body.email.recent).toHaveLength(3);
      expect(res.body.email.recent[0]).toEqual(
        expect.objectContaining({
          type: expect.stringMatching(/^WEEKLY_REPORT_/),
          providerMessageId: null, // the "log" provider gives none
        }),
      );

      const body = JSON.stringify(res.body);
      expect(res.body.googleSheets).toBeUndefined();
      expect(body).not.toMatch(/google.?sheets?|spreadsheet|sheetSync/i);
      expect(body).not.toContain(FAKE_CLIENT_SECRET);
      expect(body).not.toContain(FAKE_REFRESH_TOKEN);
      expect(body).not.toMatch(/refresh.?token|client.?secret|resend|brevo/i);
      expect(body).not.toMatch(/private.?key|api.?key|passwordHash/i);

      // And it is Super Admin's alone.
      for (const token of [tokenPedagogy, tokenTeacher]) {
        await as(token).get('/weekly-reports/integrations/status').expect(403);
        await as(token)
          .post('/weekly-reports/integrations/notifications/retry')
          .expect(403);
        await as(token)
          .post('/weekly-reports/integrations/email/test', {
            to: 'someone@example.com',
          })
          .expect(403);
      }
    });

    it('the Google Sheets endpoints are gone, and reports carry no synchronisation state', async () => {
      await as(tokenSuperAdmin)
        .post(`/weekly-reports/${reportId}/sync`)
        .expect(404);
      await as(tokenSuperAdmin)
        .post('/weekly-reports/integrations/sheets/retry')
        .expect(404);

      const list = await as(tokenSuperAdmin).get('/weekly-reports').expect(200);
      const detail = await as(tokenSuperAdmin)
        .get(`/weekly-reports/${reportId}`)
        .expect(200);
      for (const body of [list.body.data[0], detail.body]) {
        expect(body.sheetSync).toBeUndefined();
        expect(JSON.stringify(body)).not.toMatch(/sheetSync/i);
      }
      // The report itself is exactly where it was: in the application's own database.
      expect(detail.body).toMatchObject({
        id: reportId,
        status: 'SUBMITTED',
        previousContent: previousSession.previousContent,
        nextContent: nextSession.nextContent,
      });
    });

    it("Super Admin sends a test email to an address of their choice and gets the provider's answer", async () => {
      send.mockClear();
      send.mockResolvedValueOnce('provider-message-123');

      const ok = await as(tokenSuperAdmin)
        .post('/weekly-reports/integrations/email/test', {
          to: 'owner@example.com',
        })
        .expect(200);
      expect(ok.body).toEqual({
        accepted: true,
        provider: 'log',
        deliveredTo: 'owner@example.com',
        providerMessageId: 'provider-message-123',
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toMatchObject({ to: 'owner@example.com' });
      expect(send.mock.calls[0][0].subject).toContain('رسالة تجريبية');

      // The provider's own reason comes back, so a wrong key or an unverified domain is readable.
      send.mockRejectedValueOnce(
        new EmailDeliveryError(
          'GMAIL_REFRESH_TOKEN belongs to other@gmail.com, but GMAIL_SENDER_EMAIL is academy@gmail.com.',
          true,
        ),
      );
      const refused = await as(tokenSuperAdmin)
        .post('/weekly-reports/integrations/email/test', {
          to: 'owner@example.com',
        })
        .expect(502);
      expect(refused.body.message).toContain(
        'GMAIL_SENDER_EMAIL is academy@gmail.com',
      );

      await as(tokenSuperAdmin)
        .post('/weekly-reports/integrations/email/test', {
          to: 'not-an-address',
        })
        .expect(400);
      // A test email is not a notification: nothing was queued for anyone.
      expect(
        await testApp.prisma.notification.count({
          where: { type: 'EMAIL_TEST' },
        }),
      ).toBe(0);
    });

    // ------------------------------------------------------------ review

    it('Super Admin and the Pedagogy Manager both see the submitted report', async () => {
      for (const token of [tokenSuperAdmin, tokenPedagogy]) {
        const list = await as(token).get('/weekly-reports').expect(200);
        expect(list.body.data.map((r: any) => r.id)).toEqual([reportId]);

        const detail = await as(token)
          .get(`/weekly-reports/${reportId}`)
          .expect(200);
        expect(detail.body).toMatchObject({
          previousContent: previousSession.previousContent,
          nextContent: nextSession.nextContent,
          previousProgress: 85,
          status: 'SUBMITTED',
        });
      }
    });

    it('a teacher cannot review or return a report, and a return needs a note', async () => {
      await as(tokenTeacher)
        .post(`/weekly-reports/${reportId}/review`)
        .expect(403);
      await as(tokenTeacher)
        .post(`/weekly-reports/${reportId}/return`, { note: 'x' })
        .expect(403);
      await as(tokenPedagogy)
        .post(`/weekly-reports/${reportId}/return`, {})
        .expect(400);
      await as(tokenPedagogy)
        .post(`/weekly-reports/${reportId}/return`, { note: '   ' })
        .expect(400);
      expect((await stored()).status).toBe('SUBMITTED');
    });

    it('the Pedagogy Manager returns the report: the teacher and Super Admin are told', async () => {
      send.mockClear();
      const res = await as(tokenPedagogy)
        .post(`/weekly-reports/${reportId}/return`, {
          note: 'Please detail the quiz results.',
        })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'RETURNED',
        reviewNote: 'Please detail the quiz results.',
        reviewedBy: { id: pedagogyUserId },
      });

      await runWorker();

      const returned = await notifications('WEEKLY_REPORT_RETURNED');
      expect(returned).toHaveLength(1);
      expect(returned[0]).toMatchObject({
        recipientEmail: teacherEmail,
        status: 'SENT',
      });
      // A copy for the other follower — not for the manager who did it.
      const copies = await notifications('WEEKLY_REPORT_RETURNED_COPY');
      expect(copies.map((n) => n.recipientId)).toEqual([superAdminId]);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('the teacher corrects and resubmits; the first version stays in the history', async () => {
      const seen = await as(tokenTeacher)
        .get(`${mine}/${reportId}`)
        .expect(200);
      expect(seen.body).toMatchObject({
        status: 'RETURNED',
        reviewNote: 'Please detail the quiz results.',
      });

      await as(tokenTeacher)
        .patch(`${mine}/${reportId}`, {
          previousContent: 'Loops and conditions. Quiz average: 14/20.',
        })
        .expect(200);
      const res = await as(tokenTeacher)
        .post(`${mine}/${reportId}/submit`)
        .expect(200);

      expect(res.body).toMatchObject({
        status: 'RESUBMITTED',
        isLate: false,
        previousContent: 'Loops and conditions. Quiz average: 14/20.',
      });
      expect(res.body.events.map((e: any) => e.type)).toEqual([
        'SUBMITTED',
        'RETURNED',
        'RESUBMITTED',
      ]);
      // Nothing was overwritten silently: the version that was reviewed is still there.
      expect(res.body.events[0].snapshot.previousContent).toBe(
        previousSession.previousContent,
      );
      expect(res.body.events[1].note).toBe('Please detail the quiz results.');
      expect(res.body.events[2].snapshot.previousContent).toBe(
        'Loops and conditions. Quiz average: 14/20.',
      );
      // The first submission time is kept; only the latest one moves.
      const report = await stored();
      expect(report.firstSubmittedAt!.getTime()).toBeLessThan(
        report.submittedAt!.getTime(),
      );
    });

    it('Super Admin marks it reviewed; a reviewed report is final', async () => {
      const res = await as(tokenSuperAdmin)
        .post(`/weekly-reports/${reportId}/review`, {
          note: 'Clear, thank you.',
        })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'REVIEWED',
        reviewNote: 'Clear, thank you.',
        reviewedBy: { id: superAdminId },
      });
      expect(res.body.events).toHaveLength(4);

      await as(tokenSuperAdmin)
        .post(`/weekly-reports/${reportId}/review`)
        .expect(409);
      await as(tokenPedagogy)
        .post(`/weekly-reports/${reportId}/return`, { note: 'again' })
        .expect(409);
      await as(tokenTeacher)
        .patch(`${mine}/${reportId}`, { previousContent: 'late edit' })
        .expect(409);
    });

    // ------------------------------------------------------------ late & missing

    it('the other teacher is the one missing this week, in the reviewer view and the summary', async () => {
      const missing = await as(tokenSuperAdmin)
        .get('/weekly-reports/missing')
        .expect(200);
      expect(missing.body.total).toBe(1);
      expect(missing.body.data[0]).toMatchObject({
        teacher: { id: robotics.teacher.id, hasEmail: true },
        group: { id: robotics.group.id },
        specializations: ['ROBOTICS'],
        hasDraft: false,
      });

      const summary = await as(tokenPedagogy)
        .get('/weekly-reports/summary')
        .expect(200);
      expect(summary.body).toMatchObject({
        expected: 2,
        submitted: 1,
        missing: 1,
        late: 0,
        reviewed: 1,
        awaitingReview: 0,
      });
    });

    it("a report submitted after its week's deadline is accepted and flagged late", async () => {
      const lastWeek = ymd(addDays(currentWeekStart(), -7));
      const res = await as(tokenOtherTeacher)
        .post(mine, {
          groupId: robotics.group.id,
          subjectId: robotics.subject.id,
          // Any day of that week is normalised to its first day.
          weekStart: ymd(addDays(currentWeekStart(), -4)),
          ...previousSession,
          ...nextSession,
          submit: true,
        })
        .expect(201);
      expect(res.body).toMatchObject({
        status: 'SUBMITTED',
        isLate: true,
        weekStart: lastWeek,
      });

      const late = await as(tokenSuperAdmin)
        .get('/weekly-reports?late=true')
        .expect(200);
      expect(late.body.data.map((r: any) => r.id)).toEqual([res.body.id]);

      // Each teacher still sees only their own history.
      const own = await as(tokenOtherTeacher).get(mine).expect(200);
      expect(own.body.data.map((r: any) => r.id)).toEqual([res.body.id]);
      const first = await as(tokenTeacher).get(mine).expect(200);
      expect(first.body.data.map((r: any) => r.id)).toEqual([reportId]);
    });
  });

  // ==================================================================
  describe('Group 2 — who sees what: branch and specialization scope (5 logins)', () => {
    let testApp: TestApp;
    const reports: Record<string, string> = {};
    const tokens: Record<string, string> = {};
    let chains: Record<string, Awaited<ReturnType<typeof createAcademicChain>>>;
    let branchId: string;

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);

      const branch = await createBranch(prisma);
      const otherBranch = await createBranch(prisma);
      branchId = branch.id;
      chains = {
        coding: await createAcademicChain(prisma, { branchId: branch.id }),
        robotics: await createAcademicChain(prisma, { branchId: branch.id }),
        languages: await createAcademicChain(prisma, { branchId: branch.id }),
        general: await createAcademicChain(prisma, { branchId: branch.id }),
        codingElsewhere: await createAcademicChain(prisma, {
          branchId: otherBranch.id,
        }),
      };
      const specializations: Record<string, Specialization[]> = {
        coding: [Specialization.CODING],
        robotics: [Specialization.ROBOTICS],
        languages: [Specialization.LANGUAGES],
        general: [],
        codingElsewhere: [Specialization.CODING],
      };
      const weekStart = currentWeekStart();
      for (const [name, chain] of Object.entries(chains)) {
        await prisma.course.update({
          where: { id: chain.course.id },
          data: { specializations: specializations[name] },
        });
        const report = await prisma.weeklyReport.create({
          data: {
            teacherId: chain.teacher.id,
            groupId: chain.group.id,
            subjectId: chain.subject.id,
            weekStart,
            status: 'SUBMITTED',
            firstSubmittedAt: new Date(),
            submittedAt: new Date(),
            previousSessionDate: weekStart,
            previousContent: `${name} content`,
            previousGoals: 'goals',
            previousProgress: 70,
            nextContent: 'plan',
            nextGoals: 'objectives',
          },
        });
        reports[name] = report.id;
        await prisma.observation.create({
          data: {
            teacherId: chain.teacher.id,
            groupId: chain.group.id,
            date: weekStart,
            goals: 'g',
            content: `${name} observation`,
            progress: 60,
          },
        });
      }

      const login = async (role: UserRole) => {
        const teacher = await createTeacher(prisma, branch.id);
        const account = await createTeacherAccount(prisma, teacher, role);
        return (await loginAs(app, account.user.email, account.password))
          .accessToken;
      };
      tokens.coding = await login(UserRole.CODING_MANAGER);
      tokens.robotics = await login(UserRole.ROBOTICS_MANAGER);
      tokens.languages = await login(UserRole.LANGUAGES_MANAGER);
      tokens.pedagogy = await login(UserRole.PEDAGOGIES);
      // A plain teacher: the one who wrote the coding report.
      const author = await createTeacherAccount(prisma, chains.coding.teacher);
      tokens.teacher = (
        await loginAs(app, author.user.email, author.password)
      ).accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const get = (path: string, token: string) =>
      request(server())
        .get(path)
        .set(...bearer(token));
    const post = (path: string, token: string, body: object = {}) =>
      request(server())
        .post(path)
        .set(...bearer(token))
        .send(body);
    const listed = async (token: string, query = '') =>
      (await get(`/weekly-reports${query}`, token).expect(200)).body.data
        .map((r: any) => r.id)
        .sort();
    const ids = (...names: string[]) => names.map((n) => reports[n]).sort();

    it.each([
      ['coding', ['coding']],
      ['robotics', ['robotics']],
      ['languages', ['languages']],
    ])(
      'the %s manager lists only the reports of that specialization, in their own branch',
      async (role, visible) => {
        expect(await listed(tokens[role])).toEqual(ids(...visible));
      },
    );

    it('the Pedagogy Manager lists every specialization of their branch — and no other branch', async () => {
      expect(await listed(tokens.pedagogy)).toEqual(
        ids('coding', 'robotics', 'languages', 'general'),
      );
    });

    it('filters can only narrow a scope, never widen it', async () => {
      // Asking for another specialization, or another branch, yields nothing more.
      expect(await listed(tokens.coding, '?specialization=ROBOTICS')).toEqual(
        [],
      );
      expect(
        await listed(
          tokens.coding,
          `?branchId=${chains.codingElsewhere.branch.id}`,
        ),
      ).toEqual(ids('coding'));
      expect(
        await listed(
          tokens.pedagogy,
          `?branchId=${chains.codingElsewhere.branch.id}`,
        ),
      ).toEqual(ids('coding', 'robotics', 'languages', 'general'));
      expect(
        await listed(tokens.robotics, `?teacherId=${chains.coding.teacher.id}`),
      ).toEqual([]);
      // Inside the scope, filters work.
      expect(
        await listed(tokens.pedagogy, '?specialization=LANGUAGES'),
      ).toEqual(ids('languages'));
      expect(
        await listed(tokens.pedagogy, `?groupId=${chains.general.group.id}`),
      ).toEqual(ids('general'));
    });

    it.each([
      ['coding', 'robotics'],
      ['coding', 'languages'],
      ['coding', 'general'],
      ['coding', 'codingElsewhere'],
      ['robotics', 'coding'],
      ['robotics', 'languages'],
      ['languages', 'coding'],
      ['languages', 'robotics'],
      ['pedagogy', 'codingElsewhere'],
    ])(
      'the %s manager cannot open the %s report by its id',
      async (role, report) => {
        await get(`/weekly-reports/${reports[report]}`, tokens[role]).expect(
          404,
        );
      },
    );

    it('a manager can open a report inside their scope, and reads both halves of it', async () => {
      const res = await get(
        `/weekly-reports/${reports.coding}`,
        tokens.coding,
      ).expect(200);
      expect(res.body).toMatchObject({
        previousContent: 'coding content',
        nextContent: 'plan',
        specializations: ['CODING'],
      });
    });

    it('specialization managers follow up but do not review; the Pedagogy Manager reviews only in scope', async () => {
      for (const role of ['coding', 'robotics', 'languages']) {
        await post(
          `/weekly-reports/${reports[role]}/review`,
          tokens[role],
        ).expect(403);
        await post(`/weekly-reports/${reports[role]}/return`, tokens[role], {
          note: 'x',
        }).expect(403);
      }
      // Out of scope → as if it did not exist.
      await post(
        `/weekly-reports/${reports.codingElsewhere}/review`,
        tokens.pedagogy,
      ).expect(404);
      await post(
        `/weekly-reports/${reports.codingElsewhere}/return`,
        tokens.pedagogy,
        { note: 'x' },
      ).expect(404);

      const untouched = await testApp.prisma.weeklyReport.findMany({
        where: { status: { not: 'SUBMITTED' } },
      });
      expect(untouched).toEqual([]);

      await post(
        `/weekly-reports/${reports.general}/review`,
        tokens.pedagogy,
      ).expect(200);
    });

    it('missing reports and the summary follow the same scope', async () => {
      // A second coding assignment and a second robotics one, with no report.
      const { prisma } = testApp;
      const extraCoding = await createAcademicChain(prisma, { branchId });
      const extraRobotics = await createAcademicChain(prisma, { branchId });
      await prisma.course.update({
        where: { id: extraCoding.course.id },
        data: { specializations: [Specialization.CODING] },
      });
      await prisma.course.update({
        where: { id: extraRobotics.course.id },
        data: { specializations: [Specialization.ROBOTICS] },
      });

      const missingFor = async (token: string) =>
        (await get('/weekly-reports/missing', token).expect(200)).body.data
          .map((m: any) => m.group.id)
          .sort();
      expect(await missingFor(tokens.coding)).toEqual([extraCoding.group.id]);
      expect(await missingFor(tokens.robotics)).toEqual([
        extraRobotics.group.id,
      ]);
      expect(await missingFor(tokens.languages)).toEqual([]);
      expect(await missingFor(tokens.pedagogy)).toEqual(
        [extraCoding.group.id, extraRobotics.group.id].sort(),
      );

      const summary = await get(
        '/weekly-reports/summary',
        tokens.coding,
      ).expect(200);
      expect(summary.body).toMatchObject({
        scope: { branchId, specialization: 'CODING' },
        expected: 2,
        submitted: 1,
        missing: 1,
      });
    });

    it('session observations follow the same specialization scope', async () => {
      const seen = async (token: string) =>
        (await get('/observations', token).expect(200)).body.data
          .map((o: any) => o.content)
          .sort();
      expect(await seen(tokens.coding)).toEqual(['coding observation']);
      expect(await seen(tokens.robotics)).toEqual(['robotics observation']);
      expect(await seen(tokens.languages)).toEqual(['languages observation']);
      expect(await seen(tokens.pedagogy)).toEqual(
        [
          'coding observation',
          'general observation',
          'languages observation',
          'robotics observation',
        ].sort(),
      );
    });

    it('a course with no specialization is hidden from specialization managers only — and appears the moment it gets one', async () => {
      const { prisma } = testApp;
      // Nobody loses it: the Pedagogy Manager (and Super Admin, Group 3) still see it…
      expect(await listed(tokens.pedagogy)).toContain(reports.general);
      await get(`/weekly-reports/${reports.general}`, tokens.pedagogy).expect(
        200,
      );
      // …while no specialization manager does.
      for (const role of ['coding', 'robotics', 'languages']) {
        expect(await listed(tokens[role])).not.toContain(reports.general);
        await get(`/weekly-reports/${reports.general}`, tokens[role]).expect(
          404,
        );
      }

      // Super Admin assigns the course to Languages (Programs → edit course).
      await prisma.course.update({
        where: { id: chains.general.course.id },
        data: { specializations: [Specialization.LANGUAGES] },
      });
      try {
        expect(await listed(tokens.languages)).toEqual(
          ids('languages', 'general'),
        );
        await get(
          `/weekly-reports/${reports.general}`,
          tokens.languages,
        ).expect(200);
        // Still denied to the other two, still allowed to the Pedagogy Manager.
        await get(`/weekly-reports/${reports.general}`, tokens.coding).expect(
          404,
        );
        await get(`/weekly-reports/${reports.general}`, tokens.robotics).expect(
          404,
        );
        await get(`/weekly-reports/${reports.general}`, tokens.pedagogy).expect(
          200,
        );
        expect(await listed(tokens.pedagogy)).toEqual(
          ids('coding', 'robotics', 'languages', 'general'),
        );
      } finally {
        await prisma.course.update({
          where: { id: chains.general.course.id },
          data: { specializations: [] },
        });
      }
    });

    it('a course carrying CODING and ROBOTICS is followed by both managers — and still not by Languages', async () => {
      const { prisma } = testApp;
      await prisma.course.update({
        where: { id: chains.general.course.id },
        data: {
          specializations: [Specialization.CODING, Specialization.ROBOTICS],
        },
      });
      try {
        // Weekly reports: in both managers' lists, openable by both, with both specializations shown.
        expect(await listed(tokens.coding)).toEqual(ids('coding', 'general'));
        expect(await listed(tokens.robotics)).toEqual(
          ids('robotics', 'general'),
        );
        for (const role of ['coding', 'robotics']) {
          const res = await get(
            `/weekly-reports/${reports.general}`,
            tokens[role],
          ).expect(200);
          expect(res.body.specializations).toEqual(['CODING', 'ROBOTICS']);
        }
        // Found under either specialization filter, by those allowed to use it.
        expect(await listed(tokens.pedagogy, '?specialization=CODING')).toEqual(
          ids('coding', 'general'),
        );
        expect(
          await listed(tokens.pedagogy, '?specialization=ROBOTICS'),
        ).toEqual(ids('robotics', 'general'));

        // Languages: nothing of it — list, detail, review, PDF.
        expect(await listed(tokens.languages)).toEqual(ids('languages'));
        await get(
          `/weekly-reports/${reports.general}`,
          tokens.languages,
        ).expect(404);
        await get(
          `/weekly-reports/export/pdf?ids=${reports.general}`,
          tokens.languages,
        ).expect(404);

        // Session observations follow the same rule.
        const observed = async (token: string) =>
          (await get('/observations', token).expect(200)).body.data
            .map((o: any) => o.content)
            .sort();
        expect(await observed(tokens.coding)).toEqual(
          ['coding observation', 'general observation'].sort(),
        );
        expect(await observed(tokens.robotics)).toEqual(
          ['general observation', 'robotics observation'].sort(),
        );
        expect(await observed(tokens.languages)).toEqual([
          'languages observation',
        ]);

        // Branch isolation is untouched: the same specialization in another branch stays hidden.
        await get(
          `/weekly-reports/${reports.codingElsewhere}`,
          tokens.coding,
        ).expect(404);
      } finally {
        await prisma.course.update({
          where: { id: chains.general.course.id },
          data: { specializations: [] },
        });
      }
    });

    it('a plain teacher reaches no follow-up route — not even for their own report', async () => {
      for (const path of [
        '/weekly-reports',
        '/weekly-reports/summary',
        '/weekly-reports/missing',
        `/weekly-reports/${reports.coding}`,
        '/weekly-reports/integrations/status',
      ]) {
        await get(path, tokens.teacher).expect(403);
      }
      // They read it where teachers read their own.
      await get(
        `/teachers/me/weekly-reports/${reports.coding}`,
        tokens.teacher,
      ).expect(200);
      await get(
        `/teachers/me/weekly-reports/${reports.robotics}`,
        tokens.teacher,
      ).expect(404);
    });

    it('no manager can change a score, a rank, a role or a credential', async () => {
      for (const role of ['coding', 'robotics', 'languages', 'pedagogy']) {
        await request(server())
          .patch(`/teachers/${chains.coding.teacher.id}/account`)
          .set(...bearer(tokens[role]))
          .send({ score: 99 })
          .expect(403);
        await post(
          `/teachers/${chains.general.teacher.id}/account`,
          tokens[role],
          { email: 'x@daradjat.test', password: 'Hijacked123!' },
        ).expect(403);
        await post('/teacher-ranks', tokens[role], {
          name: 'Fake rank',
        }).expect(403);
        await post('/users', tokens[role], {}).expect(403);
      }
      const teacher = await testApp.prisma.teacher.findUniqueOrThrow({
        where: { id: chains.coding.teacher.id },
        include: { user: true },
      });
      expect(teacher.score).toBeNull();
      expect(teacher.user!.role).toBe('TEACHER');
      expect(await testApp.prisma.teacherRank.count()).toBe(0);
    });
  });

  // ==================================================================
  describe('Group 3 — Super Admin sees everything; ADMIN and anonymous see nothing (2 logins)', () => {
    let testApp: TestApp;
    let tokenSuperAdmin: string;
    let tokenAdmin: string;
    let a: Awaited<ReturnType<typeof createAcademicChain>>;
    let b: Awaited<ReturnType<typeof createAcademicChain>>;
    const reports: string[] = [];

    beforeAll(async () => {
      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);

      a = await createAcademicChain(prisma);
      b = await createAcademicChain(prisma);
      await prisma.course.update({
        where: { id: a.course.id },
        data: { specializations: [Specialization.LANGUAGES] },
      });
      for (const chain of [a, b]) {
        const report = await prisma.weeklyReport.create({
          data: {
            teacherId: chain.teacher.id,
            groupId: chain.group.id,
            subjectId: chain.subject.id,
            weekStart: currentWeekStart(),
            status: 'SUBMITTED',
            firstSubmittedAt: new Date(),
            submittedAt: new Date(),
          },
        });
        reports.push(report.id);
      }

      const { user: superAdmin } = await createSuperAdmin(prisma);
      const { user: admin } = await createAdmin(prisma, a.branch.id);
      tokenSuperAdmin = (await loginAs(app, superAdmin.email, DEFAULT_PASSWORD))
        .accessToken;
      tokenAdmin = (await loginAs(app, admin.email, DEFAULT_PASSWORD))
        .accessToken;
    });

    afterAll(async () => {
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const listed = async (query = '') =>
      (
        await request(server())
          .get(`/weekly-reports${query}`)
          .set(...bearer(tokenSuperAdmin))
          .expect(200)
      ).body.data
        .map((r: any) => r.id)
        .sort();

    it('Super Admin lists the reports of every branch and specialization, and can filter them', async () => {
      expect(await listed()).toEqual([...reports].sort());
      expect(await listed(`?branchId=${b.branch.id}`)).toEqual([reports[1]]);
      expect(await listed('?specialization=LANGUAGES')).toEqual([reports[0]]);
      expect(await listed(`?teacherId=${a.teacher.id}`)).toEqual([reports[0]]);
      expect(await listed('?status=REVIEWED')).toEqual([]);
      expect(await listed('?status=DRAFT')).toEqual([]);
      expect(
        await listed(`?weekStart=${ymd(addDays(currentWeekStart(), -7))}`),
      ).toEqual([]);
      expect(
        await listed(`?submittedFrom=${ymd(addDays(new Date(), -1))}`),
      ).toEqual([...reports].sort());
      expect(
        await listed(`?submittedTo=${ymd(addDays(new Date(), -2))}`),
      ).toEqual([]);
      expect(await listed(`?search=${a.teacher.lastName}`)).toEqual([
        reports[0],
      ]);
    });

    it('Super Admin sets one or several specializations on a course, which are validated', async () => {
      const patch = (body: object) =>
        request(server())
          .patch(`/courses/${b.course.id}`)
          .set(...bearer(tokenSuperAdmin))
          .send(body);

      await patch({ specializations: ['COOKING'] }).expect(400);
      await patch({ specializations: 'ROBOTICS' }).expect(400);
      // The old single-value field no longer exists.
      await patch({ specialization: 'ROBOTICS' }).expect(400);

      const one = await patch({ specializations: ['ROBOTICS'] }).expect(200);
      expect(one.body.specializations).toEqual(['ROBOTICS']);
      expect(one.body.specialization).toBeUndefined();
      expect(await listed('?specialization=ROBOTICS')).toEqual([reports[1]]);

      // Two at once: the report is found under either.
      const two = await patch({
        specializations: ['ROBOTICS', 'CODING', 'ROBOTICS'],
      }).expect(200);
      expect(two.body.specializations).toEqual(['CODING', 'ROBOTICS']);
      expect(await listed('?specialization=ROBOTICS')).toEqual([reports[1]]);
      expect(await listed('?specialization=CODING')).toEqual([reports[1]]);
      expect(await listed('?specialization=LANGUAGES')).toEqual([reports[0]]);

      // Other edits leave the list alone; an empty list clears it.
      const renamed = await patch({ description: 'unchanged list' }).expect(
        200,
      );
      expect(renamed.body.specializations).toEqual(['CODING', 'ROBOTICS']);
      const cleared = await patch({ specializations: [] }).expect(200);
      expect(cleared.body.specializations).toEqual([]);
      expect(await listed('?specialization=CODING')).toEqual([]);

      // An ADMIN cannot.
      await request(server())
        .patch(`/courses/${b.course.id}`)
        .set(...bearer(tokenAdmin))
        .send({ specializations: ['CODING'] })
        .expect(403);
    });

    it('a branch ADMIN and an anonymous caller reach no weekly-report route', async () => {
      const routes: [string, string][] = [
        ['get', '/weekly-reports'],
        ['get', '/weekly-reports/summary'],
        ['get', '/weekly-reports/missing'],
        ['get', `/weekly-reports/${reports[0]}`],
        ['post', `/weekly-reports/${reports[0]}/review`],
        ['post', `/weekly-reports/${reports[0]}/return`],
        ['get', '/weekly-reports/integrations/status'],
        ['post', '/weekly-reports/integrations/email/test'],
        ['get', '/weekly-reports/export/pdf'],
        ['post', '/weekly-reports/integrations/notifications/retry'],
        ['get', '/teachers/me/weekly-reports'],
        ['get', '/teachers/me/weekly-reports/current'],
        ['post', '/teachers/me/weekly-reports'],
      ];
      for (const [method, path] of routes) {
        await (request(server()) as any)
          [method](path)
          .set(...bearer(tokenAdmin))
          .send({ note: 'x' })
          .expect(403);
        await (request(server()) as any)[method](path).expect(401);
      }
      expect(
        await testApp.prisma.weeklyReport.count({
          where: { status: 'SUBMITTED' },
        }),
      ).toBe(2);
    });

    it('a Super Admin has no teacher profile, so writes no weekly report', async () => {
      await request(server())
        .get('/teachers/me/weekly-reports/current')
        .set(...bearer(tokenSuperAdmin))
        .expect(403);
    });
  });

  // ==================================================================
  describe('Group 4 — deadline reminders (no logins)', () => {
    let testApp: TestApp;
    let send: jest.SpyInstance;
    let reminders: WeeklyReportRemindersService;
    let outbox: NotificationsService;
    let done: Awaited<ReturnType<typeof createAcademicChain>>;
    let missing: Awaited<ReturnType<typeof createAcademicChain>>;
    let noEmail: Awaited<ReturnType<typeof createAcademicChain>>;
    let missingEmail: string;
    let superAdminEmail: string;
    let pedagogyEmail: string;

    const weekStart = currentWeekStart();
    let window: ReturnType<typeof weeklyReportWindow>;
    const minutesAfter = (instant: Date, minutes: number) =>
      new Date(instant.getTime() + minutes * 60_000);
    const rows = (type: string) =>
      testApp.prisma.notification.findMany({
        where: { type },
        orderBy: { createdAt: 'asc' },
      });

    beforeAll(async () => {
      // The shipped defaults — nothing about the calendar is configured here: reports are
      // open through the whole of Tuesday, with the reminder on Monday at 09:00.
      for (const key of ENV_KEYS.filter((k) =>
        k.startsWith('WEEKLY_REPORT_'),
      )) {
        delete process.env[key];
      }
      window = weeklyReportWindow(weekStart);

      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);

      const branch = await createBranch(prisma);
      done = await createAcademicChain(prisma, { branchId: branch.id });
      missing = await createAcademicChain(prisma, { branchId: branch.id });
      noEmail = await createAcademicChain(prisma, { branchId: branch.id });
      // A second group for the same teacher: one email must list both.
      const second = await createAcademicChain(prisma, { branchId: branch.id });
      await prisma.teachingAssignment.update({
        where: { id: second.teachingAssignment.id },
        data: { teacherId: missing.teacher.id },
      });
      await prisma.teacher.update({
        where: { id: second.teacher.id },
        data: { isActive: false },
      });
      // An inactive group owes nothing.
      const closed = await createAcademicChain(prisma, { branchId: branch.id });
      await prisma.group.update({
        where: { id: closed.group.id },
        data: { isActive: false },
      });

      await createTeacherAccount(prisma, done.teacher);
      missingEmail = (await createTeacherAccount(prisma, missing.teacher)).user
        .email;
      // noEmail.teacher has neither a login account nor a contact email.
      await prisma.weeklyReport.create({
        data: {
          teacherId: done.teacher.id,
          groupId: done.group.id,
          subjectId: done.subject.id,
          weekStart,
          status: 'SUBMITTED',
          firstSubmittedAt: new Date(),
          submittedAt: new Date(),
        },
      });
      // A draft is not a submission: its author is still reminded.
      await prisma.weeklyReport.create({
        data: {
          teacherId: missing.teacher.id,
          groupId: missing.group.id,
          subjectId: missing.subject.id,
          weekStart,
        },
      });

      superAdminEmail = (await createSuperAdmin(prisma)).user.email;
      const pedagogyTeacher = await createTeacher(prisma, branch.id);
      pedagogyEmail = (
        await createTeacherAccount(prisma, pedagogyTeacher, UserRole.PEDAGOGIES)
      ).user.email;

      reminders = app.get(WeeklyReportRemindersService);
      outbox = app.get(NotificationsService);
      send = jest
        .spyOn(app.get(EmailTransport), 'send')
        .mockResolvedValue(null);
    });

    afterAll(async () => {
      jest.restoreAllMocks();
      await closeTestApp(testApp);
    });

    it('the calendar: open through Tuesday, reminder on Monday 09:00, both in academy time', () => {
      // Week starts Saturday; Africa/Algiers is UTC+1 all year.
      expect(window.timezone).toBe('Africa/Algiers');
      // Tuesday is the last day; the cutoff is the instant it ends (Wednesday 00:00 Algiers).
      expect(ymd(window.deadlineDate)).toBe(ymd(addDays(weekStart, 3)));
      expect(window.deadlineDate.getUTCDay()).toBe(2);
      expect(window.deadline.toISOString()).toBe(
        `${ymd(addDays(weekStart, 3))}T23:00:00.000Z`,
      );
      // Monday 09:00 Algiers — one reminder, and only one.
      expect(window.reminders.map((r) => r.at.toISOString())).toEqual([
        `${ymd(addDays(weekStart, 2))}T08:00:00.000Z`,
      ]);
      expect(addDays(weekStart, 2).getUTCDay()).toBe(1);
      // Wednesday 09:00 Algiers — the overdue reminder.
      expect(window.overdueAt!.toISOString()).toBe(
        `${ymd(addDays(weekStart, 4))}T08:00:00.000Z`,
      );
    });

    it('nothing is queued before the reminder moment', async () => {
      const before = minutesAfter(window.reminders[0].at, -5);
      expect(await reminders.enqueueDue(before)).toBe(0);
      expect(await testApp.prisma.notification.count()).toBe(0);
    });

    it('at the reminder moment only teachers who still owe a report are reminded', async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      expect(await reminders.enqueueDue(at)).toBe(2);

      const queued = await rows('WEEKLY_REPORT_REMINDER');
      // The teacher who submitted is not there; the one with a draft is.
      expect(queued.map((n) => n.recipientEmail).sort()).toEqual(
        [missingEmail, null].sort(),
      );

      const reminder = queued.find((n) => n.recipientEmail === missingEmail)!;
      expect(reminder.status).toBe('PENDING');
      // One email for both of that teacher's groups.
      expect((reminder.data as any).items).toHaveLength(2);

      // No address at all: recorded, with the reason, and never retried.
      const skipped = queued.find((n) => n.recipientEmail === null)!;
      expect(skipped).toMatchObject({
        status: 'SKIPPED',
        lastError: 'Recipient has no email address',
        recipientName: `${noEmail.teacher.firstName} ${noEmail.teacher.lastName}`,
      });
    });

    it('running the scheduler again and again never queues or sends a second reminder', async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      for (let i = 0; i < 3; i += 1) {
        expect(await reminders.enqueueDue(minutesAfter(at, i * 10))).toBe(0);
        await outbox.processPending(25, minutesAfter(at, i * 10));
      }

      expect(await rows('WEEKLY_REPORT_REMINDER')).toHaveLength(2);
      expect(send).toHaveBeenCalledTimes(1);
      const message = send.mock.calls[0][0];
      expect(message.to).toBe(missingEmail);
      expect(message.subject).toContain('تذكير');
      expect(message.html).toContain('dir="rtl"');
      expect(message.html).toContain(missing.group.name);
      // It names the course of each outstanding report and links straight to the report page…
      expect(message.html).toContain(missing.course.name);
      expect(message.html).toContain(
        'https://academy.example/pages/teacher.html#weekly-report',
      );
      expect(message.subject).toContain('23:59');
      // …and says nothing of any report's content.
      expect(message.text).not.toMatch(/previous|quiz/i);
      // Well-formed: the list is not nested inside a paragraph.
      expect(message.html).not.toMatch(/<p[^>]*><ul/);
    });

    it('an address that is not an email address is recorded as skipped, with the reason, and never sent', async () => {
      const { prisma } = testApp;
      await prisma.teacher.update({
        where: { id: noEmail.teacher.id },
        data: { email: 'not an address' },
      });
      await prisma.notification.deleteMany();
      send.mockClear();
      try {
        const at = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(at);
        await outbox.processPending(25, at);

        const row = (await rows('WEEKLY_REPORT_REMINDER')).find(
          (n) => n.recipientEmail === 'not an address',
        )!;
        expect(row).toMatchObject({
          status: 'SKIPPED',
          attempts: 0,
          lastError: 'Recipient email address is not valid: not an address',
        });
        expect(send.mock.calls.map((call) => call[0].to)).toEqual([
          missingEmail,
        ]);
        // Super Admin sees it among the undelivered messages.
        const problems = await outbox.listProblems();
        expect(problems.map((p) => p.lastError)).toContain(
          'Recipient email address is not valid: not an address',
        );
      } finally {
        await prisma.teacher.update({
          where: { id: noEmail.teacher.id },
          data: { email: null },
        });
        await prisma.notification.deleteMany();
        send.mockClear();
      }
    });

    it('with EMAIL_REDIRECT_ALL_TO set, no teacher is emailed: everything goes to the test address', async () => {
      const { prisma, app } = testApp;
      send.mockRestore();
      // The real transport, on the "log" provider: nothing leaves the machine.
      const transport = app.get(EmailTransport);
      process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
      const logged: string[] = [];
      const log = jest
        .spyOn((transport as any).logger, 'log')
        .mockImplementation((line: any) => logged.push(String(line)));
      try {
        const at = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(at);
        await outbox.processPending(25, at);

        expect(logged).toEqual(['[log provider] email to o***@example.com']);
        const [row] = (await rows('WEEKLY_REPORT_REMINDER')).filter(
          (n) => n.status === 'SENT',
        );
        // The outbox still records who it was meant for.
        expect(row.recipientEmail).toBe(missingEmail);
      } finally {
        delete process.env.EMAIL_REDIRECT_ALL_TO;
        log.mockRestore();
        await prisma.notification.deleteMany();
        send = jest.spyOn(transport, 'send').mockResolvedValue(null);
      }
    });

    it('a teacher who submits before a queued reminder is sent is not reminded', async () => {
      const { prisma } = testApp;
      await prisma.notification.deleteMany();
      send.mockClear();

      const at = minutesAfter(window.reminders[0].at, 1);
      expect(await reminders.enqueueDue(at)).toBe(2);

      // Both of the teacher's reports arrive before the worker gets to the email.
      await prisma.weeklyReport.updateMany({
        where: { teacherId: missing.teacher.id },
        data: { status: 'SUBMITTED', firstSubmittedAt: new Date() },
      });
      const second = await prisma.teachingAssignment.findFirstOrThrow({
        where: {
          teacherId: missing.teacher.id,
          groupId: { not: missing.group.id },
        },
      });
      const secondReport = await prisma.weeklyReport.create({
        data: {
          teacherId: missing.teacher.id,
          groupId: second.groupId,
          subjectId: second.subjectId,
          weekStart,
          status: 'SUBMITTED',
          firstSubmittedAt: new Date(),
        },
      });

      await outbox.processPending(25, at);
      expect(send).not.toHaveBeenCalled();
      const reminder = (await rows('WEEKLY_REPORT_REMINDER')).find(
        (n) => n.recipientEmail === missingEmail,
      )!;
      expect(reminder).toMatchObject({
        status: 'SKIPPED',
        lastError: 'The teacher has submitted every report for this week',
      });

      // Back to "one report still missing" for the next test.
      await prisma.weeklyReport.delete({ where: { id: secondReport.id } });
    });

    it('all of Tuesday is still "before the deadline": no overdue reminder, no missing digest', async () => {
      const { prisma } = testApp;
      await prisma.notification.deleteMany();

      // Tuesday 00:00, noon and 23:59 academy time.
      for (const minutesBeforeEnd of [24 * 60, 12 * 60, 1]) {
        await reminders.enqueueDue(
          minutesAfter(window.deadline, -minutesBeforeEnd),
        );
      }

      expect(await rows('WEEKLY_REPORT_OVERDUE')).toEqual([]);
      expect(await rows('WEEKLY_REPORT_MISSING_DIGEST')).toEqual([]);
      // A server that was down on Monday still sends Monday's reminder on Tuesday — once.
      expect(await rows('WEEKLY_REPORT_REMINDER')).toHaveLength(2);
    });

    it('after Tuesday ends: one overdue reminder per teacher, one digest per follower, and no stale "deadline tomorrow"', async () => {
      const { prisma } = testApp;
      await prisma.notification.deleteMany();
      send.mockClear();

      // Between the end of Tuesday and the overdue moment (Wednesday 09:00) nothing is due:
      // Monday's reminder is stale and is not sent late.
      expect(await reminders.enqueueDue(minutesAfter(window.deadline, 5))).toBe(
        0,
      );

      const at = minutesAfter(window.overdueAt!, 1);
      await reminders.enqueueDue(at);
      await reminders.enqueueDue(minutesAfter(at, 30));

      expect(await rows('WEEKLY_REPORT_REMINDER')).toEqual([]);
      const overdue = await rows('WEEKLY_REPORT_OVERDUE');
      expect(overdue.map((n) => n.recipientEmail).sort()).toEqual(
        [missingEmail, null].sort(),
      );
      // The deadline in the email is Tuesday, 23:59.
      expect((overdue[0].data as any).deadlineText).toBe(
        `${ymd(addDays(weekStart, 3))} 23:59`,
      );
      const digests = await rows('WEEKLY_REPORT_MISSING_DIGEST');
      expect(digests.map((n) => n.recipientEmail).sort()).toEqual(
        [superAdminEmail, pedagogyEmail].sort(),
      );
      // Two assignments are missing: the second group, and the teacher with no email.
      expect((digests[0].data as any).items).toHaveLength(2);

      await outbox.processPending(25, at);
      await outbox.processPending(25, minutesAfter(at, 30));
      expect(send.mock.calls.map((call) => call[0].to).sort()).toEqual(
        [missingEmail, superAdminEmail, pedagogyEmail].sort(),
      );
    });

    it('an email that keeps failing is retried with a backoff, then parked as FAILED for Super Admin', async () => {
      const { prisma } = testApp;
      await prisma.notification.deleteMany();
      process.env.EMAIL_MAX_ATTEMPTS = '2';
      send
        .mockReset()
        .mockRejectedValue(new Error('Email provider answered 500'));

      const now = new Date();
      await outbox.enqueue(prisma, [
        {
          type: 'WEEKLY_REPORT_CONFIRMATION',
          dedupeKey: 'retry-test',
          recipientEmail: missingEmail,
          data: { groupName: 'G', subjectName: 'S', weekStart: '2026-01-01' },
        },
      ]);
      // Enqueueing the same key again adds nothing.
      expect(
        await outbox.enqueue(prisma, [
          {
            type: 'WEEKLY_REPORT_CONFIRMATION',
            dedupeKey: 'retry-test',
            recipientEmail: missingEmail,
            data: {},
          },
        ]),
      ).toBe(0);

      await outbox.processPending(25, now);
      let [row] = await rows('WEEKLY_REPORT_CONFIRMATION');
      expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
      // Not due yet: a pass right away does not hammer the provider.
      await outbox.processPending(25, minutesAfter(now, 0.5));
      expect(send).toHaveBeenCalledTimes(1);

      await outbox.processPending(25, minutesAfter(now, 2));
      [row] = await rows('WEEKLY_REPORT_CONFIRMATION');
      expect(row).toMatchObject({
        status: 'FAILED',
        attempts: 2,
        lastError: 'Email provider answered 500',
      });
      await outbox.processPending(25, minutesAfter(now, 600));
      expect(send).toHaveBeenCalledTimes(2);

      // Super Admin's "retry" puts it back; this time the provider answers.
      send.mockReset().mockResolvedValue(null);
      expect(await outbox.retryFailed()).toBe(1);
      await outbox.processPending();
      [row] = await rows('WEEKLY_REPORT_CONFIRMATION');
      expect(row.status).toBe('SENT');
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('with no email provider configured nothing is sent and the reason is recorded', async () => {
      const { prisma } = testApp;
      await prisma.notification.deleteMany();
      send.mockClear();
      process.env.EMAIL_PROVIDER = 'none';
      try {
        await outbox.enqueue(prisma, [
          {
            type: 'WEEKLY_REPORT_CONFIRMATION',
            dedupeKey: 'unconfigured',
            recipientEmail: missingEmail,
            data: {},
          },
        ]);
        await outbox.processPending();

        expect(send).not.toHaveBeenCalled();
        const [row] = await rows('WEEKLY_REPORT_CONFIRMATION');
        expect(row).toMatchObject({
          status: 'SKIPPED',
          lastError: 'Email is not configured: EMAIL_PROVIDER is not set',
        });
      } finally {
        process.env.EMAIL_PROVIDER = 'log';
      }
    });
  });

  // ==================================================================
  describe('Group 5 — the deadline: open through Tuesday, late from Wednesday (2 logins)', () => {
    let testApp: TestApp;
    let tokenTeacher: string;
    let tokenSuperAdmin: string;
    let clock: jest.SpyInstance;
    const groups: { groupId: string; subjectId: string }[] = [];

    const weekStart = currentWeekStart();
    let window: ReturnType<typeof weeklyReportWindow>;
    /** Minutes relative to the end of Tuesday (academy time): negative = still Tuesday or earlier. */
    const fromEndOfTuesday = (minutes: number, ms = 0) =>
      new Date(window.deadline.getTime() + minutes * 60_000 + ms);
    const HOUR = 60;
    const standAt = (instant: Date) => clock.mockReturnValue(instant);

    beforeAll(async () => {
      for (const key of ENV_KEYS.filter((k) =>
        k.startsWith('WEEKLY_REPORT_'),
      )) {
        delete process.env[key];
      }
      window = weeklyReportWindow(weekStart);

      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);

      // One teacher, eight groups: one report per boundary.
      const branch = await createBranch(prisma);
      const first = await createAcademicChain(prisma, { branchId: branch.id });
      groups.push({ groupId: first.group.id, subjectId: first.subject.id });
      for (let i = 0; i < 7; i += 1) {
        const chain = await createAcademicChain(prisma, {
          branchId: branch.id,
        });
        await prisma.teachingAssignment.update({
          where: { id: chain.teachingAssignment.id },
          data: { teacherId: first.teacher.id },
        });
        groups.push({ groupId: chain.group.id, subjectId: chain.subject.id });
      }
      const account = await createTeacherAccount(prisma, first.teacher);
      const { user: superAdmin } = await createSuperAdmin(prisma);
      tokenTeacher = (await loginAs(app, account.user.email, account.password))
        .accessToken;
      tokenSuperAdmin = (await loginAs(app, superAdmin.email, DEFAULT_PASSWORD))
        .accessToken;

      // Only the reporting clock moves; the system clock (and so every token) stays real.
      clock = jest.spyOn(reportClock, 'now');
    });

    afterAll(async () => {
      jest.restoreAllMocks();
      await closeTestApp(testApp);
    });

    const server = () => testApp.app.getHttpServer();
    const mine = '/teachers/me/weekly-reports';
    const submit = (index: number, extra: object = {}) =>
      request(server())
        .post(mine)
        .set(...bearer(tokenTeacher))
        .send({
          ...groups[index],
          weekStart: ymd(weekStart),
          ...previousSession,
          ...nextSession,
          submit: true,
          ...extra,
        });
    const week = async () =>
      (
        await request(server())
          .get(`${mine}/current`)
          .set(...bearer(tokenTeacher))
          .expect(200)
      ).body;

    it('the week announces Tuesday 23:59 as its deadline', async () => {
      standAt(fromEndOfTuesday(-30 * HOUR)); // Monday evening
      const current = await week();
      expect(current.week).toMatchObject({
        weekStart: ymd(weekStart),
        deadlineDate: ymd(addDays(weekStart, 3)),
        deadlineTime: '23:59',
        deadline: window.deadline.toISOString(),
        isPastDeadline: false,
        timezone: 'Africa/Algiers',
      });
      expect(
        new Date(`${current.week.deadlineDate}T00:00:00Z`).getUTCDay(),
      ).toBe(2);
    });

    it.each([
      [0, 'Monday 18:00', -30 * HOUR, 0],
      [1, 'Tuesday 00:00:00', -24 * HOUR, 0],
      [2, 'Tuesday 12:00', -12 * HOUR, 0],
      [3, 'Tuesday 23:59:59.999', 0, -1],
    ])(
      'report %i submitted on %s is on time, and the dashboard still shows the deadline as open',
      async (index, _label, minutes, ms) => {
        standAt(fromEndOfTuesday(minutes, ms));

        expect((await week()).week.isPastDeadline).toBe(false);
        const res = await submit(index).expect(201);
        expect(res.body).toMatchObject({ status: 'SUBMITTED', isLate: false });
      },
    );

    it.each([
      [4, 'Wednesday 00:00:00.000', 0, 0],
      [5, 'Wednesday 10:00', 10 * HOUR, 0],
    ])(
      'report %i submitted on %s is accepted but late, and the dashboard shows the deadline as passed',
      async (index, _label, minutes, ms) => {
        standAt(fromEndOfTuesday(minutes, ms));

        expect((await week()).week.isPastDeadline).toBe(true);
        const res = await submit(index).expect(201);
        expect(res.body).toMatchObject({ status: 'SUBMITTED', isLate: true });
      },
    );

    it('lateness is decided when the report is submitted, not when its draft was started', async () => {
      standAt(fromEndOfTuesday(-2 * HOUR)); // Tuesday 22:00: a draft
      const draft = await submit(6, { submit: false }).expect(201);
      expect(draft.body).toMatchObject({ status: 'DRAFT', isLate: false });

      standAt(fromEndOfTuesday(1)); // Wednesday 00:01: sent
      const sent = await request(server())
        .post(`${mine}/${draft.body.id}/submit`)
        .set(...bearer(tokenTeacher))
        .expect(200);
      expect(sent.body).toMatchObject({ status: 'SUBMITTED', isLate: true });
    });

    it('a report sent on time stays on time when it is corrected and resubmitted after the deadline', async () => {
      const onTime = await testApp.prisma.weeklyReport.findFirstOrThrow({
        where: { groupId: groups[2].groupId },
      });
      await request(server())
        .post(`/weekly-reports/${onTime.id}/return`)
        .set(...bearer(tokenSuperAdmin))
        .send({ note: 'Add the quiz results.' })
        .expect(200);

      standAt(fromEndOfTuesday(30 * HOUR)); // Thursday
      const res = await request(server())
        .post(`${mine}/${onTime.id}/submit`)
        .set(...bearer(tokenTeacher))
        .expect(200);
      expect(res.body).toMatchObject({ status: 'RESUBMITTED', isLate: false });
    });

    it('the follow-up views agree: which reports are late, and what is still missing', async () => {
      const get = (path: string) =>
        request(server())
          .get(path)
          .set(...bearer(tokenSuperAdmin))
          .expect(200);
      const groupIds = (rows: any[]) => rows.map((r) => r.group.id).sort();
      const pick = (...indexes: number[]) =>
        indexes.map((i) => groups[i].groupId).sort();

      // Wednesday morning.
      standAt(fromEndOfTuesday(9 * HOUR));
      expect(
        groupIds((await get('/weekly-reports?late=true')).body.data),
      ).toEqual(pick(4, 5, 6));
      expect(
        groupIds((await get('/weekly-reports?late=false')).body.data),
      ).toEqual(pick(0, 1, 2, 3));

      const summary = (await get('/weekly-reports/summary')).body;
      expect(summary).toMatchObject({
        expected: 8,
        submitted: 7,
        missing: 1,
        late: 3,
      });
      expect(summary.week).toMatchObject({
        isPastDeadline: true,
        deadlineTime: '23:59',
      });

      // The eighth group never got a report: it is missing before and after the deadline alike.
      const missingAfter = (await get('/weekly-reports/missing')).body;
      expect(groupIds(missingAfter.data)).toEqual(pick(7));
      standAt(fromEndOfTuesday(-12 * HOUR));
      const missingBefore = (await get('/weekly-reports/missing')).body;
      expect(groupIds(missingBefore.data)).toEqual(pick(7));
      expect(missingBefore.week.isPastDeadline).toBe(false);
      expect(missingAfter.week.isPastDeadline).toBe(true);
    });

    it('the reminder job reads the same clock: Monday 09:00, then nothing more until Tuesday has ended', async () => {
      const { prisma } = testApp;
      const reminders = testApp.app.get(WeeklyReportRemindersService);
      const types = async () =>
        (await prisma.notification.findMany({ where: { reportId: null } }))
          .map((n) => n.type)
          .sort();

      standAt(new Date(window.reminders[0].at.getTime() - 60_000)); // Monday 08:59
      await reminders.enqueueDue();
      expect(await types()).toEqual([]);

      standAt(window.reminders[0].at); // Monday 09:00 sharp
      await reminders.enqueueDue();
      expect(await types()).toEqual(['WEEKLY_REPORT_REMINDER']);

      // Every pass through Tuesday adds nothing: one reminder, no overdue notice.
      for (const minutes of [-24 * HOUR, -12 * HOUR, -1]) {
        standAt(fromEndOfTuesday(minutes));
        await reminders.enqueueDue();
      }
      expect(await types()).toEqual(['WEEKLY_REPORT_REMINDER']);

      standAt(window.overdueAt!); // Wednesday 09:00
      await reminders.enqueueDue();
      await reminders.enqueueDue();
      expect(await types()).toEqual([
        'WEEKLY_REPORT_MISSING_DIGEST',
        'WEEKLY_REPORT_OVERDUE',
        'WEEKLY_REPORT_REMINDER',
      ]);
    });
  });

  // ==================================================================
  describe('Group 6 — Gmail API delivery through the outbox (no logins)', () => {
    let testApp: TestApp;
    let gmailSend: jest.SpyInstance;
    let reminders: WeeklyReportRemindersService;
    let outbox: NotificationsService;
    let teacherEmail: string;
    const weekStart = currentWeekStart();
    let window: ReturnType<typeof weeklyReportWindow>;
    const minutesAfter = (instant: Date, minutes: number) =>
      new Date(instant.getTime() + minutes * 60_000);
    const GMAIL_KEYS = [
      'EMAIL_PROVIDER',
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'GMAIL_REFRESH_TOKEN',
      'GMAIL_SENDER_EMAIL',
      'EMAIL_REDIRECT_ALL_TO',
      'EMAIL_MAX_ATTEMPTS',
    ];

    /** The message the Gmail API would have received in call `n`: its To header and subject. */
    const delivered = (n: number) => {
      const mime = Buffer.from(
        gmailSend.mock.calls[n][2] as string,
        'base64url',
      ).toString('utf8');
      const header = (name: string) =>
        new RegExp(`^${name}: (.*)$`, 'm').exec(mime)?.[1] ?? null;
      return { to: header('To'), from: header('From'), mime };
    };
    const reminderRow = () =>
      testApp.prisma.notification.findFirstOrThrow({
        where: { type: 'WEEKLY_REPORT_REMINDER', recipientEmail: teacherEmail },
      });

    beforeAll(async () => {
      for (const key of ENV_KEYS.filter((k) =>
        k.startsWith('WEEKLY_REPORT_'),
      )) {
        delete process.env[key];
      }
      window = weeklyReportWindow(weekStart);
      process.env.EMAIL_PROVIDER = 'gmail';
      process.env.GOOGLE_CLIENT_ID = 'fake-client.apps.googleusercontent.com';
      process.env.GOOGLE_CLIENT_SECRET = FAKE_CLIENT_SECRET;
      process.env.GMAIL_REFRESH_TOKEN = FAKE_REFRESH_TOKEN;
      process.env.GMAIL_SENDER_EMAIL = 'academy@gmail.com';
      delete process.env.EMAIL_REDIRECT_ALL_TO;

      testApp = await createTestApp();
      const { prisma, app } = testApp;
      await resetDatabase(prisma);
      const chain = await createAcademicChain(prisma);
      teacherEmail = (await createTeacherAccount(prisma, chain.teacher)).user
        .email;

      reminders = app.get(WeeklyReportRemindersService);
      outbox = app.get(NotificationsService);
      // The Gmail API itself is replaced: nothing can leave the machine.
      gmailSend = jest
        .spyOn(app.get(GmailClient), 'send')
        .mockResolvedValue('gmail-message-1');
    });

    afterAll(async () => {
      jest.restoreAllMocks();
      await closeTestApp(testApp);
      for (const key of GMAIL_KEYS) delete process.env[key];
      process.env.EMAIL_PROVIDER = 'log';
    });

    beforeEach(async () => {
      await testApp.prisma.notification.deleteMany();
      gmailSend.mockReset().mockResolvedValue('gmail-message-1');
      delete process.env.EMAIL_REDIRECT_ALL_TO;
      delete process.env.EMAIL_MAX_ATTEMPTS;
    });

    it("Monday's reminder goes out through Gmail, from the academy account to the teacher's account address", async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      await reminders.enqueueDue(at);
      await outbox.processPending(25, at);

      expect(gmailSend).toHaveBeenCalledTimes(1);
      const [credentials, sender] = gmailSend.mock.calls[0];
      expect(sender).toBe('academy@gmail.com');
      expect(credentials).toMatchObject({ refreshToken: FAKE_REFRESH_TOKEN });
      const email = delivered(0);
      // "Name" <address>: the address of the teacher's account, with their name.
      expect(email.to).toMatch(new RegExp(`^"[^"]+" <${teacherEmail}>$`));
      expect(email.from).toBe('"Daradjat Academy" <academy@gmail.com>');
      expect(email.mime).toContain('Content-Type: text/html; charset="UTF-8"');
      expect(email.mime).toContain('Content-Type: text/plain; charset="UTF-8"');

      expect(await reminderRow()).toMatchObject({
        status: 'SENT',
        attempts: 1,
        providerMessageId: 'gmail-message-1',
      });
    });

    it('in test mode the scheduled reminder — and its retry — go to the test address, never to the teacher', async () => {
      process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
      const at = minutesAfter(window.reminders[0].at, 1);
      await reminders.enqueueDue(at);

      // First attempt: Gmail is briefly unavailable.
      gmailSend.mockRejectedValueOnce(
        new EmailDeliveryError(
          'Gmail is temporarily unavailable (503) — will retry.',
          false,
        ),
      );
      await outbox.processPending(25, at);
      expect(await reminderRow()).toMatchObject({
        status: 'PENDING',
        attempts: 1,
      });

      // The retry, a few minutes later.
      await outbox.processPending(25, minutesAfter(at, 2));
      expect(gmailSend).toHaveBeenCalledTimes(2);
      for (const call of [0, 1]) {
        const email = delivered(call);
        expect(email.to).toBe('owner@example.com');
        expect(email.mime).not.toMatch(
          new RegExp(`^(To|Cc|Bcc): .*${teacherEmail}`, 'm'),
        );
      }
      // The outbox still records who it was meant for; the retry reused the same row.
      expect(await reminderRow()).toMatchObject({
        status: 'SENT',
        attempts: 2,
      });
      expect(await testApp.prisma.notification.count()).toBe(1);
    });

    it('a malformed test address stops delivery instead of falling back to the teachers', async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      await reminders.enqueueDue(at);
      process.env.EMAIL_REDIRECT_ALL_TO = 'owner-at-example';

      await expect(outbox.processPending(25, at)).rejects.toThrow(
        'Invalid EMAIL_REDIRECT_ALL_TO',
      );
      expect(gmailSend).not.toHaveBeenCalled();
      expect(await reminderRow()).toMatchObject({
        status: 'PENDING',
        attempts: 0,
      });
    });

    it('a permanent failure (revoked authorization) is not retried; Super Admin can requeue it once fixed', async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      await reminders.enqueueDue(at);
      gmailSend.mockRejectedValue(
        new EmailDeliveryError(
          'Gmail authorization was revoked or has expired (invalid_grant). Run "npm run gmail:authorize" again with the academy account and replace GMAIL_REFRESH_TOKEN.',
          true,
        ),
      );

      await outbox.processPending(25, at);
      await outbox.processPending(25, minutesAfter(at, 600));
      expect(gmailSend).toHaveBeenCalledTimes(1);
      const row = await reminderRow();
      expect(row).toMatchObject({
        status: 'FAILED',
        attempts: 1,
        nextAttemptAt: null,
      });
      expect(row.lastError).toContain('gmail:authorize');

      // Fixed; the retry button requeues it, and it goes out once.
      gmailSend.mockReset().mockResolvedValue('gmail-message-2');
      expect(await outbox.retryFailed()).toBe(1);
      await outbox.processPending(25, minutesAfter(at, 601));
      expect(gmailSend).toHaveBeenCalledTimes(1);
      expect(await reminderRow()).toMatchObject({
        status: 'SENT',
        providerMessageId: 'gmail-message-2',
      });
    });

    it('temporary failures are retried on the backoff up to EMAIL_MAX_ATTEMPTS, a daily limit waits longer', async () => {
      process.env.EMAIL_MAX_ATTEMPTS = '3';
      const at = minutesAfter(window.reminders[0].at, 1);
      await reminders.enqueueDue(at);
      gmailSend.mockRejectedValue(
        new EmailDeliveryError(
          'The Gmail account reached its daily sending limit — will retry in a few hours.',
          false,
          120,
        ),
      );

      await outbox.processPending(25, at);
      let row = await reminderRow();
      expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
      // Two hours, not one minute.
      expect(row.nextAttemptAt!.getTime() - at.getTime()).toBe(120 * 60_000);

      await outbox.processPending(25, minutesAfter(at, 60)); // not due yet
      expect(gmailSend).toHaveBeenCalledTimes(1);
      await outbox.processPending(25, minutesAfter(at, 121));
      await outbox.processPending(25, minutesAfter(at, 300));
      row = await reminderRow();
      expect(gmailSend).toHaveBeenCalledTimes(3);
      expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });
    });

    it('re-running the scheduler after a send never queues or sends that reminder again', async () => {
      const at = minutesAfter(window.reminders[0].at, 1);
      for (let i = 0; i < 4; i += 1) {
        await reminders.enqueueDue(minutesAfter(at, i * 15));
        await outbox.processPending(25, minutesAfter(at, i * 15));
      }
      expect(gmailSend).toHaveBeenCalledTimes(1);
      expect(await testApp.prisma.notification.count()).toBe(1);
    });

    it('with Gmail selected but not fully configured, nothing is sent and the reason is recorded', async () => {
      delete process.env.GMAIL_REFRESH_TOKEN;
      try {
        const at = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(at);
        await outbox.processPending(25, at);

        expect(gmailSend).not.toHaveBeenCalled();
        expect(await reminderRow()).toMatchObject({
          status: 'SKIPPED',
          lastError: 'Email is not configured: GMAIL_REFRESH_TOKEN is not set',
        });
      } finally {
        process.env.GMAIL_REFRESH_TOKEN = FAKE_REFRESH_TOKEN;
      }
    });

    describe('safety audit — every path to Gmail', () => {
      const TEST_INBOX = 'owner@example.com';
      let integrations: WeeklyReportIntegrationsService;
      /** The header lines Gmail takes recipients from, in call `n`. */
      const addressees = (n: number) =>
        delivered(n)
          .mime.split('\r\n\r\n')[0]
          .split('\r\n')
          .filter((line) => /^(To|Cc|Bcc|Reply-To):/i.test(line));
      const EVENT_TYPES = [
        'WEEKLY_REPORT_SUBMITTED',
        'WEEKLY_REPORT_CONFIRMATION',
        'WEEKLY_REPORT_RETURNED',
        'WEEKLY_REPORT_RETURNED_COPY',
        'WEEKLY_REPORT_REVIEWED',
      ];
      /** Queues the emails a report submission, return or review queues. */
      const enqueueEventEmails = () =>
        outbox.enqueue(
          testApp.prisma,
          EVENT_TYPES.map((type, i) => ({
            type,
            dedupeKey: `audit:${type}`,
            recipientEmail: `person${i}@daradjat.test`,
            recipientName: `Person ${i}`,
            data: {
              recipientName: `Person ${i}`,
              teacherName: 'Karim Haddad',
              groupName: 'Group A',
              subjectName: 'Python',
              weekStart: ymd(weekStart),
              note: 'Please add the homework.',
            },
          })),
        );

      beforeAll(async () => {
        integrations = testApp.app.get(WeeklyReportIntegrationsService);
        // Receives the missing-reports digest after Tuesday.
        await createSuperAdmin(testApp.prisma, {
          email: 'director@daradjat.test',
        });
      });

      it('in test mode every kind of email, on every path — scheduled, queued, retried, the Retry button, the test email — is addressed to the test inbox only', async () => {
        process.env.EMAIL_REDIRECT_ALL_TO = TEST_INBOX;
        const monday = minutesAfter(window.reminders[0].at, 1);
        const wednesday = minutesAfter(window.overdueAt!, 1);

        // Scheduled: Monday's reminder, sent at once.
        await reminders.enqueueDue(monday);
        await outbox.processPending(25, monday);
        // Scheduled: the overdue reminder and the digest; and the workflow's own emails.
        await reminders.enqueueDue(wednesday);
        await enqueueEventEmails();
        // A temporary failure (retried on the backoff), then a permanent one (FAILED)…
        gmailSend.mockRejectedValue(
          new EmailDeliveryError('Gmail is temporarily unavailable.', false),
        );
        await outbox.processPending(25, wednesday);
        gmailSend.mockRejectedValue(
          new EmailDeliveryError('Gmail authorization was revoked.', true),
        );
        await outbox.processPending(25, minutesAfter(wednesday, 2));
        // …then Super Admin's Retry button, and a test email to another address.
        // (Not mockReset: every call so far is checked below.)
        gmailSend.mockResolvedValue('gmail-message-ok');
        expect((await integrations.retryNotifications()).queued).toBe(
          EVENT_TYPES.length + 2,
        );
        await expect(
          integrations.sendTestEmail('someone.else@example.com'),
        ).resolves.toMatchObject({ accepted: true, deliveredTo: TEST_INBOX });

        const rows = await testApp.prisma.notification.findMany();
        const realRecipients = rows.map((row) => row.recipientEmail!);
        expect(realRecipients).toEqual(
          expect.arrayContaining([
            teacherEmail,
            'director@daradjat.test',
            'person0@daradjat.test',
          ]),
        );
        expect(new Set(rows.map((row) => row.type)).size).toBe(
          EVENT_TYPES.length + 3, // + reminder, overdue, digest
        );
        // Nothing failed for good, and every row went out.
        expect(rows.every((row) => row.status === 'SENT')).toBe(true);

        // Gmail saw exactly one addressee in every call — the test inbox.
        const calls = gmailSend.mock.calls.length;
        expect(calls).toBe(1 + 2 * (rows.length - 1) + rows.length - 1 + 1);
        for (let n = 0; n < calls; n += 1) {
          expect(addressees(n)).toEqual([`To: ${TEST_INBOX}`]);
          for (const real of [...realRecipients, 'someone.else@example.com']) {
            expect(delivered(n).to).not.toContain(real);
          }
        }

        // The rows say where the emails really went, and so does the panel.
        expect(
          rows.every(
            (row) =>
              (row.data as { redirectedTo?: string }).redirectedTo ===
              TEST_INBOX,
          ),
        ).toBe(true);
        const status = await integrations.status();
        expect(status.email.redirectAllTo).toBe(TEST_INBOX);
        expect(
          status.email.recent.every((m) => m.redirectedTo === TEST_INBOX),
        ).toBe(true);
      });

      it('a malformed test address blocks every path — outbox, Retry button, test email, worker pass — and the panel says why', async () => {
        const monday = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(monday);
        gmailSend.mockRejectedValue(
          new EmailDeliveryError('Gmail authorization was revoked.', true),
        );
        await outbox.processPending(25, monday); // → FAILED, for the Retry button
        gmailSend.mockReset().mockResolvedValue('must-not-be-used');
        process.env.EMAIL_REDIRECT_ALL_TO = 'owner-at-example';

        await expect(outbox.processPending(25, monday)).rejects.toThrow(
          'Invalid EMAIL_REDIRECT_ALL_TO',
        );
        await expect(integrations.retryNotifications()).rejects.toThrow(
          'Invalid EMAIL_REDIRECT_ALL_TO',
        );
        await expect(
          integrations.sendTestEmail('someone@example.com'),
        ).rejects.toMatchObject({
          status: 400,
          message: expect.stringContaining('Invalid EMAIL_REDIRECT_ALL_TO'),
        });
        // A full background pass (scheduler + outbox) logs the error and sends nothing.
        await testApp.app.get(BackgroundWorkerService).runOnce();
        expect(gmailSend).not.toHaveBeenCalled();

        const status = await integrations.status();
        expect(status.email).toMatchObject({
          configured: false,
          redirectAllTo: null,
          problem: expect.stringContaining('Invalid EMAIL_REDIRECT_ALL_TO'),
        });
        expect(JSON.stringify(status)).not.toMatch(
          /FAKE-CLIENT-SECRET|FAKE-REFRESH-TOKEN/,
        );
      });

      it('concurrent scheduler passes and outbox workers queue and send each reminder exactly once', async () => {
        const other = await createAcademicChain(testApp.prisma);
        const otherEmail = (
          await createTeacherAccount(testApp.prisma, other.teacher)
        ).user.email;
        // A slow Gmail, so that the workers really overlap.
        gmailSend.mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return 'gmail-concurrent';
        });
        const at = minutesAfter(window.reminders[0].at, 1);

        await Promise.all(
          Array.from({ length: 6 }, () => reminders.enqueueDue(at)),
        );
        await Promise.all([
          ...Array.from({ length: 4 }, () => outbox.processPending(25, at)),
          reminders.enqueueDue(at),
          outbox.processPending(25, at),
        ]);

        const rows = await testApp.prisma.notification.findMany({
          where: { type: 'WEEKLY_REPORT_REMINDER' },
        });
        expect(rows.map((row) => row.recipientEmail).sort()).toEqual(
          [teacherEmail, otherEmail].sort(),
        );
        expect(rows.every((r) => r.status === 'SENT' && r.attempts === 1)).toBe(
          true,
        );
        expect(gmailSend).toHaveBeenCalledTimes(2);
        await testApp.prisma.teachingAssignment.deleteMany({
          where: { teacherId: other.teacher.id },
        });
      });

      it('a "before the deadline" reminder still unsent when Tuesday ends is dropped, not sent late — on the backoff or by the Retry button', async () => {
        const monday = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(monday);
        gmailSend.mockRejectedValue(
          new EmailDeliveryError('Daily sending limit.', false, 120),
        );
        await outbox.processPending(25, monday);
        expect(await reminderRow()).toMatchObject({ status: 'PENDING' });

        // Gmail is back, but Tuesday has ended in the meantime.
        gmailSend.mockReset().mockResolvedValue('too-late');
        await outbox.processPending(25, minutesAfter(window.deadline, 1));
        expect(gmailSend).not.toHaveBeenCalled();
        expect(await reminderRow()).toMatchObject({
          status: 'SKIPPED',
          lastError: expect.stringContaining('deadline has passed'),
        });

        // A FAILED one requeued by the Retry button after the deadline: also dropped.
        await testApp.prisma.notification.deleteMany();
        await reminders.enqueueDue(monday);
        gmailSend.mockRejectedValueOnce(
          new EmailDeliveryError('Gmail authorization was revoked.', true),
        );
        await outbox.processPending(25, monday);
        expect(await outbox.retryFailed()).toBe(1);
        await outbox.processPending(25, minutesAfter(window.deadline, 60));
        expect(gmailSend).toHaveBeenCalledTimes(1);
        expect(await reminderRow()).toMatchObject({ status: 'SKIPPED' });
      });

      it('Gmail\'s "Retry after" on a sending limit is honoured: the next attempt waits until then', async () => {
        const at = minutesAfter(window.reminders[0].at, 1);
        await reminders.enqueueDue(at);
        const retryAfter = new Date(Date.now() + 3 * 60 * 60_000);
        gmailSend.mockRejectedValue(
          classifyGmailError(
            Object.assign(new Error('User-rate limit exceeded'), {
              response: {
                status: 429,
                data: {
                  error: {
                    code: 429,
                    message: `User-rate limit exceeded.  Retry after ${retryAfter.toISOString()}`,
                    errors: [{ reason: 'rateLimitExceeded' }],
                  },
                },
              },
            }),
          ),
        );

        await outbox.processPending(25, at);
        const row = await reminderRow();
        expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
        const waitMinutes =
          (row.nextAttemptAt!.getTime() - at.getTime()) / 60_000;
        expect(waitMinutes).toBeGreaterThanOrEqual(179);
        expect(waitMinutes).toBeLessThanOrEqual(181);
        // Not retried before then.
        await outbox.processPending(25, minutesAfter(at, 170));
        expect(gmailSend).toHaveBeenCalledTimes(1);
      });
    });
  });
});
