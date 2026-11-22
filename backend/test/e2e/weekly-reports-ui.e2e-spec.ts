import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  resetRateLimit,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import {
  BrowserPage,
  findChrome,
  HeadlessBrowser,
} from '../helpers/headless-browser';
import {
  createAcademicChain,
  createBranch,
  createSuperAdmin,
  createTeacher,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';
import { Specialization, UserRole } from '../../generated/prisma/client';
import { EmailTransport } from '../../src/notifications/email.transport';
import { BackgroundWorkerService } from '../../src/weekly-reports/background-worker.service';

const chromePath = findChrome();
// A machine without Chrome skips this file instead of failing it (set CHROME_BIN to point at one).
const describeUi = chromePath ? describe : describe.skip;

const CDN_URLS = [
  '*://*.googleapis.com/*',
  '*://*.gstatic.com/*',
  '*://cdnjs.cloudflare.com/*',
  '*://cdn.jsdelivr.net/*',
];
const ENV = {
  // The last minute of the academy week: a report written now is on time.
  WEEKLY_REPORT_DEADLINE_DAY: '5',
  // No scheduled reminders: counted emails must not depend on the weekday of the run.
  WEEKLY_REPORT_REMINDER_DAYS_BEFORE: 'none',
  WEEKLY_REPORT_OVERDUE_REMINDER: 'false',
  // No time: open through the whole of that day.
  WEEKLY_REPORT_DEADLINE_TIME: '',
  EMAIL_PROVIDER: 'log',
  APP_PUBLIC_URL: 'https://academy.example',
  GOOGLE_CLIENT_SECRET: 'FAKE-CLIENT-SECRET-MUST-NEVER-LEAK',
  GMAIL_REFRESH_TOKEN: '1//FAKE-REFRESH-TOKEN-MUST-NEVER-LEAK',
  EMAIL_REDIRECT_ALL_TO: '',
};

/**
 * The weekly-report workflow in a real browser, on the real pages and the real
 * API: a teacher writes and submits a report, Super Admin follows it up, returns
 * it and reviews it, and each manager role sees its own scope. Only the two
 * outbound integration is replaced (EmailTransport.send): no email leaves the machine.
 *
 * Tests build on each other. 4 logins in total.
 */
describeUi('Weekly reports (UI e2e)', () => {
  jest.setTimeout(180_000);

  const savedEnv: Record<string, string | undefined> = {};
  let testApp: TestApp;
  let browser: HeadlessBrowser;
  let send: jest.SpyInstance;
  let baseUrl: string;
  let coding: Awaited<ReturnType<typeof createAcademicChain>>;
  let robotics: Awaited<ReturnType<typeof createAcademicChain>>;
  let teacherPage: BrowserPage;
  let adminPage: BrowserPage;
  const sessions: Record<string, { accessToken: string; user: object }> = {};

  const runWorker = () => testApp.app.get(BackgroundWorkerService).runOnce();
  const report = () =>
    testApp.prisma.weeklyReport.findFirstOrThrow({
      where: { groupId: coding.group.id },
    });

  /** A tab already signed in as that account, the way script_login.js leaves it. */
  const openAs = async (who: string, path: string) => {
    // Each page is a different person on a different machine: not one client's quota.
    resetRateLimit(testApp);
    const page = await browser.newPage();
    await page.blockUrls(CDN_URLS);
    await page.runOnNewDocument(`
      sessionStorage.setItem('daradjat_access_token', ${JSON.stringify(sessions[who].accessToken)});
      sessionStorage.setItem('daradjat_auth_user', ${JSON.stringify(JSON.stringify(sessions[who].user))});
    `);
    await page.goto(`${baseUrl}${path}`);
    return page;
  };

  const el = (id: string) => `document.getElementById('${id}')`;
  const text = (page: BrowserPage, expr: string) =>
    page.evaluate<string>(`${expr}.textContent.replace(/\\s+/g, ' ').trim()`);
  const visible = (page: BrowserPage, expr: string) =>
    page.evaluate<boolean>(
      `(() => { const e = ${expr}; return !!e && e.getClientRects().length > 0; })()`,
    );
  const fill = (page: BrowserPage, fields: Record<string, string>) =>
    page.evaluate(
      `Object.entries(${JSON.stringify(fields)}).forEach(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); })`,
    );
  /** What the page last downloaded / sent to the printer: file name, size and type of the real response. */
  const lastPdf = (page: BrowserPage, kind: 'Pdf' | 'Print' = 'Pdf') =>
    page.evaluate<{ name: string; size: number; type: string } | null>(
      `window.__last${kind} || null`,
    );
  /** Clicks a PDF action and waits for the file the server answered with. */
  const pdfAction = async (
    page: BrowserPage,
    buttonExpr: string,
    kind: 'Pdf' | 'Print' = 'Pdf',
  ) => {
    await page.evaluate(`window.__last${kind} = null; ${buttonExpr}.click()`);
    await page.waitFor(`window.__last${kind} !== null`);
    const file = (await lastPdf(page, kind))!;
    // A real PDF from the API — not a renamed page.
    expect(file.type).toBe('application/pdf');
    expect(file.size).toBeGreaterThan(5000);
    return file;
  };
  const click = (page: BrowserPage, expr: string) =>
    page.evaluate(`${expr}.click()`);

  beforeAll(async () => {
    Object.entries(ENV).forEach(([key, value]) => {
      savedEnv[key] = process.env[key];
      process.env[key] = value;
    });

    testApp = await createTestApp({ serveFrontend: true });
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
    await prisma.group.update({
      where: { id: coding.group.id },
      data: { name: 'Python Beginners' },
    });
    await prisma.group.update({
      where: { id: robotics.group.id },
      data: { name: 'Arduino Juniors' },
    });
    coding.group.name = 'Python Beginners';
    robotics.group.name = 'Arduino Juniors';

    await prisma.observation.create({
      data: {
        teacherId: coding.teacher.id,
        groupId: coding.group.id,
        date: new Date(new Date().toISOString().slice(0, 10)),
        goals: 'Write a for loop alone.',
        content: 'Loops, with a practical exercise.',
        problems: 'Two students absent.',
        progress: 80,
      },
    });

    const accounts: Record<string, { email: string; password: string }> = {};
    const teacher = await createTeacherAccount(prisma, coding.teacher);
    accounts.teacher = {
      email: teacher.user.email,
      password: teacher.password,
    };
    for (const [name, role] of [
      ['codingManager', UserRole.CODING_MANAGER],
      ['roboticsManager', UserRole.ROBOTICS_MANAGER],
    ] as const) {
      const account = await createTeacherAccount(
        prisma,
        await createTeacher(prisma, branch.id),
        role,
      );
      accounts[name] = {
        email: account.user.email,
        password: account.password,
      };
    }
    const { user: superAdmin } = await createSuperAdmin(prisma);
    accounts.superAdmin = {
      email: superAdmin.email,
      password: DEFAULT_PASSWORD,
    };

    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    for (const [name, credentials] of Object.entries(accounts)) {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send(credentials)
        .expect(201);
      sessions[name] = login.body;
    }

    send = jest.spyOn(app.get(EmailTransport), 'send').mockResolvedValue(null);
    browser = await HeadlessBrowser.launch(chromePath!);
  });

  afterAll(async () => {
    await browser?.close();
    jest.restoreAllMocks();
    if (testApp) await closeTestApp(testApp);
    Object.entries(savedEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  // =============================================================== teacher

  it('the teacher dashboard shows that a weekly report is still owed, with the deadline', async () => {
    teacherPage = await openAs('teacher', '/pages/teacher.html');
    await teacherPage.waitFor(
      `${el('weeklyReportBanner')} && ${el('weeklyReportBanner')}.style.display !== 'none'`,
    );

    expect(await visible(teacherPage, el('weeklyReportBanner'))).toBe(true);
    expect(await text(teacherPage, el('weeklyBannerText'))).toMatch(
      /بقي 1 تقرير أسبوعي للإرسال — آخر أجل .* 23:59/,
    );
    expect(
      await visible(
        teacherPage,
        `document.querySelector('.nav-item[data-page="weekly-report"]')`,
      ),
    ).toBe(true);
    // A plain teacher has no follow-up entry.
    expect(
      await visible(
        teacherPage,
        `document.querySelector('.nav-item[data-page="reports-monitor"]')`,
      ),
    ).toBe(false);
  });

  it('the weekly report page lists the group to report on, from the real assignments', async () => {
    await click(
      teacherPage,
      `document.querySelector('.nav-item[data-page="weekly-report"]')`,
    );
    await teacherPage.waitFor(
      `document.querySelector('.weekly-item') !== null`,
    );

    expect(
      await teacherPage.evaluate(
        `Array.from(document.querySelectorAll('.weekly-item')).map(i => i.dataset.weeklyGroup)`,
      ),
    ).toEqual([coding.group.id]);
    expect(
      await text(teacherPage, `document.querySelector('.weekly-item')`),
    ).toContain('Python Beginners');
    expect(
      await text(teacherPage, `document.querySelector('.weekly-item')`),
    ).toContain('لم يُكتب بعد');
    expect(await text(teacherPage, el('weeklyCounts'))).toBe('أُرسل 0 / 1');
  });

  it('the form has both halves, and an incomplete submission is refused next to the fields', async () => {
    await click(teacherPage, `document.querySelector('.weekly-open')`);
    await teacherPage.waitFor(
      `${el('weeklyFormPanel')}.style.display !== 'none'`,
    );

    expect(await text(teacherPage, el('wkPrevHeading'))).toBe('الحصة السابقة');
    expect(await text(teacherPage, el('wkNextHeading'))).toBe('الحصة القادمة');
    for (const id of [
      'wkPrevDate',
      'wkPrevContent',
      'wkPrevGoals',
      'wkPrevProgress',
      'wkPrevProblems',
      'wkPrevNotes',
      'wkNextDate',
      'wkNextContent',
      'wkNextGoals',
      'wkNextMaterials',
    ]) {
      expect(await visible(teacherPage, el(id))).toBe(true);
    }

    await fill(teacherPage, { wkPrevContent: 'Loops and conditions.' });
    await click(teacherPage, el('wkSubmitBtn'));

    const errors = await teacherPage.evaluate<string[]>(
      `Array.from(document.querySelectorAll('#weeklyForm .field-error')).filter(e => e.textContent).map(e => e.closest('.field').querySelector('input, textarea').id)`,
    );
    expect(errors.sort()).toEqual(
      ['wkNextContent', 'wkNextGoals', 'wkPrevDate', 'wkPrevGoals'].sort(),
    );
    expect(await testApp.prisma.weeklyReport.count()).toBe(0);
  });

  it('a draft can be saved and is kept, without reaching reviewers', async () => {
    await click(teacherPage, el('wkDraftBtn'));
    await teacherPage.waitFor(
      `document.querySelector('.weekly-item .report-chip') && document.querySelector('.weekly-item .report-chip').textContent === 'مسودة'`,
    );

    expect(await report()).toMatchObject({
      status: 'DRAFT',
      teacherId: coding.teacher.id,
      previousContent: 'Loops and conditions.',
    });
    expect(await testApp.prisma.notification.count()).toBe(0);
  });

  it('the teacher completes and submits the report, and sees the confirmation', async () => {
    const day = new Date().toISOString().slice(0, 10);
    await fill(teacherPage, {
      wkPrevDate: day,
      wkPrevGoals: 'Write a for loop alone.',
      wkPrevProgress: '85',
      wkPrevProblems: 'Two students absent.',
      wkNextDate: day,
      wkNextContent: 'Functions and parameters.',
      wkNextGoals: 'Split a program into functions.',
      wkNextMaterials: 'Worksheet 4.',
    });
    await click(teacherPage, el('wkSubmitBtn'));
    await teacherPage.waitFor(
      `${el('weeklyConfirmation')}.style.display !== 'none'`,
    );

    expect(await text(teacherPage, el('weeklyConfirmation'))).toContain(
      'تم إرسال تقرير Python Beginners',
    );
    await teacherPage.waitFor(
      `${el('weeklyCounts')}.textContent.replace(/\\s+/g, ' ').trim() === 'أُرسل 1 / 1'`,
    );
    expect(
      await text(
        teacherPage,
        `document.querySelector('.weekly-item .report-chip')`,
      ),
    ).toBe('مُرسَل');
    // It is in the history, and the dashboard no longer says a report is owed.
    expect(await text(teacherPage, el('weeklyHistoryCount'))).toBe('1');
    expect(await text(teacherPage, el('weeklyBannerText'))).toBe(
      'أرسلت كل تقاريرك الأسبوعية لهذا الأسبوع.',
    );

    expect(await report()).toMatchObject({
      status: 'SUBMITTED',
      isLate: false,
      previousContent: 'Loops and conditions.',
      previousProgress: 85,
      nextContent: 'Functions and parameters.',
      nextGoals: 'Split a program into functions.',
    });

    // The background worker then delivers the emails.
    await runWorker();
    expect(send).toHaveBeenCalledTimes(2); // Super Admin + the teacher's confirmation
  });

  it('a submitted report opens read-only for its author', async () => {
    await click(teacherPage, `document.querySelector('.weekly-open')`);
    await teacherPage.waitFor(
      `${el('weeklyFormPanel')}.style.display !== 'none'`,
    );

    expect(await teacherPage.evaluate(`${el('wkPrevContent')}.disabled`)).toBe(
      true,
    );
    expect(await visible(teacherPage, el('wkSubmitBtn'))).toBe(false);
    expect(await text(teacherPage, el('weeklyFormHistory'))).toContain('أُرسل');
  });

  it('the teacher downloads and prints their own report, observation and group progress as PDF', async () => {
    // The open (read-only) report has both labelled actions.
    const reportBar = `document.querySelector('#weeklyFormPdf')`;
    expect(
      await text(teacherPage, `${reportBar}.querySelector('.pdf-download')`),
    ).toBe('تحميل PDF');
    expect(
      await text(teacherPage, `${reportBar}.querySelector('.pdf-print')`),
    ).toBe('طباعة');

    const downloaded = await pdfAction(
      teacherPage,
      `${reportBar}.querySelector('.pdf-download')`,
    );
    expect(downloaded.name).toMatch(
      /^weekly-report-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.pdf$/,
    );
    const printed = await pdfAction(
      teacherPage,
      `${reportBar}.querySelector('.pdf-print')`,
      'Print',
    );
    expect(printed.name).toBe(downloaded.name);
    // Printing loads that same file into the hidden print frame.
    expect(
      await teacherPage.evaluate<string>(
        `${el('pdfPrintFrame')}.src.slice(0, 5)`,
      ),
    ).toBe('blob:');
    // …and the history row offers the same.
    expect(
      await visible(
        teacherPage,
        `document.querySelector('#weeklyHistory .pdf-download')`,
      ),
    ).toBe(true);

    // Session observation.
    await teacherPage.evaluate(`navigate('observations')`);
    await teacherPage.waitFor(
      `document.querySelector('#observationList .pdf-download') !== null`,
    );
    const observation = await pdfAction(
      teacherPage,
      `document.querySelector('#observationList .pdf-download')`,
    );
    expect(observation.name).toMatch(
      /^observation-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.pdf$/,
    );
    await pdfAction(
      teacherPage,
      `document.querySelector('#observationList .pdf-print')`,
      'Print',
    );

    // Group progress record, from the group card.
    await teacherPage.evaluate(`navigate('groups')`);
    await teacherPage.waitFor(
      `document.querySelector('#groupsGrid .group-pdf .pdf-download') !== null`,
    );
    expect(
      await text(
        teacherPage,
        `document.querySelector('#groupsGrid .group-pdf')`,
      ),
    ).toContain('سجل تقدم المجموعة');
    const progress = await pdfAction(
      teacherPage,
      `document.querySelector('#groupsGrid .group-pdf .pdf-download')`,
    );
    expect(progress.name).toMatch(/^group-progress-[0-9a-f]{8}\.pdf$/);
    await pdfAction(
      teacherPage,
      `document.querySelector('#groupsGrid .group-pdf .pdf-print')`,
      'Print',
    );

    await teacherPage.evaluate(`navigate('weekly-report')`);
  });

  // =============================================================== Super Admin

  it('Super Admin opens Weekly reports from the menu and sees the report and its counts', async () => {
    adminPage = await openAs('superAdmin', '/pages/super_admin.html');
    await adminPage.waitFor(
      `typeof navigateTo === 'function' && db.teachers.length === 4`,
    );
    await click(
      adminPage,
      `document.querySelector('.navitem[data-page="reports"]')`,
    );
    await adminPage.waitFor(
      `document.querySelector('#wrTableBody tr[data-report-id]') !== null`,
    );

    const stat = (name: string) =>
      text(
        adminPage,
        `document.querySelector('[data-report-stat="${name}"] .report-stat-num')`,
      );
    expect(await stat('expected')).toBe('2');
    expect(await stat('submitted')).toBe('1');
    expect(await stat('missing')).toBe('1');
    expect(await stat('awaiting')).toBe('1');

    const row = `document.querySelector('#wrTableBody tr[data-report-id]')`;
    expect(await text(adminPage, row)).toContain('Python Beginners');
    expect(await text(adminPage, row)).toContain('البرمجة');
    expect(await text(adminPage, row)).toContain('مُرسَل');
    // Nothing of the removed integration is left on the page.
    expect(
      await adminPage.evaluate<string>(`document.body.innerText`),
    ).not.toMatch(/google|sheets/i);
    // Every filter the page offers is there.
    for (const id of [
      'wrSearch',
      'wrTeacher',
      'wrGroup',
      'wrBranch',
      'wrSpecialization',
      'wrStatus',
      'wrLate',
      'wrFrom',
      'wrTo',
      'wrAllWeeks',
    ]) {
      expect(await visible(adminPage, el(id))).toBe(true);
    }
  });

  it('filters query the API: another specialization hides the report, its own shows it', async () => {
    const choose = async (id: string, value: string, expectRows: number) => {
      await adminPage.evaluate(
        `(() => { const s = ${el(id)}; s.value = '${value}'; s.dispatchEvent(new Event('change')); })()`,
      );
      await adminPage.waitFor(
        `document.querySelectorAll('#wrTableBody tr[data-report-id]').length === ${expectRows} && document.querySelector('#wrTableBody tr') !== null`,
      );
    };
    await choose('wrSpecialization', 'ROBOTICS', 0);
    await choose('wrSpecialization', 'CODING', 1);
    await choose('wrStatus', 'REVIEWED', 0);
    await choose('wrStatus', '', 1);
    await choose('wrSpecialization', '', 1);
  });

  it('the missing tab names the teacher who has not submitted', async () => {
    await click(
      adminPage,
      `document.querySelector('[data-report-tab="missing"]')`,
    );
    await adminPage.waitFor(
      `document.querySelector('#wrMissingBody tr[data-missing-group]') !== null`,
    );

    expect(
      await adminPage.evaluate(
        `Array.from(document.querySelectorAll('#wrMissingBody tr[data-missing-group]')).map(r => r.dataset.missingGroup)`,
      ),
    ).toEqual([robotics.group.id]);
    const row = await text(
      adminPage,
      `document.querySelector('#wrMissingBody tr')`,
    );
    expect(row).toContain('Arduino Juniors');
    // That teacher has no email address at all: the page says no reminder can reach them.
    expect(row).toContain('بلا بريد');
  });

  it('Super Admin reads both halves of the report and must give a note to return it', async () => {
    await click(
      adminPage,
      `document.querySelector('[data-report-tab="reports"]')`,
    );
    await adminPage.waitFor(
      `document.querySelector('.btn-open-report') !== null`,
    );
    await click(adminPage, `document.querySelector('.btn-open-report')`);
    await adminPage.waitFor(
      `${el('weeklyReportModal')}.classList.contains('active')`,
    );

    const body = await text(adminPage, el('weeklyReportBody'));
    expect(body).toContain('الحصة السابقة');
    expect(body).toContain('Loops and conditions.');
    expect(body).toContain('85%');
    expect(body).toContain('Two students absent.');
    expect(body).toContain('الحصة القادمة');
    expect(body).toContain('Functions and parameters.');
    expect(body).toContain('Worksheet 4.');

    await click(adminPage, el('wrReturnBtn'));
    expect(
      await adminPage.evaluate<string>(
        `${el('wrNote')}.closest('.form-group').querySelector('.field-error.active').textContent`,
      ),
    ).not.toBe('');
    expect((await report()).status).toBe('SUBMITTED');
  });

  it('Super Admin downloads and prints the open report, and a ticked selection, as PDF', async () => {
    const actions = `document.querySelector('#weeklyReportPdf')`;
    expect(
      await text(adminPage, `${actions}.querySelector('.btn-pdf-download')`),
    ).toBe('تحميل PDF');
    expect(
      await text(adminPage, `${actions}.querySelector('.btn-pdf-print')`),
    ).toBe('طباعة');
    const downloaded = await pdfAction(
      adminPage,
      `${actions}.querySelector('.btn-pdf-download')`,
    );
    expect(downloaded.name).toMatch(
      /^weekly-report-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.pdf$/,
    );
    const printed = await pdfAction(
      adminPage,
      `${actions}.querySelector('.btn-pdf-print')`,
      'Print',
    );
    expect(printed.name).toBe(downloaded.name);

    // In the list nothing is exported until a report is ticked.
    expect(
      await adminPage.evaluate(`document.querySelector('.wr-bulk')`),
    ).toBeNull();
    expect(await text(adminPage, el('wrSelectionCount'))).toContain(
      'حدّد تقريراً',
    );
    await adminPage.evaluate(
      `(() => { const box = document.querySelector('.wr-select'); box.checked = true; box.dispatchEvent(new Event('change')); })()`,
    );
    expect(await text(adminPage, el('wrSelectionCount'))).toBe('المحدَّد: 1');
    const selection = await pdfAction(
      adminPage,
      `document.querySelector('.btn-pdf-download.wr-bulk')`,
    );
    expect(selection.name).toBe(downloaded.name);
    await pdfAction(
      adminPage,
      `document.querySelector('.btn-pdf-print.wr-bulk')`,
      'Print',
    );
    await adminPage.evaluate(`toggleAllReports(false)`);
  });

  it('returning the report notifies the teacher', async () => {
    send.mockClear();
    await fill(adminPage, { wrNote: 'Please add the quiz results.' });
    await click(adminPage, el('wrReturnBtn'));
    await adminPage.waitFor(
      `${el('weeklyReportReview')}.style.display === 'none'`,
    );

    expect(await text(adminPage, el('weeklyReportBody'))).toContain(
      'أُعيد للتصحيح',
    );
    expect(await report()).toMatchObject({
      status: 'RETURNED',
      reviewNote: 'Please add the quiz results.',
    });

    await runWorker();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].subject).toContain('يحتاج إلى تصحيح');
    await click(
      adminPage,
      `document.querySelector('#weeklyReportModal .btn-cancel')`,
    );
  });

  it('the teacher sees the return and its reason, corrects the report and resubmits it', async () => {
    await teacherPage.evaluate(`navigate('dashboard')`);
    await teacherPage.evaluate(`reloadWeekly()`);
    await teacherPage.waitFor(
      `${el('weeklyBannerText')}.textContent.includes('أُعيد للتصحيح')`,
    );

    await teacherPage.evaluate(`navigate('weekly-report')`);
    await teacherPage.waitFor(
      `document.querySelector('.weekly-item .weekly-note') !== null`,
    );
    expect(
      await text(teacherPage, `document.querySelector('.weekly-item')`),
    ).toContain('Please add the quiz results.');

    await click(teacherPage, `document.querySelector('.weekly-open')`);
    await teacherPage.waitFor(
      `${el('weeklyFormPanel')}.style.display !== 'none' && !${el('wkPrevContent')}.disabled`,
    );
    expect(await text(teacherPage, el('wkSubmitBtn'))).toBe(
      'إعادة إرسال التقرير',
    );
    await fill(teacherPage, {
      wkPrevContent: 'Loops and conditions. Quiz: 14/20.',
    });
    await click(teacherPage, el('wkSubmitBtn'));
    await teacherPage.waitFor(
      `document.querySelector('.weekly-item .report-chip') && document.querySelector('.weekly-item .report-chip').textContent === 'أُعيد إرساله'`,
    );

    expect(await report()).toMatchObject({
      status: 'RESUBMITTED',
      previousContent: 'Loops and conditions. Quiz: 14/20.',
    });
    // The version that was returned is still in the history.
    const events = await testApp.prisma.weeklyReportEvent.findMany({
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.type)).toEqual([
      'SUBMITTED',
      'RETURNED',
      'RESUBMITTED',
    ]);
    expect((events[0].snapshot as any).previousContent).toBe(
      'Loops and conditions.',
    );
  });

  it('Super Admin marks the resubmitted report as reviewed', async () => {
    await adminPage.evaluate(`refreshReports()`);
    await adminPage.waitFor(
      `document.querySelector('#wrTableBody tr[data-report-id]') && document.querySelector('#wrTableBody tr[data-report-id]').textContent.includes('أُعيد إرساله')`,
    );
    await click(adminPage, `document.querySelector('.btn-open-report')`);
    await adminPage.waitFor(
      `${el('weeklyReportModal')}.classList.contains('active') && ${el('weeklyReportBody')}.textContent.includes('Quiz: 14/20')`,
    );
    await click(adminPage, el('wrReviewBtn'));
    await adminPage.waitFor(
      `${el('weeklyReportReview')}.style.display === 'none'`,
    );

    expect((await report()).status).toBe('REVIEWED');
    await adminPage.waitFor(
      `document.querySelector('#wrTableBody tr[data-report-id]').textContent.includes('تمت مراجعته')`,
    );
    await click(
      adminPage,
      `document.querySelector('#weeklyReportModal .btn-cancel')`,
    );
  });

  it('the integrations tab is about email only: status, a test send, the delivery log — and no secret', async () => {
    await runWorker();
    await click(
      adminPage,
      `document.querySelector('[data-report-tab="integrations"]')`,
    );
    await adminPage.waitFor(`${el('wrEmailCard')} !== null`);

    const card = await text(adminPage, el('wrEmailCard'));
    expect(card).toContain('مُهيّأ');
    expect(card).toContain('https://academy.example');
    // The messages sent so far are listed for looking up at the provider.
    expect(card).toContain('WEEKLY_REPORT_SUBMITTED');
    expect(await adminPage.evaluate(`${el('wrRedirectNotice')}`)).toBeNull();
    // No Google Sheets card, control or wording anywhere.
    expect(await adminPage.evaluate(`${el('wrSheetsCard')}`)).toBeNull();
    const pageText = await adminPage.evaluate<string>(
      `document.body.innerText`,
    );
    expect(pageText).not.toMatch(/google sheets|spreadsheet/i);
    expect(pageText).not.toContain(ENV.GOOGLE_CLIENT_SECRET);
    expect(pageText).not.toContain(ENV.GMAIL_REFRESH_TOKEN);

    // A malformed address is refused at the field, and nothing is sent.
    send.mockClear();
    await fill(adminPage, { wrTestEmail: 'not-an-address' });
    await click(adminPage, el('wrTestEmailBtn'));
    expect(
      await adminPage.evaluate<string>(
        `${el('wrTestEmail')}.closest('.form-group').querySelector('.field-error.active').textContent`,
      ),
    ).not.toBe('');
    expect(send).not.toHaveBeenCalled();

    // A test email goes to the address typed — and to nobody else.
    send.mockResolvedValueOnce('provider-message-42');
    await fill(adminPage, { wrTestEmail: 'owner@example.com' });
    await click(adminPage, el('wrTestEmailBtn'));
    await adminPage.waitFor(
      `${el('wrTestEmailResult')}.textContent.length > 0`,
    );
    const result = await text(adminPage, el('wrTestEmailResult'));
    expect(result).toContain('owner@example.com');
    expect(result).toContain('provider-message-42');
    expect(send.mock.calls.map((call) => call[0].to)).toEqual([
      'owner@example.com',
    ]);

    // When the provider refuses, its own reason is shown.
    send.mockRejectedValueOnce(
      new Error(
        'GMAIL_REFRESH_TOKEN belongs to other@gmail.com, but GMAIL_SENDER_EMAIL is academy@gmail.com.',
      ),
    );
    await adminPage.evaluate(`${el('wrTestEmailResult')}.textContent = ''`);
    await click(adminPage, el('wrTestEmailBtn'));
    await adminPage.waitFor(
      `${el('wrTestEmailResult')}.textContent.length > 0`,
    );
    expect(await text(adminPage, el('wrTestEmailResult'))).toContain(
      'GMAIL_SENDER_EMAIL is academy@gmail.com',
    );
  });

  it('the Super Admin page follows the language switch', async () => {
    await click(adminPage, el('langToggle'));
    await adminPage.waitFor(
      `document.documentElement.dir === 'ltr' && ${el('wrEmailCard')} !== null`,
    );

    expect(await text(adminPage, el('navReportsText'))).toBe('Weekly reports');
    expect(
      await text(
        adminPage,
        `document.querySelector('[data-report-tab="missing"]')`,
      ),
    ).toBe('Missing reports');
    expect(
      await text(
        adminPage,
        `document.querySelector('[data-report-tab="integrations"]')`,
      ),
    ).toBe('Email & calendar');
    expect(await text(adminPage, el('wrEmailCard'))).toContain('Configured');
  });

  // =============================================================== managers

  it('the coding manager follows the coding report in the teacher platform, read-only', async () => {
    const page = await openAs('codingManager', '/pages/teacher.html');
    // Wait for the page to know who is signed in: the follow-up entry only works then.
    await page.waitFor(
      `typeof state === 'object' && state.canMonitor === true`,
    );
    await click(
      page,
      `document.querySelector('.nav-item[data-page="reports-monitor"]')`,
    );
    await page.waitFor(
      `document.querySelector('#monitorTable tr[data-monitor-report]') !== null`,
    );

    expect(await text(page, el('monitorScope'))).toBe('تخصص: البرمجة');
    expect(
      await page.evaluate(
        `Array.from(document.querySelectorAll('#monitorTable tr[data-monitor-report]')).length`,
      ),
    ).toBe(1);
    const table = await text(page, el('monitorTable'));
    expect(table).toContain('Python Beginners');
    expect(table).toContain('Functions and parameters.');
    expect(table).not.toContain('Arduino Juniors');
    // Follow-up only: no review controls, and nothing of robotics among the missing.
    expect(
      await page.evaluate(`document.querySelector('.monitor-review')`),
    ).toBeNull();
    expect(await text(page, el('monitorMissing'))).not.toContain(
      'Arduino Juniors',
    );

    // The manager can download and print what they are allowed to read…
    const reportPdf = await pdfAction(
      page,
      `document.querySelector('#monitorTable [data-pdf-kind="weekly-report"] .pdf-download')`,
    );
    expect(reportPdf.name).toMatch(/^weekly-report-.*\.pdf$/);
    await pdfAction(
      page,
      `document.querySelector('#monitorTable [data-pdf-kind="weekly-report"] .pdf-print')`,
      'Print',
    );
    // …including session observations and the group's progress record.
    await page.evaluate(`navigate('all-observations')`);
    await page.waitFor(
      `document.querySelector('#managerObservationTable [data-pdf-kind="observation"] .pdf-download') !== null`,
    );
    expect(await text(page, el('managerObservationTable'))).not.toContain(
      'Arduino Juniors',
    );
    const observationPdf = await pdfAction(
      page,
      `document.querySelector('#managerObservationTable [data-pdf-kind="observation"] .pdf-download')`,
    );
    expect(observationPdf.name).toMatch(/^observation-.*\.pdf$/);
    const progressPdf = await pdfAction(
      page,
      `document.querySelector('#managerObservationTable [data-pdf-kind="group-progress"] .pdf-download')`,
    );
    expect(progressPdf.name).toMatch(/^group-progress-[0-9a-f]{8}\.pdf$/);
    await page.evaluate(`navigate('reports-monitor')`);
    await page.waitFor(
      `document.querySelector('#monitorTable tr[data-monitor-report]') !== null`,
    );

    // English, left-to-right.
    await page.evaluate(`toggleLanguage()`);
    expect(await page.evaluate(`document.documentElement.dir`)).toBe('ltr');
    expect(await text(page, el('monitorTitle'))).toBe(
      'Weekly reports follow-up',
    );
    expect(await text(page, el('monitorScope'))).toBe('Specialization: Coding');
  });

  it('the robotics manager sees no coding report — only the robotics one that is missing', async () => {
    const page = await openAs('roboticsManager', '/pages/teacher.html');
    // Wait for the page to know who is signed in: the follow-up entry only works then.
    await page.waitFor(
      `typeof state === 'object' && state.canMonitor === true`,
    );
    await click(
      page,
      `document.querySelector('.nav-item[data-page="reports-monitor"]')`,
    );
    await page.waitFor(
      `document.querySelector('#monitorMissing [data-monitor-missing]') !== null`,
    );

    expect(await text(page, el('monitorScope'))).toBe('تخصص: الروبوتيك');
    expect(
      await page.evaluate(
        `document.querySelectorAll('#monitorTable tr[data-monitor-report]').length`,
      ),
    ).toBe(0);
    expect(await text(page, el('monitorTable'))).not.toContain(
      'Python Beginners',
    );
    expect(await text(page, el('monitorMissing'))).toContain('Arduino Juniors');
  });
});
