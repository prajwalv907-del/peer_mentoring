/* ==========================================================================
   CampusBridge — Registration (Strict Year <-> Semester Validation)
   ========================================================================== */

const YEAR_SEMESTERS = {
  1: [1, 2],
  2: [3, 4],
  3: [5, 6],
  4: [7, 8]
};

function showRegError(el, msg) {
  el.textContent = msg;
  el.classList.remove('hidden');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

document.addEventListener('DOMContentLoaded', () => {
  if (document.body.dataset.page !== 'registration') return;

  API.get('/api/auth/config').catch(() => {});
  API.get('/api/auth/me')
    .then((data) => {
      if (data.redirectTo) window.location.href = data.redirectTo;
    })
    .catch(() => {});

  const form = document.getElementById('registration-form');
  const yearSelect = document.getElementById('reg-year');
  const semesterSelect = document.getElementById('reg-semester');
  const rolePreview = document.getElementById('reg-role-preview');
  const mentorFields = document.getElementById('mentor-extra-fields');
  const usnInput = document.getElementById('reg-usn');
  const sectionInput = document.getElementById('reg-section');
  const errorEl = document.getElementById('reg-error');
  const submitBtn = document.getElementById('reg-submit-btn');

  const updateYearDependentFields = () => {
    const year = Number(yearSelect.value);
    if (!YEAR_SEMESTERS[year]) {
      semesterSelect.innerHTML = '<option value="">Select year first</option>';
      semesterSelect.disabled = true;
      rolePreview.textContent = 'Select your current year to see your assigned role.';
      mentorFields.classList.add('hidden');
      return;
    }

    const sems = YEAR_SEMESTERS[year];
    semesterSelect.disabled = false;
    semesterSelect.innerHTML =
      '<option value="">Select semester</option>' +
      sems.map((s) => `<option value="${s}">Semester ${s}</option>`).join('');

    if (year === 1) {
      rolePreview.textContent = 'Assigned role: Student (First-Year Engineering Student)';
      mentorFields.classList.add('hidden');
    } else {
      rolePreview.textContent = `Assigned role: Mentor (Year ${year} Senior Student)`;
      mentorFields.classList.remove('hidden');
    }
  };

  yearSelect.addEventListener('change', updateYearDependentFields);
  updateYearDependentFields();

  usnInput.addEventListener('input', () => {
    usnInput.value = usnInput.value.toUpperCase().replace(/\s+/g, '');
  });
  sectionInput.addEventListener('input', () => {
    sectionInput.value = sectionInput.value.toUpperCase();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.add('hidden');

    const password = document.getElementById('reg-password').value;
    const confirmPassword = document.getElementById('reg-confirm-password').value;

    const payload = {
      name: document.getElementById('reg-name').value.trim(),
      usn: usnInput.value.trim().toUpperCase(),
      currentYear: Number(yearSelect.value),
      semester: Number(semesterSelect.value),
      email: document.getElementById('reg-email').value.trim().toLowerCase(),
      department: document.getElementById('reg-department').value.trim(),
      section: sectionInput.value.trim().toUpperCase(),
      password,
      skills: document.getElementById('reg-skills').value,
      expertise: document.getElementById('reg-expertise').value
    };

    if (payload.name.length < 2) return showRegError(errorEl, 'Please enter your full name.');
    if (!/^[A-Z0-9]{5,20}$/.test(payload.usn)) {
      return showRegError(errorEl, 'USN must be 5 to 20 alphanumeric characters.');
    }
    if (!YEAR_SEMESTERS[payload.currentYear]) {
      return showRegError(errorEl, 'Please select your current academic year.');
    }
    if (!YEAR_SEMESTERS[payload.currentYear].includes(payload.semester)) {
      return showRegError(errorEl, 'Selected semester does not match your current year.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      return showRegError(errorEl, 'Please enter a valid Gmail/email address.');
    }
    if (!payload.department) return showRegError(errorEl, 'Department is required.');
    if (!payload.section) return showRegError(errorEl, 'Section is required.');
    if (password.length < 8) return showRegError(errorEl, 'Password must be at least 8 characters.');
    if (password !== confirmPassword) return showRegError(errorEl, 'Passwords do not match.');

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating account...';

    try {
      const result = await API.post('/api/auth/register', payload);
      showToast(result.message || 'Account created!', 'success', 1500);
      setTimeout(() => {
        window.location.href = result.redirectTo;
      }, 300);
    } catch (err) {
      showRegError(errorEl, err.message || 'Registration failed.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Account';
    }
  });
});
