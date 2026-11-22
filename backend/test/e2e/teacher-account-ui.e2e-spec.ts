import * as bcrypt from 'bcrypt';
import * as request from 'supertest';

import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import {
  BrowserPage,
  findChrome,
  HeadlessBrowser,
} from '../helpers/headless-browser';
import {
  createBranch,
  createSuperAdmin,
  createTeacher,
  createTeacherAccount,
  DEFAULT_PASSWORD,
} from '../factories';

const chromePath = findChrome();
// A machine without Chrome skips this file instead of failing it (set CHROME_BIN to point at one).
const describeUi = chromePath ? describe : describe.skip;

const TAKEN_EMAIL = 'taken.teacher@daradjat.test';
const NEW_EMAIL = 'ui.teacher@daradjat.test';
const NEW_PASSWORD = 'UiCreated123!';
// Fonts, icons and the barcode library come from CDNs; the pages must work without them.
const CDN_URLS = [
  '*://*.googleapis.com/*',
  '*://*.gstatic.com/*',
  '*://cdnjs.cloudflare.com/*',
  '*://cdn.jsdelivr.net/*',
];

type ApiCall = { url: string; method: string; body: any };

/**
 * The Super Admin teacher tools — "Create Teacher Account" and "Evaluate Teacher" — driven in a
 * real browser against the real app: public/pages/super_admin.html is served by the same Nest app,
 * on the test database, and every request the page makes hits the real API. Nothing is mocked.
 *
 * Tests build on each other (create, then manage, then evaluate, then sign in). 2 logins in total.
 */
