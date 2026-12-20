/* ==========================================================================
   CampusBridge — Student & Mentor Authentication Helpers
   ========================================================================== */

async function requireRoleSession(expectedRole) {
  try {
    const data = await API.get('/api/auth/me');
    const user = data.user;
    if (expectedRole && user.role !== expectedRole) {
      window.location.href = data.redirectTo || '/login.html';
      return null;
    }
    return user;
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = `/login.html?type=${encodeURIComponent(expectedRole || 'student')}`;
      return null;
    }
    showToast(err.message || 'Unable to verify session.', 'error');
    return null;
  }
}

async function logoutUser() {
  try {
    await API.post('/api/auth/logout', {});
  } catch {
    // Redirect regardless
  }
  window.location.href = '/login.html';
}

function setupSidebarMobile() {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const toggleBtn = document.getElementById('sidebar-toggle-btn');
  const closeBtn = document.getElementById('sidebar-close-btn');

  const close = () => {
    sidebar?.classList.remove('open');
    backdrop?.classList.remove('open');
  };
  const open = () => {
    sidebar?.classList.add('open');
    backdrop?.classList.add('open');
  };
  toggleBtn?.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  backdrop?.addEventListener('click', close);
  return close;
}

function initLoginPage() {
  API.get('/api/auth/config').catch(() => {});

  const params = new URLSearchParams(window.location.search);
  let activeType = params.get('type') === 'mentor' ? 'mentor' : 'student';

  const tabStudent = document.getElementById('tab-student-login');
  const tabMentor = document.getElementById('tab-mentor-login');
  const titleEl = document.getElementById('login-title');
  const subtitleEl = document.getElementById('login-subtitle');
  const form = document.getElementById('login-form');
  const emailInput = document.getElementById('login-email');
  const passwordInput = document.getElementById('login-password');
  const togglePwdBtn = document.getElementById('toggle-password-btn');
  const alertBox = document.getElementById('login-alert');
  const submitBtn = document.getElementById('login-submit-btn');

  const setType = (type) => {
    activeType = type;
    tabStudent.classList.toggle('active', type === 'student');
    tabMentor.classList.toggle('active', type === 'mentor');
    if (type === 'student') {
      titleEl.textContent = 'Student Login';
      subtitleEl.textContent = 'Sign in as a first-year engineering student (Sem 1–2).';
      submitBtn.textContent = 'Sign In as Student';
    } else {
      titleEl.textContent = 'Mentor Login';
      subtitleEl.textContent = 'Sign in as a 2nd, 3rd, or 4th-year mentor (Sem 3–8).';
      submitBtn.textContent = 'Sign In as Mentor';
    }
    alertBox.className = 'hidden';
  };

  tabStudent?.addEventListener('click', () => setType('student'));
  tabMentor?.addEventListener('click', () => setType('mentor'));
  setType(activeType);

  togglePwdBtn?.addEventListener('click', () => {
    const isPwd = passwordInput.type === 'password';
    passwordInput.type = isPwd ? 'text' : 'password';
    togglePwdBtn.textContent = isPwd ? 'Hide' : 'Show';
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.className = 'hidden';

    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    if (!email || !password) {
      alertBox.textContent = 'Please enter both your email address and password.';
      alertBox.className = 'alert alert-danger';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in...';

    try {
      const result = await API.post('/api/auth/login', {
        email,
        password,
        loginType: activeType
      });
      showToast('Signed in successfully!', 'success', 1200);
      setTimeout(() => {
        window.location.href = result.redirectTo;
      }, 200);
    } catch (error) {
      alertBox.textContent = error.message || 'Invalid email or password.';
      alertBox.className = 'alert alert-danger';
      submitBtn.disabled = false;
      submitBtn.textContent = activeType === 'student' ? 'Sign In as Student' : 'Sign In as Mentor';
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.getElementById('nav-links');
  menuBtn?.addEventListener('click', () => navLinks?.classList.toggle('open'));

  const page = document.body.dataset.page;
  if (page === 'login') {
    initLoginPage();
  } else if (page === 'landing') {
    API.get('/api/auth/me')
      .then((data) => {
        const dashBtn = document.getElementById('nav-dashboard-link');
        if (dashBtn && data.redirectTo) {
          dashBtn.href = data.redirectTo;
          dashBtn.classList.remove('hidden');
          document.getElementById('nav-login-link')?.classList.add('hidden');
        }
      })
      .catch(() => {});
  }
  refreshIcons();
});

window.requireRoleSession = requireRoleSession;
window.logoutUser = logoutUser;
window.setupSidebarMobile = setupSidebarMobile;
