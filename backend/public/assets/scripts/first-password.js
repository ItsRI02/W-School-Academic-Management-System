'use strict';
(() => {
  const $ = (id) => document.getElementById(id),
    TOKEN = 'daradjat_access_token',
    USER = 'daradjat_auth_user';
  const form = $('passwordForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = $('current').value,
      newPassword = $('newPassword').value;
    const message = $('message'),
      btn = form.querySelector('button');
    if (
      newPassword !== $('confirmPassword').value ||
      newPassword === currentPassword ||
      newPassword.length < 12 ||
      new TextEncoder().encode(newPassword).length > 72 ||
      newPassword !== newPassword.trim()
    ) {
      message.textContent =
        'Choose a different password (12 or more characters, at most 72 UTF-8 bytes), with no leading or trailing spaces, and confirm it.';
      return;
    }
    const token = sessionStorage.getItem(TOKEN);
    if (!token) {
      location.replace('index.html');
      return;
    }
    btn.disabled = true;
    try {
      const r = await fetch('/users/me/change-password', {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok)
        throw Error(
          r.status === 401
            ? 'Incorrect or expired temporary credentials. Sign in again, or contact the school.'
            : Array.isArray(j.message)
              ? j.message.join(' ')
              : j.message || 'Password change failed.',
        );
      await fetch('/auth/logout', {
        method: 'POST',
        credentials: 'include',
      }).catch(() => {});
      sessionStorage.removeItem(TOKEN);
      sessionStorage.removeItem(USER);
      location.replace('index.html');
    } catch (err) {
      message.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
})();