describeUi('Super Admin teacher tools (UI e2e)', () => {
  jest.setTimeout(120_000);

  let testApp: TestApp;
  let browser: HeadlessBrowser;
  let page: BrowserPage;
  let baseUrl: string;
  let saraId: string; // no account — gets one through the UI
  let karimId: string; // already has an account
  let linaId: string; // never gets an account — evaluated without one
  let rankId: string;

  beforeAll(async () => {
    testApp = await createTestApp({ serveFrontend: true });
    const { prisma, app } = testApp;
    await resetDatabase(prisma);

    const branch = await createBranch(prisma);
    const sara = await createTeacher(prisma, branch.id, {
      firstName: 'Sara',
      lastName: 'Benali',
    });
    const karim = await createTeacher(prisma, branch.id, {
      firstName: 'Karim',
      lastName: 'Haddad',
    });
    const lina = await createTeacher(prisma, branch.id, {
      firstName: 'Lina',
      lastName: 'Mansouri',
    });
    [saraId, karimId, linaId] = [sara.id, karim.id, lina.id];
    await createTeacherAccount(prisma, karim, 'TEACHER', {
      email: TAKEN_EMAIL,
    });
    rankId = (await prisma.teacherRank.create({ data: { name: 'Senior' } })).id;
    await prisma.teacherRank.create({
      data: { name: 'Retired rank', isActive: false },
    });
    const { user: superAdmin } = await createSuperAdmin(prisma);

    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: superAdmin.email, password: DEFAULT_PASSWORD })
      .expect(201);

    browser = await HeadlessBrowser.launch(chromePath!);
    page = await browser.newPage();
    await page.blockUrls(CDN_URLS);
    // What script_login.js stores after a successful login, plus a log of the page's API calls.
    await page.runOnNewDocument(`
      sessionStorage.setItem('daradjat_access_token', ${JSON.stringify(login.body.accessToken)});
      sessionStorage.setItem('daradjat_auth_user', ${JSON.stringify(JSON.stringify(login.body.user))});
      window.__apiCalls = [];
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, init) => {
        window.__apiCalls.push({ url: String(url), method: (init && init.method) || 'GET', body: init && init.body ? JSON.parse(init.body) : null });
        return realFetch(url, init);
      };
    `);
    await page.goto(`${baseUrl}/pages/super_admin.html`);
    await page.waitFor(`${accountButton(saraId)} !== null`);
    // Super Admin → Teachers, so "visible" below means visible on the Teachers page.
    await page.evaluate(`navigateTo('teachers')`);
  });

  afterAll(async () => {
    await browser?.close();
    if (testApp) await closeTestApp(testApp);
  });

  // ---------------------------------------------------------------- page helpers

  const el = (id: string) => `document.getElementById('${id}')`;
  const accountButton = (id: string) =>
    `document.querySelector('.btn-teacher-account[data-teacher-id="${id}"]')`;
  const evaluateButton = (id: string) =>
    `document.querySelector('.btn-teacher-evaluate[data-teacher-id="${id}"]')`;
  const isOpen = (modalId: string) =>
    `${el(modalId)}.classList.contains('active')`;
  const accountOpen = isOpen('teacherAccountModal');
  const evalOpen = isOpen('teacherEvalModal');
  /** Rendered and not hidden by an inactive page or a closed modal. */
  const visible = (expr: string) =>
    page.evaluate<boolean>(
      `(() => { const e = ${expr}; return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`,
    );
  const text = (expr: string) =>
    page.evaluate<string>(`${expr}.textContent.replace(/\\s+/g, ' ').trim()`);
  const value = (id: string) => page.evaluate<string>(`${el(id)}.value`);
  const disabled = (id: string) => page.evaluate<boolean>(`${el(id)}.disabled`);
  const fill = (fields: Record<string, string>) =>
    page.evaluate(
      `Object.entries(${JSON.stringify(fields)}).forEach(([id, v]) => { document.getElementById(id).value = v; })`,
    );
  const click = (expr: string) => page.evaluate(`${expr}.click()`);
  /** The validation message shown directly under a field ('' when there is none). */
  const fieldError = (id: string) =>
    page.evaluate<string>(
      `(() => { const e = ${el(id)}.closest('.form-group').querySelector('.field-error.active'); return e ? e.textContent : ''; })()`,
    );
  const calls = (method: string) =>
    page.evaluate<ApiCall[]>(
      `window.__apiCalls.filter(c => c.method === '${method}' && /\\/teachers\\/[^/]+\\/account$/.test(c.url))`,
    );
  const chooseTeacher = (selectId: string, teacherId: string) =>
    page.evaluate(
      `(() => { const s = ${el(selectId)}; s.value = '${teacherId}'; s.dispatchEvent(new Event('change')); })()`,
    );
  const chooseAccountTeacher = async (teacherId: string) => {
    await chooseTeacher('taTeacherSelect', teacherId);
    await page.waitFor(`${el('taTeacherId')}.value === '${teacherId}'`);
  };
  const chooseEvalTeacher = async (teacherId: string) => {
    await chooseTeacher('evTeacher', teacherId);
    await page.waitFor(`!${el('evScore')}.disabled`);
  };
  const cardScore = (teacherId: string) =>
    text(`document.querySelector('[data-teacher-score="${teacherId}"] .num')`);
  const teacherRow = (id: string) =>
    testApp.prisma.teacher.findUniqueOrThrow({
      where: { id },
      include: { user: true },
    });
  const teacherUsers = () =>
    testApp.prisma.user.findMany({ where: { role: { not: 'SUPER_ADMIN' } } });

  // =============================================================== visibility

  it('the Teachers page shows the two dedicated, labelled buttons', async () => {
    expect(await visible(el('btnCreateTeacherAccount'))).toBe(true);
    expect(await text(el('btnCreateTeacherAccount'))).toBe('إنشاء حساب أستاذ');
    expect(await visible(el('btnEvaluateTeacher'))).toBe(true);
    expect(await text(el('btnEvaluateTeacher'))).toBe('تقييم الأستاذ');
  });

  it('every teacher card shows a labelled account action, a labelled evaluate action and the score', async () => {
    for (const id of [saraId, karimId, linaId]) {
      expect(await visible(accountButton(id))).toBe(true);
      expect(await visible(evaluateButton(id))).toBe(true);
      expect(await text(evaluateButton(id))).toBe('تقييم الأستاذ');
      expect(await cardScore(id)).toBe('—');
    }
    expect(await text(accountButton(saraId))).toBe('إنشاء حساب');
    expect(await text(accountButton(karimId))).toBe('إدارة الحساب');
  });

  // =============================================================== create account

  it('"Create Teacher Account" opens the account form with the teachers from the API and nothing selected', async () => {
    await click(el('btnCreateTeacherAccount'));
    await page.waitFor(accountOpen);

    expect(await text(el('teacherAccountModalTitle'))).toBe('إنشاء حساب أستاذ');
    const options = await page.evaluate<{ value: string; label: string }[]>(
      `Array.from(${el('taTeacherSelect')}.options).map(o => ({ value: o.value, label: o.textContent }))`,
    );
    expect(options.map((o) => o.value).sort()).toEqual(
      ['', saraId, karimId, linaId].sort(),
    );
    // The picker itself says who already has an account.
    expect(options.find((o) => o.value === karimId)!.label).toContain(
      'له حساب',
    );
    expect(options.find((o) => o.value === saraId)!.label).toContain(
      'بدون حساب',
    );

    expect(await value('taTeacherSelect')).toBe('');
    expect(await value('taTeacherName')).toBe('');
    for (const id of ['taEmail', 'taPass', 'taPassConfirm', 'taSubmitBtn']) {
      expect(await disabled(id)).toBe(true);
    }
    expect(await calls('GET')).toEqual([]);
  });

  it('a teacher who already has an account cannot get a second one — the form locks and points to "manage"', async () => {
    await chooseAccountTeacher(karimId);

    expect(await value('taTeacherName')).toBe('Karim Haddad');
    expect(await visible(el('taExistsNotice'))).toBe(true);
    expect(await text(el('taExistsText'))).toContain(TAKEN_EMAIL);
    for (const id of ['taEmail', 'taPass', 'taPassConfirm', 'taSubmitBtn']) {
      expect(await disabled(id)).toBe(true);
    }

    // The notice's button switches this same modal to the manage mode for that teacher.
    await click(el('taManageInstead'));
    expect(await text(el('teacherAccountModalTitle'))).toBe(
      'إدارة حساب الأستاذ',
    );
    expect(await visible(el('taExistsNotice'))).toBe(false);
    expect(await disabled('taEmail')).toBe(false);
    expect(await value('taEmail')).toBe(TAKEN_EMAIL);

    await click(`document.querySelector('#teacherAccountModal .btn-cancel')`);
    expect(await page.evaluate(accountOpen)).toBe(false);
    expect((await calls('POST')).length + (await calls('PATCH')).length).toBe(
      0,
    );
  });

  it('selecting a teacher without an account shows their name and enables the form, from the API', async () => {
    await click(el('btnCreateTeacherAccount'));
    await page.waitFor(accountOpen);
    await chooseAccountTeacher(saraId);

    const gets = await calls('GET');
    expect(gets[gets.length - 1].url).toBe(`/teachers/${saraId}/account`);
    expect(await value('taTeacherName')).toBe('Sara Benali');
    expect(await page.evaluate(`${el('taTeacherName')}.readOnly`)).toBe(true);
    expect(await visible(el('taExistsNotice'))).toBe(false);
    expect(await value('taEmail')).toBe('');
    expect(await disabled('taSubmitBtn')).toBe(false);
    expect(await text(el('taSubmitBtn'))).toBe('إنشاء الحساب');

    // Roles are the backend's five teacher roles; ranks and the score range come from the API.
    expect(
      await page.evaluate(
        `Array.from(${el('taRole')}.options).map(o => o.value)`,
      ),
    ).toEqual([
      'TEACHER',
      'PEDAGOGIES',
      'ROBOTICS_MANAGER',
      'CODING_MANAGER',
      'LANGUAGES_MANAGER',
    ]);
    expect(
      await page.evaluate(
        `Array.from(${el('taRank')}.options).map(o => o.value)`,
      ),
    ).toEqual(['', rankId]); // the inactive rank is not offered
    expect(
      await page.evaluate(`[${el('taScore')}.min, ${el('taScore')}.max]`),
    ).toEqual(['0', '100']);
  });

  it.each([
    [
      'a missing email',
      'taEmail',
      { taEmail: '', taPass: NEW_PASSWORD, taPassConfirm: NEW_PASSWORD },
    ],
    [
      'a malformed email',
      'taEmail',
      { taEmail: 'sara@', taPass: NEW_PASSWORD, taPassConfirm: NEW_PASSWORD },
    ],
    [
      'a missing password',
      'taPass',
      { taEmail: NEW_EMAIL, taPass: '', taPassConfirm: '' },
    ],
    [
      'a short password',
      'taPass',
      { taEmail: NEW_EMAIL, taPass: 'short', taPassConfirm: 'short' },
    ],
    [
      'a mismatched confirmation',
      'taPassConfirm',
      {
        taEmail: NEW_EMAIL,
        taPass: NEW_PASSWORD,
        taPassConfirm: NEW_PASSWORD + 'x',
      },
    ],
    [
      'a score above the configured maximum',
      'taScore',
      {
        taEmail: NEW_EMAIL,
        taPass: NEW_PASSWORD,
        taPassConfirm: NEW_PASSWORD,
        taScore: '101',
      },
    ],
  ])(
    '%s is refused next to its field, with no request',
    async (_label, field, fields) => {
      await fill({ taScore: '', ...fields });
      await click(el('taSubmitBtn'));

      expect(await fieldError(field)).not.toBe('');
      expect(await page.evaluate(accountOpen)).toBe(true);
      expect(await calls('POST')).toEqual([]);
    },
  );

  it('an email already used by another account shows the API error at the email field and keeps the modal open', async () => {
    await fill({
      taEmail: TAKEN_EMAIL,
      taPass: NEW_PASSWORD,
      taPassConfirm: NEW_PASSWORD,
      taScore: '',
    });
    await click(el('taSubmitBtn'));
    await page.waitFor(
      `${el('taEmail')}.classList.contains('invalid') && !${el('taSubmitBtn')}.disabled`,
    );

    expect(await fieldError('taEmail')).toContain('مستعمل من حساب آخر');
    expect(await page.evaluate(accountOpen)).toBe(true);
    expect(await value('taEmail')).toBe(TAKEN_EMAIL); // what was typed is kept

    expect((await calls('POST')).length).toBe(1);
    expect(await teacherUsers()).toHaveLength(1);
    expect((await teacherRow(saraId)).userId).toBeNull();
  });

  it('a valid form is sent to POST /teachers/:id/account, linked to the selected teacher, and the list refreshes', async () => {
    await fill({
      taEmail: NEW_EMAIL,
      taPass: NEW_PASSWORD,
      taPassConfirm: NEW_PASSWORD,
      taRole: 'CODING_MANAGER',
      taRank: rankId,
      taScore: '88',
    });
    await click(el('taSubmitBtn'));
    await page.waitFor(`!${accountOpen}`);

    const [, call] = await calls('POST');
    expect(call).toEqual({
      url: `/teachers/${saraId}/account`,
      method: 'POST',
      body: {
        email: NEW_EMAIL,
        password: NEW_PASSWORD,
        role: 'CODING_MANAGER',
        rankId,
        score: 88,
      },
    });

    // Linked to Sara — the teacher that was selected — and to nobody else; no teacher was added.
    const sara = await teacherRow(saraId);
    expect(sara).toMatchObject({ rankId, score: 88 });
    expect(sara.user).toMatchObject({
      email: NEW_EMAIL,
      role: 'CODING_MANAGER',
      branchId: sara.branchId,
    });
    expect(sara.user!.passwordHash).not.toContain(NEW_PASSWORD);
    expect(await bcrypt.compare(NEW_PASSWORD, sara.user!.passwordHash)).toBe(
      true,
    );
    expect((await teacherRow(linaId)).userId).toBeNull();
    expect(await testApp.prisma.teacher.count()).toBe(3);

    // The list was reloaded from the API, and the typed password is gone from the page.
    await page.waitFor(
      `${accountButton(saraId)} && ${accountButton(saraId)}.dataset.accountAction === 'manage'`,
    );
    expect(await cardScore(saraId)).toBe('88');
    expect(await value('taPass')).toBe('');
    expect(await value('taPassConfirm')).toBe('');
  });

  it('creating a second account for the same teacher is rejected by the API, whatever the page sends', async () => {
    const before = await teacherRow(saraId);

    const result = await page.evaluate<{ code: string; message: string }>(
      `Api.teachers.createAccount('${saraId}', { email: 'second@daradjat.test', password: 'SecondPass123!' }).then(() => ({ code: 'CREATED', message: '' }), e => ({ code: e.code, message: e.message }))`,
    );
    expect(result).toEqual({
      code: 'DUPLICATE',
      message: 'This teacher already has an account',
    });

    const after = await teacherRow(saraId);
    expect(after.userId).toBe(before.userId);
    expect(after.user).toMatchObject({ email: NEW_EMAIL });
    expect(after.user!.passwordHash).toBe(before.user!.passwordHash);
    expect(await teacherUsers()).toHaveLength(2);
  });

  // =============================================================== manage account

  it('"manage account" on the card loads the saved account, never a password, and saves edits to the same User', async () => {
    const before = await teacherRow(saraId);

    await click(accountButton(saraId));
    await page.waitFor(accountOpen);
    expect(await text(el('teacherAccountModalTitle'))).toBe(
      'إدارة حساب الأستاذ',
    );
    expect(await value('taTeacherSelect')).toBe(saraId);
    expect(await value('taEmail')).toBe(NEW_EMAIL);
    expect(await value('taRole')).toBe('CODING_MANAGER');
    expect(await value('taRank')).toBe(rankId);
    expect(await value('taScore')).toBe('88');
    expect(await value('taPass')).toBe('');
    expect(await value('taPassConfirm')).toBe('');

    await fill({ taRole: 'PEDAGOGIES' });
    await click(el('taSubmitBtn'));
    await page.waitFor(`!${accountOpen}`);

    // Only what changed is sent — no email, and no password because none was typed.
    const patches = await calls('PATCH');
    expect(patches[patches.length - 1].body).toEqual({
      role: 'PEDAGOGIES',
      rankId,
      score: 88,
    });

    const after = await teacherRow(saraId);
    expect(after.userId).toBe(before.userId);
    expect(after.user).toMatchObject({ email: NEW_EMAIL, role: 'PEDAGOGIES' });
    expect(after.user!.passwordHash).toBe(before.user!.passwordHash);
    expect(await teacherUsers()).toHaveLength(2);
  });

  // =============================================================== evaluation

  it('"Evaluate Teacher" on a card opens the evaluation form for that teacher — who has no login account', async () => {
    await click(evaluateButton(linaId));
    await page.waitFor(evalOpen);
    await page.waitFor(`!${el('evScore')}.disabled`);

    expect(await text(el('teacherEvalModalTitle'))).toBe('تقييم الأستاذ');
    expect(await value('evTeacher')).toBe(linaId);
    expect(await text(el('evCurrent'))).toBe('لم يُقيَّم بعد');
    // The configured range, read from the API.
    expect(await text(el('evRange'))).toBe('0 – 100');
    expect(
      await page.evaluate(`[${el('evScore')}.min, ${el('evScore')}.max]`),
    ).toEqual(['0', '100']);
    // The form says what an evaluation is: one current score, no history.
    expect(await text(el('hintEvScore'))).toContain('لا يُحتفظ بسجلّ');
  });

  it.each([
    ['an empty score', ''],
    ['a score above the maximum', '101'],
    ['a score below the minimum', '-1'],
    ['a fractional score', '7.5'],
  ])(
    '%s is refused next to the score field, with no request',
    async (_label, score) => {
      const sent = (await calls('PATCH')).length;
      await fill({ evScore: score });
      await click(el('evSubmitBtn'));

      expect(await fieldError('evScore')).not.toBe('');
      expect(await page.evaluate(evalOpen)).toBe(true);
      expect((await calls('PATCH')).length).toBe(sent);
    },
  );

  it('saving an evaluation stores the score for a teacher without an account and shows it at once', async () => {
    await fill({ evScore: '64' });
    await click(el('evSubmitBtn'));
    await page.waitFor(`!${evalOpen}`);

    const patches = await calls('PATCH');
    expect(patches[patches.length - 1]).toEqual({
      url: `/teachers/${linaId}/account`,
      method: 'PATCH',
      body: { score: 64 },
    });

    const lina = await teacherRow(linaId);
    expect(lina.score).toBe(64);
    expect(lina.userId).toBeNull(); // evaluating never creates an account
    expect(await teacherUsers()).toHaveLength(2);

    await page.waitFor(
      `document.querySelector('[data-teacher-score="${linaId}"] .num').textContent === '64'`,
    );
  });

  it('the Teachers-page "Evaluate Teacher" button lets Super Admin pick a teacher, see the current score and update it', async () => {
    await click(el('btnEvaluateTeacher'));
    await page.waitFor(evalOpen);
    expect(await value('evTeacher')).toBe('');
    expect(await disabled('evSubmitBtn')).toBe(true);

    // Nothing selected yet: the message goes to the teacher field. (The button is enabled only
    // once a teacher is loaded, so the form is submitted directly.)
    await page.evaluate(
      `${el('teacherEvalForm')}.dispatchEvent(new Event('submit', { cancelable: true }))`,
    );
    expect(await fieldError('evTeacher')).not.toBe('');

    await chooseEvalTeacher(linaId);
    expect(await text(el('evCurrent'))).toBe('64');
    expect(await value('evScore')).toBe('64');

    await fill({ evScore: '91' });
    await click(el('evSubmitBtn'));
    await page.waitFor(`!${evalOpen}`);

    expect((await teacherRow(linaId)).score).toBe(91);
    await page.waitFor(
      `document.querySelector('[data-teacher-score="${linaId}"] .num').textContent === '91'`,
    );
  });

  it('the backend rejects an out-of-range score even when the form is bypassed', async () => {
    for (const score of [1000, -5, 12.5, '90']) {
      const code = await page.evaluate<string>(
        `Api.teachers.updateAccount('${linaId}', { score: ${JSON.stringify(score)} }).then(() => 'SAVED', e => e.code)`,
      );
      expect(code).toBe('VALIDATION');
    }
    expect((await teacherRow(linaId)).score).toBe(91);
  });

  it('the updated score is still there after the page is reloaded, on the card and in the teacher details', async () => {
    // Mark the current document, so the wait below can only be satisfied by the reloaded one.
    await page.evaluate(`window.__beforeReload = true`);
    await page.send('Page.reload');
    await page.waitFor(
      `!window.__beforeReload && typeof navigateTo === 'function' && document.querySelector('[data-teacher-score="${linaId}"] .num') !== null`,
    );
    await page.evaluate(`navigateTo('teachers')`);

    expect(await cardScore(linaId)).toBe('91');
    expect(await cardScore(saraId)).toBe('88');
    expect(await cardScore(karimId)).toBe('—');

    // Teacher details: the score, plus the same two actions.
    await page.evaluate(`viewTeacher('${linaId}')`);
    await page.waitFor(isOpen('detailsModal'));
    expect(await text(el('detailsModalBody'))).toContain('91');
    const detailsEvaluate = `document.querySelector('#detailsModal .btn-teacher-evaluate-details')`;
    expect(await visible(detailsEvaluate)).toBe(true);
    expect(await text(detailsEvaluate)).toBe('تقييم الأستاذ');
    expect(
      await visible(
        `document.querySelector('#detailsModal .btn-teacher-account-details')`,
      ),
    ).toBe(true);

    await click(detailsEvaluate);
    await page.waitFor(evalOpen);
    await page.waitFor(`!${el('evScore')}.disabled`);
    expect(await page.evaluate(isOpen('detailsModal'))).toBe(false);
    expect(await value('evTeacher')).toBe(linaId);
    expect(await text(el('evCurrent'))).toBe('91');
    await click(`document.querySelector('#teacherEvalModal .btn-cancel')`);
  });

  // =============================================================== language

  it('both actions carry explicit English labels in English mode', async () => {
    await click(el('langToggle'));

    expect(await page.evaluate(`document.documentElement.dir`)).toBe('ltr');
    expect(await text(el('btnCreateTeacherAccount'))).toBe(
      'Create Teacher Account',
    );
    expect(await text(el('btnEvaluateTeacher'))).toBe('Evaluate Teacher');
    expect(await text(evaluateButton(linaId))).toBe('Evaluate Teacher');
    expect(await text(accountButton(linaId))).toBe('Create account');
    expect(await text(accountButton(saraId))).toBe('Manage account');
  });

  // =============================================================== sign-in

  it('the teacher signs in on the existing login page with the credentials created in the modal', async () => {
    const loginPage = await browser.newPage();
    await loginPage.blockUrls(CDN_URLS);
    await loginPage.goto(`${baseUrl}/index.html`);
    await loginPage.waitFor(`document.getElementById('loginForm') !== null`);

    await loginPage.evaluate(`
      document.getElementById('email').value = ${JSON.stringify(NEW_EMAIL)};
      document.getElementById('password').value = ${JSON.stringify(NEW_PASSWORD)};
      document.querySelector('#loginForm .btn-login').click();
    `);

    await loginPage.waitFor(`location.pathname === '/pages/teacher.html'`);
    const user = await loginPage.evaluate<{ email: string; role: string }>(
      `JSON.parse(sessionStorage.getItem('daradjat_auth_user'))`,
    );
    expect(user).toMatchObject({ email: NEW_EMAIL, role: 'PEDAGOGIES' });
  });
});
