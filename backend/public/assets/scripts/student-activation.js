'use strict';
(async () => {
  const tokenKey = 'daradjat_access_token',
    userKey = 'daradjat_auth_user';
  document.getElementById('logout').onclick = async () => {
    await fetch('/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(userKey);
    location.replace('../index.html');
  };
  try {
    const r = await fetch('/auth/me', {
      headers: {
        Authorization: 'Bearer ' + (sessionStorage.getItem(tokenKey) || ''),
      },
      credentials: 'include',
    });
    if (!r.ok) {
      location.replace('../index.html');
      return;
    }
    const me = await r.json();
    if (me.role !== 'STUDENT') {
      location.replace('../index.html');
      return;
    }
    document.getElementById('status').textContent =
      'Your student account is active. The full academic dashboard will be available in Phase 4.';
  } catch {
    document.getElementById('status').textContent =
      'Unable to check your account. Sign in again.';
  }
})();
