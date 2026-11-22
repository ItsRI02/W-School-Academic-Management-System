 const API_BASE_URL = '';
    const TOKEN_KEY = 'daradjat_access_token';
    const USER_KEY = 'daradjat_auth_user';


    const form = document.getElementById('loginForm');
    const emailInput = document.getElementById('email');
    const passwordInput = document.getElementById('password');
    const errorMsg = document.getElementById('errorMsg');
    const togglePassword = document.getElementById('togglePassword');
    const submitBtn = form.querySelector('.btn-login');

    function togglePasswordVisibility() {
      const isPassword = passwordInput.type === 'password';
      passwordInput.type = isPassword ? 'text' : 'password';
      togglePassword.setAttribute('aria-label', isPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
    }
    togglePassword.addEventListener('click', togglePasswordVisibility);
    togglePassword.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePasswordVisibility(); }
    });

    function showError(message) { errorMsg.textContent = message; errorMsg.style.display = 'flex'; }
    function hideError() { errorMsg.style.display = 'none'; }
    function setBusy(busy) {
      submitBtn.disabled = busy;
      submitBtn.innerHTML = busy ? 'جارٍ تسجيل الدخول... <span class="spinner"></span>' : 'تسجيل الدخول';
    }
    // Teacher accounts (plain teacher + the four monitoring roles) open the Teacher Platform.
    const TEACHER_ROLES = ['TEACHER', 'PEDAGOGIES', 'ROBOTICS_MANAGER', 'CODING_MANAGER', 'LANGUAGES_MANAGER'];
    function redirectForRole(role) {
      if (TEACHER_ROLES.includes(role)) { window.location.href = 'pages/teacher.html'; return; }
      window.location.href = role === 'SUPER_ADMIN' ? 'pages/super_admin.html' : 'pages/admin.html';
    }
    async function login(email, password) {
      let response;
      try {
        response = await fetch(API_BASE_URL + '/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email, password })
        });
      } catch (err) {
        throw new Error('تعذر الاتصال بالخادم. يرجى التحقق من الاتصال.');
      }
      let body = null;
      try { body = await response.json(); } catch (e) { }
      if (!response.ok) {
        if (response.status === 401) throw new Error('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
        if (response.status === 403) {
          if (body && body.message === 'Teacher account is inactive') throw new Error('⚠️ حساب الأستاذ غير نشط حالياً، لا يمكنك تسجيل الدخول.');
          throw new Error('⚠️ الفرع غير نشط حالياً، لا يمكنك تسجيل الدخول.');
        }
        if (response.status === 429) throw new Error('محاولات كثيرة. يرجى المحاولة مرة أخرى بعد دقيقة.');
        if (response.status === 400) {
          const msg = body && body.message;
          throw new Error(Array.isArray(msg) ? msg.join(' ') : (msg || 'الطلب غير صالح.'));
        }
        throw new Error((body && body.message) || 'حدث خطأ. يرجى المحاولة مرة أخرى.');
      }
      return body;
    }
    async function performLogin(email, password) {
      hideError(); setBusy(true);
      try {
        const result = await login(email, password);
        sessionStorage.setItem(TOKEN_KEY, result.accessToken);
        sessionStorage.setItem(USER_KEY, JSON.stringify(result.user));
        redirectForRole(result.user && result.user.role);
      } catch (err) {
        showError(err.message || 'فشل تسجيل الدخول.');
        setBusy(false);
      }
    }
    form.addEventListener('submit', e => {
      e.preventDefault();
      const email = emailInput.value.trim(), password = passwordInput.value.trim();
      if (!email || !password) { showError("يرجى إدخال البريد الإلكتروني وكلمة المرور."); return; }
      performLogin(email, password);
    });