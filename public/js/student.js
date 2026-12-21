/* ==========================================================================
   CampusBridge — Student Dashboard (5 Options: Home, Search, Messages, My Lessons, History)
   ========================================================================== */

let studentUser = null;
let chatWidget = null;
let currentResourceCategory = '';
let currentLessonTab = 'upcoming';
let currentHistoryTab = 'booked';
let cachedSessions = [];
let cachedHistory = null;
let mentorDeptsLoaded = false;

const SECTION_TITLES = {
  home: 'Home',
  search: 'Search — Find a Mentor',
  messages: 'Messages',
  lessons: 'My Lessons',
  history: 'History'
};

function switchSection(sectionKey, closeMobileSidebar) {
  document.querySelectorAll('.sidebar-link[data-section]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.section === sectionKey);
  });
  document.querySelectorAll('.dashboard-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `section-${sectionKey}`);
  });
  document.getElementById('topbar-title').textContent = SECTION_TITLES[sectionKey] || 'Home';
  if (typeof closeMobileSidebar === 'function') closeMobileSidebar();

  if (sectionKey === 'home') loadResources();
  if (sectionKey === 'search') loadMentors();
  if (sectionKey === 'messages') chatWidget?.loadConnections();
  if (sectionKey === 'lessons') loadLessons();
  if (sectionKey === 'history') loadHistory();
}

