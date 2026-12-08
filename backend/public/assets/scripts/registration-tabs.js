'use strict';
(() => {
  // Share the parent's single-flight refresh to avoid rotating the same
  // refresh cookie concurrently in the embedded page and dashboard.
  window.WSchoolRegistrationRefresh = async () => {
    if (typeof Auth === 'undefined' || !(await Auth.refresh()))
      throw Error('Session expired. Sign in again.');
  };
  // Reuse the review page in a same-origin frame: its styles and modal IDs
  // cannot interfere with the existing admin dashboard's forms and tables.
  for (const [section, role, label] of [
    ['students', 'STUDENT', 'Student'],
    ['teachers', 'TEACHER', 'Teacher'],
  ]) {
    const root = document.getElementById('page-' + section);
    if (!root) continue;
    const list = document.createElement('div');
    list.className = 'ws-academic-list';
    list.id = section + '-list-panel';
    while (root.firstChild) list.append(root.firstChild);
    const tabs = document.createElement('div');
    tabs.className = 'ws-academic-tabs';
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', label + ' management');
    const review = document.createElement('div');
    review.className = 'ws-academic-review';
    review.id = section + '-review-panel';
    review.hidden = true;
    const choices = [
      ['list', label + ' List'],
      ['requests', 'Registration Requests'],
    ];
    if (role === 'STUDENT') choices.push(['students', 'Account Activation']);
    let mode = 'list';
    function select(next) {
      if (mode === next) return;
      mode = next;
      for (const btn of tabs.querySelectorAll('button'))
        btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
      list.hidden = mode !== 'list';
      review.hidden = mode === 'list';
      review.replaceChildren();
      if (mode === 'list') {
        if (typeof reloadAndRender === 'function') void reloadAndRender();
        return;
      }
      const frame = document.createElement('iframe');
      frame.title =
        label +
        (mode === 'students'
          ? ' account activation'
          : ' registration requests');
      frame.src =
        'registration-requests.html?' +
        new URLSearchParams({ embed: '1', role, mode });
      frame.className = 'ws-academic-frame';
      review.append(frame);
    }
    for (const [key, text] of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.mode = key;
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(key === 'list'));
      btn.setAttribute('aria-controls', key === 'list' ? list.id : review.id);
      btn.addEventListener('click', () => select(key));
      tabs.append(btn);
    }
    root.append(tabs, list, review);
  }
})();
