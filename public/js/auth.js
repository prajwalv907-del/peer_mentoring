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

function openEditProfileModal(user, onUpdated) {
  const isMentor = user.role === 'mentor';
  const yearSemMap = { 1: [1, 2], 2: [3, 4], 3: [5, 6], 4: [7, 8] };
  const allowedYears = isMentor ? [2, 3, 4] : [1];

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" style="max-width:540px;">
      <div class="modal-header">
        <h3>Update Profile</h3>
        <button type="button" class="modal-close" data-close aria-label="Close">×</button>
      </div>
      <form id="edit-profile-form">
        <div class="modal-body">
          <div id="edit-profile-error" class="alert alert-danger hidden"></div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="ep-name">Name <span class="required">*</span></label>
              <input type="text" id="ep-name" class="form-control" maxlength="120" value="${escapeHtml(user.name)}" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="ep-usn">USN Number <span class="required">*</span></label>
              <input type="text" id="ep-usn" class="form-control" maxlength="20" value="${escapeHtml(user.usn || '')}" required />
            </div>
            <div class="form-group full-width">
              <label class="form-label" for="ep-email">Gmail Address</label>
              <input type="email" id="ep-email" class="form-control" value="${escapeHtml(user.email || '')}" readonly />
              <span class="form-hint">Email address cannot be changed.</span>
            </div>
            <div class="form-group">
              <label class="form-label" for="ep-department">Department <span class="required">*</span></label>
              <input type="text" id="ep-department" class="form-control" maxlength="120" value="${escapeHtml(user.department || '')}" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="ep-section">Section <span class="required">*</span></label>
              <input type="text" id="ep-section" class="form-control" maxlength="10" value="${escapeHtml(user.section || '')}" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="ep-year">Current Year <span class="required">*</span></label>
              <select id="ep-year" class="form-control" required>
                ${allowedYears.map((y) => `<option value="${y}" ${Number(user.currentYear) === y ? 'selected' : ''}>Year ${y}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="ep-semester">Semester <span class="required">*</span></label>
              <select id="ep-semester" class="form-control" required></select>
            </div>
            ${
              isMentor
                ? `
              <div class="form-group full-width">
                <label class="form-label" for="ep-skills">Skills</label>
                <input type="text" id="ep-skills" class="form-control" value="${escapeHtml((user.skills || []).join(', '))}" placeholder="e.g. C, Python, Data Structures" />
                <span class="form-hint">Comma-separated list displayed to students.</span>
              </div>
              <div class="form-group full-width">
                <label class="form-label" for="ep-expertise">Areas of Expertise</label>
                <input type="text" id="ep-expertise" class="form-control" value="${escapeHtml((user.expertise || []).join(', '))}" placeholder="e.g. Placement Prep, Labs, Career Guidance" />
                <span class="form-hint">Comma-separated list displayed to students.</span>
              </div>
            `
                : ''
            }
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="submit" id="ep-save-btn" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    </div>
  `;

  const yearSelect = backdrop.querySelector('#ep-year');
  const semSelect = backdrop.querySelector('#ep-semester');
  const usnInput = backdrop.querySelector('#ep-usn');
  const secInput = backdrop.querySelector('#ep-section');
  const errBox = backdrop.querySelector('#edit-profile-error');
  const saveBtn = backdrop.querySelector('#ep-save-btn');

  const syncSemesters = (preferredSem) => {
    const sems = yearSemMap[Number(yearSelect.value)] || [];
    semSelect.innerHTML = sems
      .map((s) => `<option value="${s}" ${Number(preferredSem) === s ? 'selected' : ''}>Semester ${s}</option>`)
      .join('');
  };

  syncSemesters(user.semester);
  yearSelect.addEventListener('change', () => syncSemesters(null));
  usnInput.addEventListener('input', () => {
    usnInput.value = usnInput.value.toUpperCase().replace(/\s+/g, '');
  });
  secInput.addEventListener('input', () => {
    secInput.value = secInput.value.toUpperCase();
  });

  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });

  backdrop.querySelector('#edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const payload = {
      name: backdrop.querySelector('#ep-name').value.trim(),
      usn: usnInput.value.trim().toUpperCase(),
      department: backdrop.querySelector('#ep-department').value.trim(),
      section: secInput.value.trim().toUpperCase(),
      currentYear: Number(yearSelect.value),
      semester: Number(semSelect.value)
    };
    if (isMentor) {
      payload.skills = backdrop.querySelector('#ep-skills').value;
      payload.expertise = backdrop.querySelector('#ep-expertise').value;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      const res = await API.put('/api/users/profile', payload);
      showToast(res.message || 'Profile updated successfully.', 'success');
      if (typeof onUpdated === 'function') onUpdated(res.user);
      close();
    } catch (err) {
      errBox.textContent = err.message || 'Unable to update profile.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
}

window.requireRoleSession = requireRoleSession;
window.logoutUser = logoutUser;
window.setupSidebarMobile = setupSidebarMobile;
window.openEditProfileModal = openEditProfileModal;
