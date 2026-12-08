'use strict';
(() => {
  const TOKEN = 'daradjat_access_token',
    USER = 'daradjat_auth_user';
  const $ = (id) => document.getElementById(id);
  const page = $('page');
  const titles = {
    dashboard: ['Dashboard', 'Your academic overview'],
    courses: ['My courses', 'Your enrolled courses and subjects'],
    teachers: ['My teachers', 'Teachers assigned to your groups'],
    groups: ['My groups', 'Your active academic groups'],
    schedule: ['Schedule', 'Weekly timetable and upcoming dated classes'],
    attendance: ['Attendance', 'Your recorded attendance history'],
    card: ['Student card', 'Your digital student identification'],
    profile: ['My profile', 'Your personal and guardian information'],
    settings: ['Settings', 'Manage your account and preferences'],
  };
  let current = 'dashboard',
    data = null,
    loading = false,
    signingOut = false,
    timezone = 'Europe/Warsaw';
  function element(tag, value, cls) {
    const el = document.createElement(tag);
    if (value !== undefined && value !== null) el.textContent = String(value);
    if (cls) el.className = cls;
    return el;
  }
  function append(parent, ...children) {
    parent.append(...children);
    return parent;
  }
  function text(v) {
    return v === undefined || v === null || v === ''
      ? 'Not provided'
      : String(v);
  }
  const fullName = (v) =>
    [v?.firstName, v?.lastName].filter(Boolean).join(' ') || 'Not assigned';
  function pretty(v) {
    if (v == null || v === '') return 'Not provided';
    return String(v)
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function level(v) {
    const levels = {
      GENERAL_SECONDARY: 'General secondary school (Liceum)',
      TECHNICAL_SECONDARY: 'Technical secondary school (Technikum)',
      VOCATIONAL_SCHOOL: 'Vocational school',
      BACHELOR: 'Bachelor’s degree',
      MASTER: 'Master’s degree',
      PHD: 'PhD',
      ADULT_LEARNER: 'Adult learner',
    };
    if (/^PRIMARY_[1-8]$/.test(v))
      return 'Primary school — Grade ' + v.split('_')[1];
    return levels[v] || pretty(v);
  }
  function date(v) {
    if (!v) return 'Not provided';
    const parsed = new Date(v);
    return Number.isNaN(parsed.getTime())
      ? 'Not provided'
      : new Intl.DateTimeFormat('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(parsed);
  }
  function localDate(v) {
    if (!v) return 'Not provided';
    const parsed = new Date(v);
    return Number.isNaN(parsed.getTime())
      ? 'Not provided'
      : new Intl.DateTimeFormat('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: timezone,
        }).format(parsed);
  }
  function notice(msg, error = false) {
    $('status').hidden = !msg;
    $('status').classList.toggle('error', error);
    $('status').textContent = msg;
  }
  function goLogin() {
    data = null;
    page.replaceChildren();
    page.hidden = true;
    sessionStorage.removeItem(TOKEN);
    sessionStorage.removeItem(USER);
    location.replace('../index.html');
  }
  function goPassword() {
    data = null;
    page.replaceChildren();
    page.hidden = true;
    location.replace('../change-password.html');
  }
  function storedUser() {
    try {
      return JSON.parse(sessionStorage.getItem(USER) || 'null');
    } catch {
      return null;
    }
  }
  async function refreshToken() {
    const old = storedUser();
    if (!old || old.role !== 'STUDENT' || !old.id) {
      goLogin();
      throw Error('Sign in again.');
    }
    const r = await fetch('/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!r.ok) {
      goLogin();
      throw Error('Your session expired.');
    }
    const result = await r.json();
    if (
      !result.accessToken ||
      result.user?.role !== 'STUDENT' ||
      result.user.id !== old.id
    ) {
      goLogin();
      throw Error('Sign in again.');
    }
    sessionStorage.setItem(TOKEN, result.accessToken);
    sessionStorage.setItem(USER, JSON.stringify(result.user));
    if (result.user.mustChangePassword) {
      goPassword();
      throw Error('Change your temporary password.');
    }
  }
  async function api(url, options = {}, retry = true) {
    const token = sessionStorage.getItem(TOKEN);
    if (!token) {
      goLogin();
      throw Error('Sign in again.');
    }
    const r = await fetch(url, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...options.headers, Authorization: 'Bearer ' + token },
    });
    if (r.status === 401 && retry) {
      await refreshToken();
      return api(url, options, false);
    }
    if (r.status === 401 && url === '/users/me/change-password')
      throw Error(
        'Current password is incorrect or your session expired. Refresh the dashboard and try again.',
      );
    if (r.status === 401) {
      goLogin();
      throw Error('Your session expired.');
    }
    const result = await r.json().catch(() => ({}));
    if (!r.ok)
      throw Error(
        r.status === 403
          ? 'Access denied. Contact W School administration if your account is active.'
          : r.status === 429
            ? 'Too many requests. Please try again later.'
            : r.status >= 500
              ? 'The server could not load your information. Try again.'
              : Array.isArray(result.message)
                ? result.message.join(' ')
                : result.message || 'Request failed.',
      );
    return result;
  }
  function panel(title) {
    return append(element('article', null, 'panel'), element('h2', title));
  }
  function empty(msg) {
    return element('p', msg, 'empty');
  }
  function chip(msg) {
    return element('span', msg, 'chip');
  }
  function button(label, fn, cls = 'button') {
    const b = element('button', label, cls);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function table(headers, rows) {
    const wrap = element('div', null, 'table-wrap'),
      t = element('table'),
      head = element('thead'),
      hr = element('tr');
    for (const h of headers) {
      const th = element('th', h);
      th.scope = 'col';
      hr.append(th);
    }
    head.append(hr);
    t.append(head);
    const tbody = element('tbody');
    for (const row of rows) {
      const tr = element('tr');
      for (const cell of row) {
        const td = element('td');
        if (cell instanceof Node) td.append(cell);
        else td.textContent = text(cell);
        tr.append(td);
      }
      tbody.append(tr);
    }
    t.append(tbody);
    wrap.append(t);
    return wrap;
  }
  function details(values) {
    const dl = element('dl', null, 'details');
    for (const [k, v] of values)
      dl.append(
        append(element('div'), element('dt', k), element('dd', text(v))),
      );
    return dl;
  }
  function rate() {
    const n = data.attendance.summary.rate;
    return n === null ? '—' : n + '%';
  }
  function classRow(s) {
    return [
      date(s.date),
      s.startTime + '–' + s.endTime,
      s.teachingAssignment.subject.name,
      fullName(s.teachingAssignment.teacher),
      s.group.name,
      s.room.name,
    ];
  }
  function dashboard() {
    const hero = element('div', null, 'hero');
    const copy = append(
      element('div'),
      element('span', 'W SCHOOL · STUDENT PLATFORM', 'eyebrow'),
      element('h2', 'Welcome, ' + data.profile.firstName + '!'),
      element(
        'p',
        'Keep track of your courses, classes and attendance in one place.',
      ),
    );
    hero.append(
      copy,
      button('My student card', () => navigate('card')),
    );
    page.append(hero);
    const stats = element('div', null, 'stats');
    for (const [label, value, description] of [
      ['My courses', data.courses.length, 'Active courses'],
      ['My groups', data.groups.length, 'Active enrollments'],
      ['My teachers', data.teachers.length, 'Assigned teachers'],
      ['Attendance', rate(), 'Based on recorded marks'],
    ])
      stats.append(
        append(
          element('article', null, 'stat'),
          element('small', label),
          element('strong', value),
          element('small', description),
        ),
      );
    page.append(stats);
    const grid = element('div', null, 'dashboard-grid'),
      upcoming = panel('Upcoming classes'),
      groups = panel('My groups');
    const list = element('ul', null, 'class-list');
    for (const s of data.schedule.upcoming.slice(0, 5))
      list.append(
        append(
          element('li'),
          element('strong', s.teachingAssignment.subject.name),
          element(
            'small',
            date(s.date) +
              ' · ' +
              s.startTime +
              '–' +
              s.endTime +
              ' · ' +
              s.group.name +
              ' · ' +
              s.room.name,
          ),
        ),
      );
    upcoming.append(
      list.childElementCount
        ? list
        : empty('No dated classes scheduled in the next 30 days.'),
      button('View schedule', () => navigate('schedule'), 'secondary'),
    );
    for (const g of data.groups.slice(0, 5))
      groups.append(
        append(
          element('div', null, 'class-list'),
          append(
            element('p'),
            element('strong', g.name),
            element('br'),
            element(
              'span',
              g.courseTerm.course.name + ' · ' + g.courseTerm.name,
              'muted',
            ),
          ),
        ),
      );
    if (!data.groups.length)
      groups.append(
        empty(
          'Your account is active. Administration will assign your course and group.',
        ),
      );
    groups.append(button('View groups', () => navigate('groups'), 'secondary'));
    grid.append(upcoming, groups);
    page.append(grid);
  }
  function courses() {
    const grid = element('div', null, 'grid');
    for (const c of data.courses) {
      const card = append(
        element('article', null, 'item-card'),
        element('h3', c.name),
      );
      if (c.description) card.append(element('p', c.description, 'muted'));
      card.append(element('p', 'Subjects'));
      for (const s of c.subjects) card.append(chip(s.subject.name));
      if (!c.subjects.length)
        card.append(element('p', 'No subjects configured.', 'muted'));
      grid.append(card);
    }
    page.append(
      grid.childElementCount
        ? grid
        : empty(
            'No active courses yet. Contact administration for enrollment.',
          ),
    );
  }
  function teachers() {
    const grid = element('div', null, 'grid');
    for (const t of data.teachers) {
      const card = append(
        element('article', null, 'item-card'),
        element('h3', fullName(t)),
      );
      for (const a of t.assignments)
        card.append(
          append(
            element('p'),
            element('strong', a.subject),
            element('br'),
            element('span', a.course + ' · ' + a.group, 'muted'),
          ),
        );
      grid.append(card);
    }
    page.append(
      grid.childElementCount
        ? grid
        : empty('No teachers have been assigned to your groups yet.'),
    );
  }
  function groups() {
    const grid = element('div', null, 'grid');
    for (const g of data.groups) {
      const c = append(
        element('article', null, 'item-card'),
        element('h3', g.name),
        element('p', g.courseTerm.course.name),
        element(
          'p',
          g.courseTerm.name +
            ' · ' +
            date(g.courseTerm.startDate) +
            ' – ' +
            date(g.courseTerm.endDate),
          'muted',
        ),
      );
      for (const a of g.teachingAssignments)
        c.append(chip(a.subject.name + ' · ' + fullName(a.teacher)));
      grid.append(c);
    }
    page.append(
      grid.childElementCount ? grid : empty('No groups assigned yet.'),
    );
  }
  function schedule() {
    const p = panel('Upcoming dated classes'),
      w = panel('Recurring weekly timetable');
    p.append(
      element(
        'p',
        'Next ' +
          data.schedule.horizonDays +
          ' days, up to ' +
          data.schedule.upcomingLimit +
          ' scheduled classes. All times: ' +
          timezone +
          '.',
        'muted',
      ),
      data.schedule.upcoming.length
        ? table(
            ['Date', 'Time', 'Subject', 'Teacher', 'Group', 'Room'],
            data.schedule.upcoming.map(classRow),
          )
        : empty('No upcoming dated classes.'),
    );
    const days = [
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ];
    const slots = [...data.schedule.weekly].sort(
      (a, b) =>
        ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7) ||
        a.startTime.localeCompare(b.startTime),
    );
    w.append(
      element(
        'p',
        'Weekly patterns are not confirmed dated sessions. Check the upcoming classes list for actual scheduled classes.',
        'muted',
      ),
      slots.length
        ? table(
            ['Day', 'Time', 'Subject', 'Teacher', 'Group', 'Room'],
            slots.map((s) => [
              days[s.dayOfWeek],
              s.startTime + '–' + s.endTime,
              s.teachingAssignment.subject.name,
              fullName(s.teachingAssignment.teacher),
              s.group.name,
              s.room.name,
            ]),
          )
        : empty('No weekly timetable has been assigned.'),
    );
    page.append(p, w);
  }
  function attendance() {
    const summary = data.attendance.summary,
      stats = element('div', null, 'stats');
    for (const [k, v] of [
      ['Attendance rate', rate()],
      ['Present', summary.present],
      ['Late', summary.late],
      ['Absent', summary.absent],
    ])
      stats.append(
        append(
          element('article', null, 'stat'),
          element('small', k),
          element('strong', v),
        ),
      );
    page.append(stats);
    const p = panel('Attendance records');
    p.append(
      element(
        'p',
        'Rate = (present + late) / (present + late + absent) for recorded marks on non-cancelled sessions. Excused (' +
          summary.excused +
          '), cancelled and unmarked classes are excluded. This is not a measure of all scheduled classes. Showing up to ' +
          data.attendance.limit +
          ' recent records.',
        'muted',
      ),
    );
    p.append(
      data.attendance.records.length
        ? table(
            ['Date', 'Time', 'Subject', 'Group', 'Status'],
            data.attendance.records.map((r) => {
              const s = r.courseSession,
                status = s.status === 'CANCELLED' ? 'CANCELLED' : r.status;
              return [
                date(s.date),
                s.startTime + '–' + s.endTime,
                s.teachingAssignment.subject.name,
                s.group.name,
                element(
                  'span',
                  pretty(status),
                  'status-tag ' + status.toLowerCase(),
                ),
              ];
            }),
          )
        : empty('There are no recorded attendance marks yet.'),
    );
    page.append(p);
  }
  function card() {
    const c = element('article', null, 'card-visual'),
      logo = element('img');
    logo.src = '../assets/imges/school_logo.png';
    logo.alt = 'W School';
    c.append(
      logo,
      element('p', 'DIGITAL STUDENT CARD', 'eyebrow'),
      element('h2', fullName(data.profile)),
      element('p', data.profile.branch.name),
    );
    const barcode = element('div', null, 'barcode-area'),
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    barcode.append(svg, element('strong', data.profile.studentCode));
    c.append(barcode);
    page.append(c);
    try {
      window.renderStudentBarcode(svg, data.profile.studentCode);
    } catch {
      svg.remove();
      barcode.append(
        element('p', 'Barcode unavailable. Use the printed student code.'),
      );
    }
    const p = panel('Your student identification');
    p.append(
      element(
        'p',
        'Present this barcode at the school attendance scanner. Keep your student code private. Your barcode does not replace account authentication.',
        'muted',
      ),
      button('Print student card', () => window.print()),
    );
    page.append(p);
  }
  function profile() {
    const s = data.profile,
      p = panel('Personal information');
    p.append(
      details([
        ['First name', s.firstName],
        ['Last name', s.lastName],
        ['Email', s.user?.email],
        ['Date of birth', date(s.dateOfBirth)],
        ['Home address', s.address],
        ['Phone', s.studentPhone],
        ['Education level', level(s.educationLevel)],
        ['How did you hear about us?', pretty(s.discoverySource)],
        ['Student code', s.studentCode],
        ['Registration date', localDate(s.createdAt)],
        ['Branch', s.branch.name],
        ['Branch address', s.branch.address],
      ]),
      element(
        'p',
        'Contact administration to correct your academic or personal information.',
        'muted',
      ),
    );
    page.append(p);
    if (s.guardians.length || s.guardianPhone) {
      const g = panel('Guardian information');
      for (const x of s.guardians)
        g.append(
          details([
            ['Name', fullName(x.guardian)],
            ['Relationship', pretty(x.relationship)],
            ['Phone', x.guardian.phone],
            ['Primary guardian', x.isPrimary ? 'Yes' : 'No'],
          ]),
        );
      if (!s.guardians.length)
        g.append(details([['Guardian phone', s.guardianPhone]]));
      page.append(g);
    }
  }
  function settings() {
    const p = panel('Change password'),
      form = element('form', null, 'form'),
      inputs = {};
    for (const [id, label, auto] of [
      ['current', 'Current password', 'current-password'],
      ['next', 'New password', 'new-password'],
      ['confirm', 'Confirm new password', 'new-password'],
    ]) {
      const field = element('label', label),
        inp = element('input');
      inp.type = 'password';
      inp.autocomplete = auto;
      inp.required = true;
      if (id !== 'current') inp.minLength = 12;
      inputs[id] = inp;
      field.append(inp);
      form.append(field);
    }
    const msg = element('p', null, 'muted');
    msg.setAttribute('role', 'status');
    const submit = element('button', 'Change password', 'button');
    submit.type = 'submit';
    form.append(
      element(
        'p',
        'Use at least 12 characters and no more than 72 UTF-8 bytes. You will need to sign in again after changing your password.',
        'muted',
      ),
      submit,
      msg,
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = inputs.current.value,
        newPassword = inputs.next.value;
      if (
        newPassword !== inputs.confirm.value ||
        newPassword === currentPassword ||
        newPassword.length < 12 ||
        new TextEncoder().encode(newPassword).length > 72 ||
        newPassword.trim() !== newPassword
      ) {
        msg.textContent =
          'Choose a different password of at least 12 characters, at most 72 UTF-8 bytes, without surrounding spaces, and confirm it.';
        return;
      }
      submit.disabled = true;
      try {
        await api('/auth/me');
        await api(
          '/users/me/change-password',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword, newPassword }),
          },
          false,
        );
        await signout();
      } catch (err) {
        msg.textContent = err.message;
      } finally {
        submit.disabled = false;
      }
    });
    p.append(form);
    page.append(p);
  }
  const renderers = {
    dashboard,
    courses,
    teachers,
    groups,
    schedule,
    attendance,
    card,
    profile,
    settings,
  };
  function render() {
    page.replaceChildren();
    page.hidden = !data;
    if (data) renderers[current]();
  }
  function closeMenu() {
    $('sidebar').classList.remove('open');
    $('backdrop').hidden = true;
    $('menu').setAttribute('aria-expanded', 'false');
  }
  function navigate(name) {
    if (!titles[name]) return;
    current = name;
    for (const b of document.querySelectorAll('[data-page]')) {
      if (b.dataset.page === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    $('pageTitle').textContent = titles[name][0];
    $('pageSubtitle').textContent = titles[name][1];
    closeMenu();
    render();
  }
  function setTheme(dark) {
    document.body.classList.toggle('dark', dark);
    $('theme').setAttribute('aria-pressed', String(dark));
    localStorage.setItem('ws_student_theme', dark ? 'dark' : 'light');
  }
  function updateClock() {
    $('clock').textContent =
      new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: 'short',
        hourCycle: 'h23',
      }).format(new Date()) + ' · Warsaw';
  }
  async function signout() {
    signingOut = true;
    data = null;
    page.replaceChildren();
    page.hidden = true;
    try {
      await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
    } finally {
      goLogin();
    }
  }
  async function load() {
    if (loading || signingOut) return;
    loading = true;
    $('refresh').disabled = true;
    notice('Loading your academic information…');
    page.hidden = true;
    try {
      const me = await api('/auth/me');
      if (me.role !== 'STUDENT') {
        goLogin();
        return;
      }
      if (me.mustChangePassword) {
        goPassword();
        return;
      }
      const snapshot = await api('/students/me/dashboard');
      if (signingOut) return;
      data = snapshot;
      timezone = data.schedule.timezone;
      const s = data.profile;
      $('sidebarName').textContent = fullName(s);
      $('sidebarBranch').textContent = s.branch.name;
      $('avatar').textContent = (
        s.firstName.slice(0, 1) + s.lastName.slice(0, 1)
      ).toUpperCase();
      updateClock();
      notice('');
      render();
    } catch (err) {
      data = null;
      page.replaceChildren();
      notice(
        err.message ||
          'Unable to load your dashboard. Refresh or sign in again.',
        true,
      );
    } finally {
      loading = false;
      $('refresh').disabled = false;
    }
  }
  document
    .querySelectorAll('[data-page]')
    .forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.page)),
    );
  $('menu').onclick = () => {
    $('sidebar').classList.toggle('open');
    const open = $('sidebar').classList.contains('open');
    $('backdrop').hidden = !open;
    $('menu').setAttribute('aria-expanded', String(open));
  };
  $('backdrop').onclick = closeMenu;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
  $('theme').onclick = () =>
    setTheme(!document.body.classList.contains('dark'));
  $('refresh').onclick = load;
  $('logout').onclick = signout;
  setTheme(localStorage.getItem('ws_student_theme') === 'dark');
  updateClock();
  setInterval(updateClock, 30000);
  load();
})();