/* ---------- 1. HOME: Academic Resources ---------- */
async function loadResources() {
  const container = document.getElementById('resources-list');
  container.innerHTML = '<p class="text-muted">Loading resources...</p>';

  const params = new URLSearchParams({ limit: '60' });
  if (currentResourceCategory) params.set('category', currentResourceCategory);
  const q = document.getElementById('res-search').value.trim();
  if (q) params.set('search', q);
  const fmt = document.getElementById('res-format').value;
  if (fmt) params.set('format', fmt);

  try {
    const data = await API.get(`/api/resources?${params.toString()}`);
    const items = data.resources || [];

    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="book-open"></i></div>
          <h3>No resources found</h3>
          <p>Try choosing another category or clearing your search filter.</p>
        </div>
      `;
      refreshIcons();
      return;
    }

    container.innerHTML = `<div class="cards-grid">${items
      .map(
        (r) => `
        <article class="resource-card">
          <div class="resource-card-top">
            <span class="badge ${formatBadgeClass(r.format)}">${escapeHtml(r.format.toUpperCase())}</span>
            <span class="badge badge-neutral">${escapeHtml(r.categoryLabel)}</span>
          </div>
          <h4 class="resource-title">${escapeHtml(r.title)}</h4>
          <p class="resource-subject">${escapeHtml(r.subject)}</p>
          ${r.description ? `<p class="resource-desc">${escapeHtml(r.description)}</p>` : ''}
          <div class="resource-meta">
            <span><i data-lucide="user"></i>${escapeHtml(r.uploadedBy?.name || 'Mentor')}</span>
            <span><i data-lucide="calendar"></i>${escapeHtml(formatDate(r.createdAt))}</span>
            ${r.fileSize ? `<span>${escapeHtml(formatFileSize(r.fileSize))}</span>` : ''}
          </div>
          <div class="resource-actions">
            <button type="button" class="btn btn-primary btn-sm" data-view-res="${escapeHtml(r.id)}">
              <i data-lucide="${r.isUploaded ? 'eye' : 'external-link'}"></i>${r.isUploaded ? 'View' : 'Open Link'}
            </button>
            ${
              r.downloadUrl
                ? `<a href="${escapeHtml(safeUrl(r.downloadUrl))}" class="btn btn-secondary btn-sm"><i data-lucide="download"></i>Download</a>`
                : ''
            }
          </div>
        </article>
      `
      )
      .join('')}</div>`;

    container.querySelectorAll('[data-view-res]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const resObj = items.find((x) => String(x.id) === btn.dataset.viewRes);
        if (resObj) openResourcePreview(resObj);
      });
    });
    refreshIcons();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- 2. SEARCH: Mentors, Requests & Session Booking ---------- */
function openRequestModal(mentor) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Request Mentoring — ${escapeHtml(mentor.name)}</h3>
        <button type="button" class="modal-close" data-close>×</button>
      </div>
      <form id="send-req-form">
        <div class="modal-body">
          <p class="text-secondary" style="font-size:0.9rem;">
            Explain why you would like to connect with ${escapeHtml(mentor.name)}. Once accepted, you can chat and book mentoring sessions.
          </p>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="req-reason-input">Reason for Request <span class="required">*</span></label>
            <textarea id="req-reason-input" class="form-control" rows="4" maxlength="1000" placeholder="e.g. Need guidance with C pointers, semester exam preparation, and internship planning." required></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Send Request</button>
        </div>
      </form>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });
  backdrop.querySelector('#send-req-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = backdrop.querySelector('#req-reason-input').value.trim();
    if (reason.length < 5) {
      showToast('Please enter at least 5 characters explaining your request.', 'warning');
      return;
    }
    try {
      const res = await API.post('/api/requests', { mentorId: mentor.id, reason });
      showToast(res.message || 'Mentoring request sent!', 'success');
      close();
      loadMentors();
    } catch (err) {
      showToast(err.message || 'Unable to send request.', 'error');
    }
  });
  document.body.appendChild(backdrop);
  backdrop.querySelector('#req-reason-input')?.focus();
}

function openBookSessionModal(mentor) {
  const today = new Date().toISOString().split('T')[0];
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Book Mentoring Session</h3>
        <button type="button" class="modal-close" data-close>×</button>
      </div>
      <form id="book-session-form">
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label">Mentor</label>
            <input type="text" class="form-control" value="${escapeHtml(mentor.name)}" readonly />
          </div>
          <div class="form-group">
            <label class="form-label" for="sess-category">Session Category <span class="required">*</span></label>
            <select id="sess-category" class="form-control" required>
              <option value="">Select category</option>
              ${SESSION_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="sess-date">Date <span class="required">*</span></label>
              <input type="date" id="sess-date" class="form-control" min="${today}" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="sess-time">Time <span class="required">*</span></label>
              <input type="time" id="sess-time" class="form-control" required />
            </div>
          </div>
          <div class="form-group" style="margin-top:1rem;margin-bottom:0;">
            <label class="form-label" for="sess-topic">Topic / Reason <span class="required">*</span></label>
            <textarea id="sess-topic" class="form-control" rows="3" maxlength="300" placeholder="What would you like to discuss?" required></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Book Session</button>
        </div>
      </form>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });
  backdrop.querySelector('#book-session-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        mentorId: mentor.id,
        category: backdrop.querySelector('#sess-category').value,
        date: backdrop.querySelector('#sess-date').value,
        time: backdrop.querySelector('#sess-time').value,
        topic: backdrop.querySelector('#sess-topic').value.trim()
      };
      const res = await API.post('/api/sessions', payload);
      showToast(res.message || 'Session booked!', 'success');
      close();
    } catch (err) {
      showToast(err.message || 'Unable to book session.', 'error');
    }
  });
  document.body.appendChild(backdrop);
}

async function loadMentors() {
  const grid = document.getElementById('mentors-grid');
  grid.innerHTML = '<p class="text-muted">Loading mentors...</p>';

  const params = new URLSearchParams();
  const q = document.getElementById('mentor-search').value.trim();
  const dept = document.getElementById('mentor-dept').value;
  const year = document.getElementById('mentor-year').value;
  if (q) params.set('search', q);
  if (dept) params.set('department', dept);
  if (year) params.set('year', year);

  try {
    const data = await API.get(`/api/users/mentors?${params.toString()}`);
    const mentors = data.mentors || [];

    if (!mentorDeptsLoaded && data.departments) {
      mentorDeptsLoaded = true;
      const sel = document.getElementById('mentor-dept');
      sel.innerHTML =
        '<option value="">All Departments</option>' +
        data.departments.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    }

    if (mentors.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <div class="empty-state-icon"><i data-lucide="users"></i></div>
          <h3>No mentors found</h3>
          <p>No mentors match your search criteria yet.</p>
        </div>
      `;
      refreshIcons();
      return;
    }

    grid.innerHTML = mentors
      .map((m) => {
        const reqStatus = m.request ? m.request.status : null;
        let actionHtml = '';
        if (reqStatus === 'accepted') {
          actionHtml = `
            <span class="badge badge-success" style="margin-bottom:0.5rem;">Accepted</span>
            <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" data-open-chat="${escapeHtml(m.id)}"><i data-lucide="message-square"></i>Chat</button>
              <button type="button" class="btn btn-soft btn-sm" data-book-mentor="${escapeHtml(m.id)}"><i data-lucide="calendar-plus"></i>Book Session</button>
            </div>
          `;
        } else if (reqStatus === 'pending') {
          actionHtml = `<span class="badge badge-warning">Request Pending</span>`;
        } else {
          actionHtml = `
            ${reqStatus === 'rejected' ? '<div style="margin-bottom:0.45rem;"><span class="badge badge-danger">Previously Rejected</span></div>' : ''}
            <button type="button" class="btn btn-primary btn-sm btn-block" data-req-mentor="${escapeHtml(m.id)}">
              <i data-lucide="user-plus"></i>Send Mentoring Request
            </button>
          `;
        }

        const skillsHtml = (m.skills || []).map((s) => `<span class="tag">${escapeHtml(s)}</span>`).join('');
        const expHtml = (m.expertise || []).map((e) => `<span class="badge badge-primary">${escapeHtml(e)}</span>`).join('');

        return `
          <article class="mentor-card">
            <div class="mentor-header">
              ${renderAvatar(m.name)}
              <div>
                <h4 class="mentor-name">${escapeHtml(m.name)}</h4>
                <div class="mentor-meta">${escapeHtml(m.department)} · Year ${escapeHtml(m.currentYear)}</div>
                ${renderStars(m.averageRating, m.ratingCount)}
              </div>
            </div>
            ${skillsHtml ? `<div><div class="text-muted" style="font-size:0.76rem;font-weight:600;margin-bottom:0.25rem;">Skills</div><div class="tag-list">${skillsHtml}</div></div>` : ''}
            ${expHtml ? `<div><div class="text-muted" style="font-size:0.76rem;font-weight:600;margin-bottom:0.25rem;">Areas of Expertise</div><div class="tag-list">${expHtml}</div></div>` : ''}
            <div style="margin-top:auto;padding-top:0.5rem;border-top:1px solid var(--border);">
              ${actionHtml}
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-req-mentor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = mentors.find((x) => String(x.id) === btn.dataset.reqMentor);
        if (m) openRequestModal(m);
      });
    });
    grid.querySelectorAll('[data-book-mentor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = mentors.find((x) => String(x.id) === btn.dataset.bookMentor);
        if (m) openBookSessionModal(m);
      });
    });
    grid.querySelectorAll('[data-open-chat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        switchSection('messages');
        await chatWidget.selectPeer(btn.dataset.openChat);
      });
    });
    refreshIcons();
  } catch (err) {
    grid.innerHTML = `<div class="alert alert-danger" style="grid-column:1 / -1;">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- 4. MY LESSONS + Session Rating ---------- */
function openRateSessionModal(session) {
  let selectedRating = 0;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Rate Session</h3>
        <button type="button" class="modal-close" data-close>×</button>
      </div>
      <form id="rate-form">
        <div class="modal-body">
          <p class="text-secondary" style="font-size:0.9rem;">
            Share your feedback for <strong>${escapeHtml(session.topic)}</strong> with ${escapeHtml(session.mentor?.name || 'Mentor')}.
          </p>
          <div class="form-group">
            <label class="form-label">Star Rating (1 to 5) <span class="required">*</span></label>
            <div class="star-picker" id="star-picker">
              ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-picker-btn" data-star="${n}" aria-label="${n} stars">★</button>`).join('')}
            </div>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="rate-feedback">Written Feedback</label>
            <textarea id="rate-feedback" class="form-control" rows="3" maxlength="1000" placeholder="How helpful was this mentoring session?"></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Submit Rating</button>
        </div>
      </form>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });
  backdrop.querySelectorAll('.star-picker-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedRating = Number(btn.dataset.star);
      backdrop.querySelectorAll('.star-picker-btn').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.star) <= selectedRating);
      });
    });
  });
  backdrop.querySelector('#rate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (selectedRating < 1 || selectedRating > 5) {
      showToast('Please select a rating between 1 and 5 stars.', 'warning');
      return;
    }
    const feedback = backdrop.querySelector('#rate-feedback').value.trim();
    try {
      const res = await API.post(`/api/sessions/${encodeURIComponent(session.id)}/rate`, {
        rating: selectedRating,
        feedback
      });
      showToast(res.message || 'Rating submitted!', 'success');
      close();
      loadLessons();
    } catch (err) {
      showToast(err.message || 'Unable to submit rating.', 'error');
    }
  });
  document.body.appendChild(backdrop);
}

