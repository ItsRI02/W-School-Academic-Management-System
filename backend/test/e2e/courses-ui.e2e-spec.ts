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
import { createCourse, createSuperAdmin, DEFAULT_PASSWORD } from '../factories';
import { Prisma } from '../../generated/prisma/client';

const chromePath = findChrome();
// A machine without Chrome skips this file instead of failing it (set CHROME_BIN to point at one).
const describeUi = chromePath ? describe : describe.skip;

const CDN_URLS = [
  '*://*.googleapis.com/*',
  '*://*.gstatic.com/*',
  '*://cdnjs.cloudflare.com/*',
  '*://cdn.jsdelivr.net/*',
];

type ApiCall = { url: string; method: string; body: any; status: number };

/**
 * Creating a course the way an administrator does it: Super Admin → Programs →
 * "Add course" → fill the form → Save, in a real browser against the real API.
 * The regression suite for "creating a course does not work". 1 login.
 */
describeUi('Programs — course creation (UI e2e)', () => {
  jest.setTimeout(120_000);

  let testApp: TestApp;
  let browser: HeadlessBrowser;
  let page: BrowserPage;
  let existingId: string;

  const el = (id: string) => `document.getElementById('${id}')`;
  const modalOpen = `${el('programModal')}.classList.contains('active')`;
  const text = (expr: string) =>
    page.evaluate<string>(`${expr}.textContent.replace(/\\s+/g, ' ').trim()`);
  const fill = (fields: Record<string, string>) =>
    page.evaluate(
      `Object.entries(${JSON.stringify(fields)}).forEach(([id, v]) => { document.getElementById(id).value = v; })`,
    );
  /** Ticks exactly these specializations in the course form. */
  const tick = (...values: string[]) =>
    page.evaluate(
      `document.querySelectorAll('input[name="pSpec"]').forEach(box => { box.checked = ${JSON.stringify(values)}.includes(box.value); })`,
    );
  const ticked = () =>
    page.evaluate<string[]>(
      `Array.from(document.querySelectorAll('input[name="pSpec"]:checked')).map(box => box.value)`,
    );
  /** The specialization badges of a course card: [] when it shows "no specialization". */
  const badges = (name: string) =>
    page.evaluate<string[]>(
      `Array.from(${card(name)}.querySelectorAll('.course-specialization')).map(b => b.dataset.specialization).filter(Boolean)`,
    );
  const cardNames = () =>
    page.evaluate<string[]>(
      `Array.from(document.querySelectorAll('#programsGrid .program-card .program-name')).map(n => n.textContent.trim())`,
    );
  const card = (name: string) =>
    `Array.from(document.querySelectorAll('#programsGrid .program-card')).find(c => c.querySelector('.program-name').textContent.trim() === ${JSON.stringify(name)})`;
  const calls = () =>
    page.evaluate<ApiCall[]>(
      `window.__apiCalls.filter(c => c.method !== 'GET')`,
    );
  const openForm = async () => {
    await page.evaluate(
      `window.__apiCalls.length = 0; document.querySelector('#page-programs .btn-add').click()`,
    );
    await page.waitFor(modalOpen);
  };
  /** Clicks the form's own Save button — the submit path a person takes, native validation included. */
  const save = () =>
    page.evaluate(
      `document.querySelector('#programForm button[type="submit"]').click()`,
    );
  const toasts = () =>
    page.evaluate<string>(
      `Array.from(document.querySelectorAll('.toast')).map(t => t.textContent.trim()).join(' | ')`,
    );
  const loadPrograms = async () => {
    await page.waitFor(
      `typeof navigateTo === 'function' && typeof db === 'object' && db.courses.length > 0`,
    );
    await page.evaluate(
      `document.querySelector('.navitem[data-page="programs"]').click()`,
    );
    await page.waitFor(
      `document.querySelector('#programsGrid .program-card') !== null`,
    );
  };

  beforeAll(async () => {
    testApp = await createTestApp({ serveFrontend: true });
    const { prisma, app } = testApp;
    await resetDatabase(prisma);

    // A course from before specializations existed: it has none.
    existingId = (await createCourse(prisma, { name: 'Existing course' })).id;
    const { user: superAdmin } = await createSuperAdmin(prisma);

    await app.listen(0, '127.0.0.1');
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: superAdmin.email, password: DEFAULT_PASSWORD })
      .expect(201);

    browser = await HeadlessBrowser.launch(chromePath!);
    page = await browser.newPage();
    await page.blockUrls(CDN_URLS);
    await page.runOnNewDocument(`
      sessionStorage.setItem('daradjat_access_token', ${JSON.stringify(login.body.accessToken)});
      sessionStorage.setItem('daradjat_auth_user', ${JSON.stringify(JSON.stringify(login.body.user))});
      window.__apiCalls = []; window.__pageErrors = [];
      window.addEventListener('error', e => window.__pageErrors.push(e.message));
      window.addEventListener('unhandledrejection', e => window.__pageErrors.push(String(e.reason && e.reason.message || e.reason)));
      const realFetch = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        const res = await realFetch(url, init);
        window.__apiCalls.push({ url: String(url), method: (init && init.method) || 'GET', body: init && init.body ? JSON.parse(init.body) : null, status: res.status });
        return res;
      };
    `);
    await page.goto(`${baseUrl}/pages/super_admin.html`);
    await loadPrograms();
  });

  afterAll(async () => {
    await browser?.close();
    jest.restoreAllMocks();
    if (testApp) await closeTestApp(testApp);
  });

  it('the Programs page has a visible "Add course" button that opens the form', async () => {
    expect(
      await page.evaluate<boolean>(
        `document.querySelector('#page-programs .btn-add').getClientRects().length > 0`,
      ),
    ).toBe(true);
    expect(
      await text(`document.querySelector('#page-programs .btn-add')`),
    ).toBe('إضافة دورة');

    await openForm();
    for (const id of ['pName', 'pDescription', 'pYear', 'pStatus']) {
      expect(
        await page.evaluate<boolean>(`${el(id)}.getClientRects().length > 0`),
      ).toBe(true);
    }
    expect(await page.evaluate(`${el('pName')}.value`)).toBe('');
    // One checkbox per specialization, none ticked: several can be chosen.
    expect(
      await page.evaluate(
        `Array.from(document.querySelectorAll('input[name="pSpec"]')).map(box => box.value + ':' + box.checked + ':' + (box.getClientRects().length > 0))`,
      ),
    ).toEqual([
      'CODING:false:true',
      'ROBOTICS:false:true',
      'LANGUAGES:false:true',
    ]);
  });

  it('the name is required: saving an empty form sends nothing and keeps the form open', async () => {
    await save();
    expect(await page.evaluate(`${el('pName')}.validity.valueMissing`)).toBe(
      true,
    );

    // Spaces only pass the browser's own check; the form refuses them itself.
    await fill({ pName: '   ' });
    await save();
    await page.waitFor(`document.querySelector('.toast') !== null`);
    expect(await toasts()).toContain('حقل اسم البرنامج فارغ');

    expect(await page.evaluate(modalOpen)).toBe(true);
    expect(await calls()).toEqual([]);
    expect(await testApp.prisma.course.count()).toBe(1);
  });

  it('a course is created, saved by the API, and appears in the list at once', async () => {
    await fill({
      pName: 'Python Basics',
      pDescription: 'First steps in programming.',
    });
    await tick('CODING');
    await save();
    await page.waitFor(`!${modalOpen}`);

    expect(await calls()).toEqual([
      {
        url: '/courses',
        method: 'POST',
        status: 201,
        body: {
          name: 'Python Basics',
          description: 'First steps in programming.',
          isActive: true,
          specializations: ['CODING'],
        },
      },
    ]);
    expect(await toasts()).toContain('تم حفظ البرنامج بنجاح');

    await page.waitFor(`${card('Python Basics')} !== undefined`);
    expect(await badges('Python Basics')).toEqual(['CODING']);
    expect(
      await testApp.prisma.course.findUnique({
        where: { name: 'Python Basics' },
      }),
    ).toMatchObject({
      description: 'First steps in programming.',
      isActive: true,
      isDeleted: false,
      specializations: ['CODING'],
    });
  });

  it('with a year, the course and its first course term are both created', async () => {
    await openForm();
    await fill({
      pName: 'English A1',
      pSessionName: 'Autumn 2026',
      pYear: '2026',
    });
    await save();
    await page.waitFor(`!${modalOpen}`);

    const sent = await calls();
    expect(sent.map((c) => [c.method, c.status])).toEqual([
      ['POST', 201],
      ['POST', 201],
    ]);
    expect(sent[0].body).toEqual({
      name: 'English A1',
      description: '',
      isActive: true,
      specializations: [],
    });
    expect(sent[1].url).toMatch(/^\/courses\/[0-9a-f-]{36}\/terms$/);
    expect(sent[1].body).toEqual({
      name: 'Autumn 2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });

    const course = await testApp.prisma.course.findUniqueOrThrow({
      where: { name: 'English A1' },
      include: { terms: true },
    });
    expect(course.terms.map((t) => t.name)).toEqual(['Autumn 2026']);
    await page.waitFor(`${card('English A1')} !== undefined`);
  });

  it('a course is created with several specializations, all of them saved and shown', async () => {
    await openForm();
    await fill({ pName: 'Robotics with Python' });
    await tick('ROBOTICS', 'CODING');
    await save();
    await page.waitFor(`!${modalOpen}`);

    const [post] = await calls();
    expect(post).toMatchObject({
      url: '/courses',
      method: 'POST',
      status: 201,
    });
    expect(post.body.specializations).toEqual(['CODING', 'ROBOTICS']);

    await page.waitFor(`${card('Robotics with Python')} !== undefined`);
    expect(await badges('Robotics with Python')).toEqual([
      'CODING',
      'ROBOTICS',
    ]);
    expect(
      (
        await testApp.prisma.course.findUniqueOrThrow({
          where: { name: 'Robotics with Python' },
        })
      ).specializations,
    ).toEqual(['CODING', 'ROBOTICS']);
  });

  it('the new courses are still there after the page is reloaded', async () => {
    await page.evaluate(`window.__beforeReload = true`);
    await page.send('Page.reload');
    await page.waitFor(`!window.__beforeReload && typeof db === 'object'`);
    await loadPrograms();

    expect((await cardNames()).sort()).toEqual(
      [
        'English A1',
        'Existing course',
        'Python Basics',
        'Robotics with Python',
      ].sort(),
    );
    // Each course still shows exactly what was chosen for it.
    expect(await badges('Robotics with Python')).toEqual([
      'CODING',
      'ROBOTICS',
    ]);
    expect(await badges('Python Basics')).toEqual(['CODING']);
    expect(await badges('English A1')).toEqual([]);
    expect(await page.evaluate(`window.__pageErrors`)).toEqual([]);
  });

  it('editing a course shows its specializations ticked, and saves the new selection whole', async () => {
    const course = await testApp.prisma.course.findUniqueOrThrow({
      where: { name: 'Robotics with Python' },
    });
    await page.evaluate(
      `window.__apiCalls.length = 0; editProgram('${course.id}')`,
    );
    await page.waitFor(modalOpen);
    expect(await ticked()).toEqual(['CODING', 'ROBOTICS']);

    // Saving without touching them keeps both.
    await fill({ pDescription: 'Arduino driven from Python.' });
    await save();
    await page.waitFor(`!${modalOpen}`);
    expect((await calls())[0].body.specializations).toEqual([
      'CODING',
      'ROBOTICS',
    ]);
    await page.waitFor(
      `${card('Robotics with Python')} && ${card('Robotics with Python')}.textContent.includes('Arduino driven')`,
    );
    expect(await badges('Robotics with Python')).toEqual([
      'CODING',
      'ROBOTICS',
    ]);

    // Drop Coding, add Languages.
    await page.evaluate(
      `window.__apiCalls.length = 0; editProgram('${course.id}')`,
    );
    await page.waitFor(modalOpen);
    await tick('ROBOTICS', 'LANGUAGES');
    await save();
    await page.waitFor(`!${modalOpen}`);

    expect((await calls())[0]).toMatchObject({
      url: `/courses/${course.id}`,
      method: 'PATCH',
      status: 200,
    });
    await page.waitFor(
      `${card('Robotics with Python')}.querySelectorAll('.course-specialization').length === 2 && ${card('Robotics with Python')}.querySelector('[data-specialization="LANGUAGES"]') !== null`,
    );
    expect(await badges('Robotics with Python')).toEqual([
      'ROBOTICS',
      'LANGUAGES',
    ]);
    expect(
      (
        await testApp.prisma.course.findUniqueOrThrow({
          where: { id: course.id },
        })
      ).specializations,
    ).toEqual(['ROBOTICS', 'LANGUAGES']);
  });

  it('a duplicate name is refused at the name field, the form stays open, and nothing is duplicated', async () => {
    await openForm();
    await fill({ pName: 'Python Basics' });
    await save();
    await page.waitFor(`${el('pName')}.classList.contains('invalid')`);

    expect(
      await page.evaluate<string>(
        `${el('pName')}.closest('.form-group').querySelector('.field-error.active').textContent`,
      ),
    ).toContain('توجد دورة أخرى بهذا الاسم');
    expect(await page.evaluate(modalOpen)).toBe(true);
    expect((await calls()).map((c) => c.status)).toEqual([409]);
    expect(
      await testApp.prisma.course.count({ where: { name: 'Python Basics' } }),
    ).toBe(1);

    // Corrected in place, it saves.
    await fill({ pName: 'Python Advanced' });
    await save();
    await page.waitFor(`!${modalOpen}`);
    await page.waitFor(`${card('Python Advanced')} !== undefined`);
  });

  it('a course that was deleted can be created again under the same name', async () => {
    await testApp.prisma.course.update({
      where: { name: 'English A1' },
      data: { isDeleted: true, isActive: false },
    });
    await page.evaluate(`reloadAndRender()`);
    await page.waitFor(`${card('English A1')} === undefined`);

    await openForm();
    await fill({ pName: 'English A1' });
    await save();
    await page.waitFor(`!${modalOpen}`);

    expect((await calls()).map((c) => c.status)).toEqual([201]);
    await page.waitFor(`${card('English A1')} !== undefined`);
    expect(
      await testApp.prisma.course.count({
        where: { isDeleted: false, name: 'English A1' },
      }),
    ).toBe(1);
    // The deleted one was kept, with its term.
    expect(
      await testApp.prisma.course.count({
        where: { isDeleted: true, terms: { some: {} } },
      }),
    ).toBe(1);
  });

  it('courses without a specialization are marked and can be filtered, then assigned from "edit"', async () => {
    resetRateLimit(testApp);
    const choose = (value: string) =>
      page.evaluate(
        `(() => { const s = ${el('programSpecFilter')}; s.value = '${value}'; s.dispatchEvent(new Event('change')); })()`,
      );
    expect(await badges('Existing course')).toEqual([]);
    expect(
      await text(
        `${card('Existing course')}.querySelector('.course-specialization')`,
      ),
    ).toBe('بدون تخصص');

    await choose('NONE');
    expect((await cardNames()).sort()).toEqual(
      ['English A1', 'Existing course', 'Python Advanced'].sort(),
    );
    // A course with two specializations is found under each of them.
    await choose('LANGUAGES');
    expect(await cardNames()).toEqual(['Robotics with Python']);
    await choose('ROBOTICS');
    expect(await cardNames()).toEqual(['Robotics with Python']);
    await choose('NONE');

    // Edit → tick a specialization → save.
    await page.evaluate(
      `window.__apiCalls.length = 0; editProgram('${existingId}')`,
    );
    await page.waitFor(modalOpen);
    expect(await page.evaluate(`${el('pName')}.value`)).toBe('Existing course');
    expect(await ticked()).toEqual([]);
    await tick('ROBOTICS');
    await save();
    await page.waitFor(`!${modalOpen}`);

    const [patch] = await calls();
    expect(patch).toMatchObject({
      url: `/courses/${existingId}`,
      method: 'PATCH',
      status: 200,
    });
    expect(patch.body.specializations).toEqual(['ROBOTICS']);
    expect(
      (
        await testApp.prisma.course.findUniqueOrThrow({
          where: { id: existingId },
        })
      ).specializations,
    ).toEqual(['ROBOTICS']);

    // It has left the "no specialization" list and shows under Robotics.
    await page.waitFor(`${card('Existing course')} === undefined`);
    await choose('ROBOTICS');
    expect((await cardNames()).sort()).toEqual(
      ['Existing course', 'Robotics with Python'].sort(),
    );
    expect(await badges('Existing course')).toEqual(['ROBOTICS']);
    await choose('');
  });

  it('when the server cannot save (database behind the code), the form says so and creates nothing', async () => {
    // What Prisma throws when a Course column does not exist in the database.
    jest
      .spyOn(testApp.prisma, '$transaction')
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError(
          'The column `specializations` does not exist in the current database.',
          { code: 'P2022', clientVersion: 'test' },
        ),
      );
    const before = await testApp.prisma.course.count();

    await openForm();
    await fill({ pName: 'Will not be saved' });
    await save();
    await page.waitFor(
      `(${JSON.stringify('خطأ في الخادم')}, Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('خطأ في الخادم')))`,
    );

    expect((await calls()).map((c) => [c.url, c.status])).toEqual([
      ['/courses', 500],
    ]);
    // Not reported as saved, the form is still there, and nothing was written.
    expect(await toasts()).not.toContain('تم حفظ البرنامج بنجاح');
    expect(await page.evaluate(modalOpen)).toBe(true);
    expect(await testApp.prisma.course.count()).toBe(before);
    expect(await cardNames()).not.toContain('Will not be saved');
  });
});
