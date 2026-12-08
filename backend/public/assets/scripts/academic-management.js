'use strict';
(() => {
  const node = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const button = (text, click, cls = 'ws-manage-btn') => {
    const b = node('button', text, cls); b.type = 'button'; b.addEventListener('click', click); return b;
  };
  const message = (err) => typeof errorMessage === 'function' ? errorMessage(err) : (err?.message || 'Operation failed.');
  const date = (value) => value ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium' }).format(new Date(value)) : '—';
  const timestamp = (value) => value ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
  function detail(host, label, value) {
    const row = node('div', undefined, 'ws-manage-detail'); row.append(node('span', label), node('strong', value == null || value === '' ? '—' : String(value))); host.append(row);
  }
  function todayWarsaw() {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = type => parts.find(p => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  }
  function validateGuardians(payload) {
    const dob = payload.dateOfBirth, today = todayWarsaw();
    if (!dob || dob > today || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw new ApiError('VALIDATION', 'Enter a valid date of birth.');
    const age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5) < dob.slice(5) ? 1 : 0);
    const rows = [...document.querySelectorAll('#studentGuardianList .schema-guardian-row')];
    const filled = [];
    for (const row of rows) {
      const val = k => row.querySelector('.guardian-' + k).value.trim();
      const [first, last, phone, email, rel] = ['first', 'last', 'phone', 'email', 'relationship'].map(val);
      if (![first, last, phone, email, rel].some(Boolean)) continue;
      if (!first || !last || !phone || !rel || !validPhone(phone) || (email && !validEmail(email))) throw new ApiError('VALIDATION', 'Complete each guardian’s name, valid phone number and relationship.');
      filled.push({ guardianId: row.querySelector('.guardian-existing-id').value || null, firstName: first, lastName: last, phone, email: email || null, relationship: rel, primary: row.querySelector('.guardian-primary') });
    }
    if (age < 18 && !filled.length) throw new ApiError('VALIDATION', 'At least one guardian is required for students under 18.');
    if (filled.filter(g => g.primary.checked).length > 1) throw new ApiError('VALIDATION', 'Select only one primary guardian.');
    if (filled.length) {
      const primary = filled.find(g => g.primary.checked) || filled[0];
      primary.primary.checked = true;
      payload.guardianPhone = primary.phone;
    }
    return filled.map(({primary, ...g}) => ({...g, isPrimary: primary.checked}));
  }
  async function downloadCv(request, status) {
    const path = '/registration/requests/' + encodeURIComponent(request.id) + '/cv';
    const load = () => fetch(path, { headers: { Authorization: 'Bearer ' + Auth.getToken() }, credentials: 'include', cache: 'no-store' });
    try {
      let res = await load();
      if (res.status === 401 && await Auth.refresh()) res = await load();
      if (!res.ok) throw Error('CV download failed (' + res.status + ').');
      const url = URL.createObjectURL(await res.blob());
      const link = node('a'); link.href = url; link.download = 'teacher-cv.pdf'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { status.textContent = e.message; }
  }
  function mount(kind, id) {
    const host = document.getElementById('detailsModalBody');
    if (!host) return;
    host.querySelector('.ws-management')?.remove();
    const panel = node('section', undefined, 'ws-management'); host.append(panel);
    const endpoint = '/management/' + kind + 's/' + encodeURIComponent(id);
    async function render() {
      if (!panel.isConnected) return;
      panel.replaceChildren(node('p', 'Loading account details…'));
      try {
        const info = await apiRequest(endpoint);
        if (!panel.isConnected) return;
        panel.replaceChildren();
        if (kind === 'teacher') {
          const profile = node('div', undefined, 'ws-manage-block'); profile.append(node('h3', 'Registration profile'));
          detail(profile, 'Branch', info.branch?.name);
          detail(profile, 'Date of birth', date(info.dateOfBirth));
          detail(profile, 'Home address', info.address);
          detail(profile, 'Contact email', info.email);
          detail(profile, 'Teaching experience', info.teachingExperience);
          const request = info.user?.approvedRegistration;
          const cvStatus = node('p', '', 'ws-manage-status');
          if (request?.applicantRole === 'TEACHER' && request.cvOriginalName) {
            detail(profile, 'Application CV', request.cvOriginalName);
            profile.append(button('Download CV (PDF)', () => downloadCv(request, cvStatus)), cvStatus);
          } else detail(profile, 'Application CV', 'No uploaded CV');
          panel.append(profile);
        }
        const account = node('div', undefined, 'ws-manage-block'); account.append(node('h3', 'Login account'));
        const status = node('p', '', 'ws-manage-status');
        const user = info.user, activation = user?.accountActivation;
        detail(account, 'Branch', info.branch?.name);
        detail(account, 'Account status', !user ? 'Not activated' : user.isDeleted || !user.isActive ? 'Inactive' : activation?.mustChangePassword ? 'Temporary password pending' : 'Active');
        if (user) {
          detail(account, 'Login email', user.email); detail(account, 'Role', user.role);
          detail(account, 'Last login (Warsaw)', timestamp(user.lastLoginAt));
          if (activation?.mustChangePassword) {
            detail(account, 'Temporary password expires (Warsaw)', timestamp(activation.expiresAt));
            detail(account, 'Credential email', activation.emailStatus);
            if (user.isActive && !user.isDeleted && (user.role === 'STUDENT' || user.role === 'TEACHER')) {
              const issue = button('Regenerate temporary password', async () => {
                if (!confirm('Generate a new temporary password and invalidate the previous credentials?')) return;
                issue.disabled = true; status.textContent = 'Sending credentials…';
                try { await apiRequest('/registration/accounts/' + encodeURIComponent(user.id) + '/reissue', { method: 'POST' }); await render(); }
                catch (e) { status.textContent = message(e); issue.disabled = false; }
              }); account.append(issue);
            }
          }
        } else if (kind === 'student') {
          const input = node('input'); input.type = 'email'; input.placeholder = 'Verified student email'; input.maxLength = 254; input.setAttribute('aria-label', 'Student login email');
          const activate = button('Activate account', async () => {
            if (!input.value.trim() || !input.checkValidity()) { status.textContent = 'Enter a valid student email.'; return; }
            if (!confirm('Create a student login and send temporary credentials to ' + input.value.trim() + '?')) return;
            activate.disabled = true;
            try { await apiRequest('/registration/students/' + encodeURIComponent(id) + '/activate-account', { method: 'POST', body: { email: input.value.trim() } }); await render(); }
            catch (e) { status.textContent = message(e); activate.disabled = false; }
          });
          account.append(node('p', 'Confirm ownership of this email before activating the existing student.'), input, activate);
        } else account.append(node('p', 'For a legacy teacher without an account, use the existing Super Admin teacher account tools.'));
        account.append(status); panel.append(account);
        if (kind !== 'student') return;
        const enroll = node('div', undefined, 'ws-manage-block'); enroll.append(node('h3', 'Courses and groups'));
        const existing = info.enrollments || [];
        if (!existing.length) enroll.append(node('p', 'No active enrollments yet.'));
        for (const e of existing) detail(enroll, e.course.name, `${e.group.name} · ${e.courseTerm.name}`);
        const query = node('input'); query.type = 'search'; query.placeholder = 'Search groups or courses'; query.maxLength = 100; query.setAttribute('aria-label', 'Search groups or courses');
        const select = node('select'); select.setAttribute('aria-label', 'Available groups');
        const feedback = node('p', '', 'ws-manage-status');
        const pagination = node('div', undefined, 'ws-manage-actions');
        let currentPage = 1, appliedQuery = '', loadId = 0;
        const assign = button('Assign to group', async () => {
          if (!select.value) return;
          if (!confirm('Enroll this student in the selected group?')) return;
          assign.disabled = true;
          try { await apiRequest('/enrollments', { method: 'POST', body: { studentId: id, groupId: select.value } }); await render(); if (typeof reloadAndRender === 'function') void reloadAndRender(); }
          catch (e) { feedback.textContent = message(e); assign.disabled = false; }
        });
        assign.disabled = true;
        async function loadGroups(page) {
          const seq = ++loadId; assign.disabled = true; select.disabled = true; feedback.textContent = 'Loading available groups…';
          try {
            const result = await apiRequest(endpoint + '/groups?' + new URLSearchParams({ page: String(page), search: appliedQuery }), { raw: true });
            if (seq !== loadId || !panel.isConnected) return;
            currentPage = page; select.replaceChildren();
            const placeholder = node('option', 'Select a group'); placeholder.value = ''; select.append(placeholder);
            const courses = new Set(existing.map(e => e.course.id));
            for (const g of result.data || []) {
              const full = g.capacity != null && g._count.enrollments >= g.capacity;
              const enrolled = courses.has(g.courseTerm.course.id);
              const opt = node('option', `${g.courseTerm.course.name} · ${g.courseTerm.name} · ${g.name} (${g._count.enrollments}/${g.capacity ?? 'unlimited'})${full ? ' — full' : enrolled ? ' — already enrolled in course' : ''}`);
              opt.value = g.id; opt.disabled = full || enrolled; select.append(opt);
            }
            select.disabled = false; feedback.textContent = result.total ? `${result.total} matching groups. Page ${page} of ${Math.ceil(result.total / result.limit)}.` : 'No matching active groups in this branch.';
            pagination.replaceChildren();
            const prev = button('Previous', () => loadGroups(currentPage - 1)); prev.disabled = page <= 1;
            const next = button('Next', () => loadGroups(currentPage + 1)); next.disabled = page * result.limit >= result.total;
            pagination.append(prev, next);
          } catch (e) { if (seq === loadId) feedback.textContent = message(e); }
        }
        select.addEventListener('change', () => { assign.disabled = !select.value; });
        const search = button('Search', () => { appliedQuery = query.value.trim(); void loadGroups(1); });
        const controls = node('div', undefined, 'ws-manage-actions'); controls.append(query, search);
        enroll.append(node('p', 'Choose an active group in this student’s branch. The course is determined by the group.'), controls, select, pagination, assign, feedback); panel.append(enroll);
        void loadGroups(1);
      } catch (e) { if (panel.isConnected) panel.replaceChildren(node('p', message(e), 'ws-manage-status'), button('Retry', render)); }
    }
    void render();
  }
  window.WSchoolManagement = { mount, validateGuardians };
})();