function renderLessons() {
  const container = document.getElementById('lessons-container');
  let list = cachedSessions;
  if (currentLessonTab === 'upcoming') {
    list = cachedSessions.filter((s) => s.isUpcoming);
  } else if (currentLessonTab === 'scheduled') {
    list = cachedSessions.filter((s) => s.status === 'scheduled' || s.status === 'in-progress');
  } else {
    list = cachedSessions.filter((s) => s.status === 'completed');
  }

  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><i data-lucide="calendar"></i></div>
        <h3>No sessions in this view</h3>
        <p>Book a mentoring session with an accepted mentor from the Search tab.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = `<div class="cards-grid">${list
    .map((s) => {
      const statusBadgeClass =
        s.status === 'completed'
          ? 'badge-success'
          : s.status === 'in-progress'
            ? 'badge-primary'
            : 'badge-warning';
      const statusLabel =
        s.status === 'in-progress'
          ? 'In Progress'
          : s.status === 'completed'
            ? 'Completed'
            : 'Scheduled';

      return `
      <article class="card">
        <div class="resource-card-top" style="margin-bottom:0.6rem;">
          <span class="badge badge-primary">${escapeHtml(s.category)}</span>
          <span class="badge ${statusBadgeClass}">${escapeHtml(statusLabel)}</span>
        </div>
        <h4 style="margin:0 0 0.3rem;">${escapeHtml(s.topic)}</h4>
        <div class="text-secondary" style="font-size:0.88rem;margin-bottom:0.5rem;">
          Mentor: <strong>${escapeHtml(s.mentor?.name || 'Mentor')}</strong> (${escapeHtml(s.mentor?.department || '')})
        </div>
        <div class="text-muted" style="font-size:0.84rem;display:flex;gap:0.9rem;flex-wrap:wrap;margin-bottom:0.75rem;">
          <span>${escapeHtml(formatDate(s.date))}</span>
          <span>${escapeHtml(formatTime24To12(s.time))}</span>
          ${s.durationSeconds ? `<span>Duration: ${escapeHtml(formatDuration(s.durationSeconds))}</span>` : ''}
          ${s.attendanceStatus !== 'unmarked' ? `<span class="badge ${s.attendanceStatus === 'present' ? 'badge-success' : 'badge-danger'}">${s.attendanceStatus === 'present' ? 'Attended' : 'Missed'}</span>` : ''}
        </div>
        ${
          s.status === 'in-progress'
            ? `<div style="margin-bottom:0.5rem;">
                 <a href="/video-call.html?sessionId=${encodeURIComponent(s.id)}" class="btn btn-success btn-sm">
                   <i data-lucide="video"></i>Join Session
                 </a>
               </div>`
            : s.status === 'scheduled'
              ? `<p class="text-muted" style="font-size:0.82rem;margin:0 0 0.5rem;">Waiting for mentor to start the session.</p>`
              : ''
        }
        ${s.myRating ? `<div>${renderStars(s.myRating.rating)}${s.myRating.feedback ? `<p class="text-secondary" style="font-size:0.84rem;margin:0.3rem 0 0;">"${escapeHtml(s.myRating.feedback)}"</p>` : ''}</div>` : ''}
        ${s.canRate ? `<button type="button" class="btn btn-primary btn-sm" data-rate-session="${escapeHtml(s.id)}">Rate Session</button>` : ''}
      </article>
    `;
    })
    .join('')}</div>`;

  container.querySelectorAll('[data-rate-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = cachedSessions.find((x) => String(x.id) === btn.dataset.rateSession);
      if (s) openRateSessionModal(s);
    });
  });
  refreshIcons();
}

