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
  togglePassword.setAttribute(
    'aria-label',
    isPassword ? 'Hide password' : 'Show password',
  );
}
togglePassword.addEventListener('click', togglePasswordVisibility);
togglePassword.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    togglePasswordVisibility();
  }
});

function showError(message) {
  errorMsg.textContent = message;
  errorMsg.style.display = 'flex';
}
function hideError() {
  errorMsg.style.display = 'none';
}
function setBusy(busy) {
  submitBtn.disabled = busy;
  submitBtn.innerHTML = busy
    ? 'Signing in... <span class="spinner"></span>'
    : 'Sign In';
}
// Teacher accounts (plain teacher + the four monitoring roles) open the Teacher Platform.
const TEACHER_ROLES = [
  'TEACHER',
  'PEDAGOGIES',
  'ROBOTICS_MANAGER',
  'CODING_MANAGER',
  'LANGUAGES_MANAGER',
];
function redirectForRole(role) {
  if (role === 'STUDENT') {
    window.location.href = 'pages/student.html';
    return;
  }
  if (TEACHER_ROLES.includes(role)) {
    window.location.href = 'pages/teacher.html';
    return;
  }
  window.location.href =
    role === 'SUPER_ADMIN' ? 'pages/super_admin.html' : 'pages/admin.html';
}
async function login(email, password) {
  let response;
  try {
    response = await fetch(API_BASE_URL + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
  } catch (err) {
    throw new Error(
      'Could not connect to the server. Please check your connection.',
    );
  }
  let body = null;
  try {
    body = await response.json();
  } catch (e) {}
  if (!response.ok) {
    if (response.status === 401)
      throw new Error('Incorrect email or password.');
    if (response.status === 403) {
      if (
        body &&
        [
          'Temporary password expired. Contact administration.',
          'Student account is inactive',
        ].includes(body.message)
      )
        throw new Error(body.message);
      if (body && body.message === 'Teacher account is inactive')
        throw new Error(
          '⚠️ Your teacher account is inactive. You cannot sign in.',
        );
      throw new Error('⚠️ Your branch is inactive. You cannot sign in.');
    }
    if (response.status === 429)
      throw new Error('Too many attempts. Please try again in one minute.');
    if (response.status === 400) {
      const msg = body && body.message;
      throw new Error(
        Array.isArray(msg) ? msg.join(' ') : msg || 'Invalid request.',
      );
    }
    throw new Error(
      (body && body.message) || 'An error occurred. Please try again.',
    );
  }
  return body;
}
async function performLogin(email, password) {
  hideError();
  setBusy(true);
  try {
    const result = await login(email, password);
    sessionStorage.setItem(TOKEN_KEY, result.accessToken);
    sessionStorage.setItem(USER_KEY, JSON.stringify(result.user));
    if (result.user && result.user.mustChangePassword) {
      window.location.href = 'change-password.html';
      return;
    }
    redirectForRole(result.user && result.user.role);
  } catch (err) {
    showError(err.message || 'Sign-in failed.');
    setBusy(false);
  }
}
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const email = emailInput.value.trim(),
    password = passwordInput.value;
  if (!email || !password) {
    showError('Please enter your email or username and password.');
    return;
  }
  performLogin(email, password);
});
