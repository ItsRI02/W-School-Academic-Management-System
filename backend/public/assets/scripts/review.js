'use strict';
(() => {
  const TOKEN = 'daradjat_access_token',
    USER = 'daradjat_auth_user';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const applicantRole = ['STUDENT', 'TEACHER'].includes(params.get('role'))
    ? params.get('role')
    : null;
  const embedded = params.get('embed') === '1' && window.parent !== window;
  const activation =
    params.get('mode') === 'students' && applicantRole === 'STUDENT';
  let mode = activation ? 'students' : 'requests',
    page = 1,
    total = 0,
    limit = 25,
    busy = false,
    refreshPromise = null,
    loadSequence = 0;
  const pretty = (x) =>
    String(x ?? '—')
      .replaceAll('_', ' ')
      .toLowerCase()
      .replace(/^./, (c) => c.toUpperCase());
  const date = (x) =>
    x
      ? new Date(x).toLocaleString('en-GB', { timeZone: 'Europe/Warsaw' })
      : '—';
  const dob = (x) => (x ? String(x).slice(0, 10) : '—');
  const make = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const button = (label, fn, cls) => {
    const b = make('button', label, cls);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  async function refresh() {
    if (
      embedded &&
      typeof window.parent.WSchoolRegistrationRefresh === 'function'
    ) {
      return window.parent.WSchoolRegistrationRefresh();
    }
    if (!refreshPromise)
      refreshPromise = (async () => {
        const r = await fetch('/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        });
        if (!r.ok) throw Error('Session expired. Sign in again.');
        const j = await r.json();
        sessionStorage.setItem(TOKEN, j.accessToken);
        sessionStorage.setItem(USER, JSON.stringify(j.user));
      })().finally(() => (refreshPromise = null));
    return refreshPromise;
  }
  async function api(path, method = 'GET', body, blob = false, retry = true) {
    const t = sessionStorage.getItem(TOKEN);
    if (!t) throw Error('Sign in first.');
    const r = await fetch(path, {
      method,
      credentials: 'include',
      headers: {
        Authorization: 'Bearer ' + t,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (r.status === 401 && retry) {
      await refresh();
      return api(path, method, body, blob, false);
    }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw Error(
        Array.isArray(j.message)
          ? j.message.join(' ')
          : j.message || `Request failed (${r.status}).`,
      );
    }
    return blob ? r.blob() : r.json();
  }
  function error(e, target = 'message') {
    $(target).textContent = e.message || 'Unexpected error.';
  }
  async function action(fn) {
    if (busy) return;
    busy = true;
    const controls = [...$('detail').querySelectorAll('button,input,textarea')];
    controls.forEach((b) => (b.disabled = true));
    $('detailMessage').textContent = 'Processing...';
    try {
      const result = await fn();
      $('detailMessage').textContent =
        `Saved. Email: ${pretty(result.emailStatus)}. ${result.emailStatus === 'FAILED' ? 'Use Regenerate credentials if account activation is pending.' : ''}`;
      await load();
    } catch (e) {
      error(e, 'detailMessage');
    } finally {
      busy = false;
      controls.forEach((b) => (b.disabled = false));
    }
  }
  function showDetails(title, fields) {
    $('detailTitle').textContent = title;
    $('detailBody').replaceChildren();
    $('detailActions').replaceChildren();
    $('detailMessage').textContent = '';
    const dl = make('dl');
    for (const [k, v] of fields) {
      dl.append(
        make('dt', k),
        make('dd', v == null || v === '' ? '—' : String(v)),
      );
    }
    $('detailBody').append(dl);
    if (!$('detail').open) $('detail').showModal();
  }
  async function openRequest(id) {
    try {
      const a = await api('/registration/requests/' + encodeURIComponent(id));
      showDetails(a.firstName + ' ' + a.lastName, [
        ['Role', pretty(a.applicantRole)],
        ['Status', pretty(a.status)],
        ['Email', a.email],
        ['Email verified', date(a.emailVerifiedAt)],
        ['Branch', a.branch.name],
        ['Date of birth', dob(a.dateOfBirth)],
        ['Address', a.address],
        ['Phone', a.phone],
        ...(a.applicantRole === 'STUDENT'
          ? [
              ['Education level', pretty(a.educationLevel)],
              ['Discovery source', pretty(a.discoverySource)],
              [
                'Guardian',
                [a.guardianFirstName, a.guardianLastName]
                  .filter(Boolean)
                  .join(' '),
              ],
              ['Guardian phone', a.guardianPhone],
              ['Guardian email', a.guardianEmail],
              ['Relationship', pretty(a.guardianRelationship)],
            ]
          : [
              ['Teaching experience', a.teachingExperience],
              [
                'Teaching subjects',
                a.subjects.map((s) => s.subject.name).join(', '),
              ],
              ['CV', a.cvOriginalName],
            ]),
        ['Submitted', date(a.createdAt)],
        ['Reviewed', date(a.reviewedAt)],
        ['Internal decision note', a.decisionNote],
        ['Decision email', pretty(a.decisionEmailStatus)],
      ]);
      if (a.cvOriginalName)
        $('detailActions').append(
          button(
            'Download CV',
            async () => {
              try {
                const blob = await api(
                  '/registration/requests/' + id + '/cv',
                  'GET',
                  undefined,
                  true,
                );
                const url = URL.createObjectURL(blob);
                const link = make('a');
                link.href = url;
                link.download = 'teacher-cv.pdf';
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 2000);
              } catch (e) {
                error(e, 'detailMessage');
              }
            },
            'secondary',
          ),
        );
      if (a.status === 'PENDING' && a.emailVerifiedAt) {
        const label = make('label', 'Internal denial note (optional)');
        const note = make('textarea');
        note.maxLength = 1000;
        label.append(note);
        $('detailBody').append(label);
        $('detailActions').append(
          button('Approve', () => {
            if (
              confirm(
                'Approve this application and email temporary credentials?',
              )
            )
              action(async () => {
                const r = await api(
                  '/registration/requests/' + id + '/approve',
                  'POST',
                  {},
                );
                $('detailActions').replaceChildren();
                return r;
              });
          }),
          button(
            'Deny',
            () => {
              if (confirm('Deny this application?'))
                action(async () => {
                  const r = await api(
                    '/registration/requests/' + id + '/deny',
                    'POST',
                    { note: note.value },
                  );
                  $('detailActions').replaceChildren();
                  return r;
                });
            },
            'danger',
          ),
        );
      }
      if (a.approvedUser?.accountActivation?.mustChangePassword)
        $('detailActions').append(
          button(
            'Regenerate credentials',
            () => {
              if (
                confirm(
                  'Invalidate the previous temporary password and email a new one?',
                )
              )
                action(() =>
                  api(
                    '/registration/accounts/' + a.approvedUserId + '/reissue',
                    'POST',
                    {},
                  ),
                );
            },
            'secondary',
          ),
        );
    } catch (e) {
      error(e);
    }
  }
  function openStudent(s) {
    showDetails(s.firstName + ' ' + s.lastName, [
      ['Student code', s.studentCode],
      ['Branch', s.branch.name],
      ['Account email', s.user?.email],
      [
        'Activation',
        s.user
          ? s.user.accountActivation?.mustChangePassword
            ? 'Awaiting password change'
            : 'Active'
          : 'Not created',
      ],
    ]);
    if (!s.user) {
      const label = make('label', 'Verified student email address');
      const input = make('input');
      input.type = 'email';
      input.required = true;
      label.append(input);
      $('detailBody').append(
        label,
        make(
          'p',
          'Confirm this email belongs to the student before activating. Existing academic records will be linked, not duplicated.',
          'muted',
        ),
      );
      $('detailActions').append(
        button('Activate account', () => {
          if (!input.reportValidity()) return;
          if (
            confirm(
              'Confirm the student email and activate this existing account?',
            )
          )
            action(async () => {
              const r = await api(
                '/registration/students/' + s.id + '/activate-account',
                'POST',
                { email: input.value },
              );
              $('detailActions').replaceChildren();
              return r;
            });
        }),
      );
    } else if (s.user.accountActivation?.mustChangePassword) {
      $('detailActions').append(
        button('Regenerate credentials', () => {
          if (confirm('Invalidate the previous temporary password?'))
            action(() =>
              api(
                '/registration/accounts/' + s.user.id + '/reissue',
                'POST',
                {},
              ),
            );
        }),
      );
    }
  }
  async function load() {
    const seq = ++loadSequence;
    const viewMode = mode;
    try {
      $('message').textContent = 'Loading...';
      const query = new URLSearchParams({ page: String(page) });
      if (mode === 'requests') {
        query.set('status', $('status').value);
        if (applicantRole) query.set('applicantRole', applicantRole);
      } else query.set('search', $('search').value);
      const data = await api(
        '/registration/' +
          (mode === 'requests' ? 'requests' : 'existing-students') +
          '?' +
          query,
      );
      if (seq !== loadSequence) return;
      total = data.total;
      limit = data.limit;
      $('results').replaceChildren();
      for (const a of data.data) {
        const row = make('article', null, 'record'),
          info = make('div');
        info.append(
          make('strong', a.firstName + ' ' + a.lastName),
          make(
            'small',
            mode === 'requests'
              ? `${a.email} · ${pretty(a.applicantRole)} · ${a.branch.name}`
              : `${a.studentCode} · ${a.branch.name}`,
          ),
        );
        row.append(
          info,
          make(
            'span',
            mode === 'requests'
              ? pretty(a.status)
              : a.user
                ? a.user.accountActivation?.mustChangePassword
                  ? 'Awaiting activation'
                  : 'Account created'
                : 'No account',
            'status',
          ),
          button(
            'View details',
            () =>
              viewMode === 'requests' ? openRequest(a.id) : openStudent(a),
            'secondary',
          ),
        );
        $('results').append(row);
      }
      $('message').textContent = total
        ? `${total} record(s)`
        : 'No matching records.';
      $('pageLabel').textContent =
        `Page ${page} of ${Math.max(1, Math.ceil(total / limit))}`;
      $('prev').disabled = page === 1;
      $('next').disabled = page * limit >= total;
    } catch (e) {
      if (seq === loadSequence) error(e);
    }
  }
  function switchTab(m) {
    mode = m;
    page = 1;
    $('statusLabel').hidden = m !== 'requests';
    $('searchLabel').hidden = m === 'requests';
    $('requestsTab').setAttribute('aria-pressed', String(m === 'requests'));
    $('studentsTab').setAttribute('aria-pressed', String(m !== 'requests'));
    load();
  }
  if (embedded) {
    document.body.classList.add('embedded-review');
    document.querySelector('header').hidden = true;
    document.querySelector('.tabs').hidden = true;
    document.querySelector('h1').textContent = activation
      ? 'Existing student account activation'
      : applicantRole === 'TEACHER'
        ? 'Teacher registration requests'
        : 'Student registration requests';
    document.querySelector('main > .muted').textContent = activation
      ? 'Activate accounts for existing students without duplicating their academic records.'
      : 'Review applications for your authorized branches.';
    $('statusLabel').hidden = activation;
    $('searchLabel').hidden = !activation;
  }
  $('requestsTab').onclick = () => switchTab('requests');
  $('studentsTab').onclick = () => switchTab('students');
  $('filters').onsubmit = (e) => {
    e.preventDefault();
    page = 1;
    load();
  };
  $('prev').onclick = () => {
    if (page > 1) {
      page--;
      load();
    }
  };
  $('next').onclick = () => {
    if (page * limit < total) {
      page++;
      load();
    }
  };
  $('close').onclick = () => $('detail').close();
  $('detail').addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
  (async () => {
    try {
      const me = await api('/auth/me');
      if (!['ADMIN', 'SUPER_ADMIN'].includes(me.role))
        throw Error('Administrator access required.');
      $('back').href =
        me.role === 'SUPER_ADMIN' ? 'super_admin.html' : 'admin.html';
      await load();
    } catch (e) {
      error(e);
    }
  })();
})();