async function loadLessons() {
  const container = document.getElementById('lessons-container');
  container.innerHTML = '<p class="text-muted">Loading sessions...</p>';
  try {
    const data = await API.get('/api/sessions');
    cachedSessions = data.sessions || [];
    renderLessons();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- 5. HISTORY ---------- */
function renderHistory() {
  const container = document.getElementById('history-container');
  if (!cachedHistory) return;
  const list = cachedHistory[currentHistoryTab] || [];

  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><i data-lucide="history"></i></div>
        <h3>No records yet</h3>
        <p>Your ${escapeHtml(currentHistoryTab)} sessions will appear here automatically once recorded.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Mentor</th>
            <th>Category</th>
            <th>Topic</th>
            <th>Date &amp; Time</th>
            <th>Attendance</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map(
              (s) => `
              <tr>
                <td><strong>${escapeHtml(s.mentor?.name || 'Mentor')}</strong></td>
                <td>${escapeHtml(s.category)}</td>
                <td>${escapeHtml(s.topic)}</td>
                <td>${escapeHtml(formatDate(s.date))} · ${escapeHtml(formatTime24To12(s.time))}</td>
                <td>
                  <span class="badge ${s.attendanceStatus === 'present' ? 'badge-success' : s.attendanceStatus === 'absent' ? 'badge-danger' : 'badge-neutral'}">
                    ${s.attendanceStatus === 'present' ? 'Attended' : s.attendanceStatus === 'absent' ? 'Missed' : 'Pending'}
                  </span>
                </td>
              </tr>
            `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function loadHistory() {
  const container = document.getElementById('history-container');
  container.innerHTML = '<p class="text-muted">Loading history...</p>';
  try {
    const data = await API.get('/api/sessions/history');
    cachedHistory = data;
    document.getElementById('hist-booked-count').textContent = data.summary.bookedCount;
    document.getElementById('hist-attended-count').textContent = data.summary.attendedCount;
    document.getElementById('hist-missed-count').textContent = data.summary.missedCount;
    renderHistory();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- Boot ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  if (document.body.dataset.page !== 'student-dashboard') return;

  const user = await requireRoleSession('student');
  if (!user) return;
  studentUser = user;

  const closeSidebar = setupSidebarMobile();
  const applyUserUi = (u) => {
    document.getElementById('user-avatar').textContent = u.name.trim().split(/\s+/).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
    document.getElementById('user-name').textContent = u.name;
    document.getElementById('user-meta').textContent = `Year ${u.currentYear} · Sem ${u.semester} · Sec ${u.section}`;
    document.getElementById('topbar-usn').textContent = u.usn;
  };
  applyUserUi(user);
  document.getElementById('edit-student-profile-btn').addEventListener('click', () => {
    openEditProfileModal(studentUser, (updated) => {
      studentUser = updated;
      applyUserUi(updated);
    });
  });
  document.getElementById('logout-btn').addEventListener('click', logoutUser);

  chatWidget = createChatWidget({
    currentUser: user,
    onSessionEvent: (eventType, payload) => {
      if (eventType === 'started') {
        showToast(`${payload.mentorName || 'Your mentor'} started "${payload.topic || 'your session'}". You can join now!`, 'success', 6000);
      } else if (eventType === 'ended') {
        showToast('A mentoring session has ended.', 'info', 4000);
      }
      if (document.getElementById('section-lessons')?.classList.contains('active')) {
        loadLessons();
      }
      if (document.getElementById('section-history')?.classList.contains('active')) {
        loadHistory();
      }
    }
  });
  chatWidget.loadConnections();

  document.querySelectorAll('.sidebar-link[data-section]').forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section, closeSidebar));
  });

  // Home filters
  document.querySelectorAll('#res-category-pills .category-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#res-category-pills .category-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      currentResourceCategory = pill.dataset.category;
      loadResources();
    });
  });
  document.getElementById('res-search').addEventListener('input', debounce(loadResources, 300));
  document.getElementById('res-format').addEventListener('change', loadResources);

  // Search mentors filters
  document.getElementById('mentor-search').addEventListener('input', debounce(loadMentors, 300));
  document.getElementById('mentor-dept').addEventListener('change', loadMentors);
  document.getElementById('mentor-year').addEventListener('change', loadMentors);

  // Lesson & History tabs
  document.querySelectorAll('[data-lesson-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-lesson-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      currentLessonTab = btn.dataset.lessonTab;
      renderLessons();
    });
  });
  document.querySelectorAll('[data-hist-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-hist-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      currentHistoryTab = btn.dataset.histTab;
      renderHistory();
    });
  });

  loadResources();
  refreshIcons();
});
