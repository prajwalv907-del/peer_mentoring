/* ==========================================================================
   CampusBridge — Mentor Dashboard (5 Options: Home, Search, Messages, My Classes, Requests)
   ========================================================================== */

let mentorUser = null;
let chatWidget = null;
let currentResourceCategory = '';
let currentClassTab = 'scheduled';
let cachedClasses = [];
let studentDeptsLoaded = false;

const MENTOR_SECTION_TITLES = {
  home: 'Home',
  search: 'Search — First-Year Students',
  messages: 'Messages',
  classes: 'My Classes & History',
  requests: 'Mentoring Requests'
};

function switchSection(sectionKey, closeMobileSidebar) {
  document.querySelectorAll('.sidebar-link[data-section]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.section === sectionKey);
  });
  document.querySelectorAll('.dashboard-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `section-${sectionKey}`);
  });
  document.getElementById('topbar-title').textContent = MENTOR_SECTION_TITLES[sectionKey] || 'Home';
  if (typeof closeMobileSidebar === 'function') closeMobileSidebar();

  if (sectionKey === 'home') loadResources();
  if (sectionKey === 'search') loadStudents();
  if (sectionKey === 'messages') chatWidget?.loadConnections();
  if (sectionKey === 'classes') loadClasses();
  if (sectionKey === 'requests') loadRequests();
}

/* ---------- Edit Mentor Profile (shared modal) ---------- */
function openEditMentorProfileModal() {
  openEditProfileModal(mentorUser, (updated) => {
    mentorUser = { ...mentorUser, ...updated };
    document.getElementById('user-avatar').textContent = mentorUser.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((x) => x[0].toUpperCase())
      .join('');
    document.getElementById('user-name').textContent = mentorUser.name;
  });
}

/* ---------- 1. HOME: Resources & Upload Modal ---------- */
function openUploadResourceModal() {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" style="max-width:560px;">
      <div class="modal-header">
        <h3>Upload / Publish Academic Resource</h3>
        <button type="button" class="modal-close" data-close>×</button>
      </div>
      <form id="upload-res-form">
        <div class="modal-body">
          <div id="upload-error" class="alert alert-danger hidden"></div>
          <div class="form-group">
            <label class="form-label" for="up-title">Resource Title <span class="required">*</span></label>
            <input type="text" id="up-title" class="form-control" maxlength="180" required />
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="up-category">Category <span class="required">*</span></label>
              <select id="up-category" class="form-control" required>
                ${RESOURCE_CATEGORIES.map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.label)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="up-subject">Subject <span class="required">*</span></label>
              <input type="text" id="up-subject" class="form-control" maxlength="120" placeholder="e.g. C Programming" required />
            </div>
          </div>
          <div class="form-group" style="margin-top:0.85rem;">
            <label class="form-label" for="up-description">Description</label>
            <textarea id="up-description" class="form-control" rows="2" maxlength="1500"></textarea>
          </div>

          <div class="role-switch" style="margin:0.85rem 0;">
            <button type="button" class="role-switch-btn active" id="mode-file-btn">Upload File (Drive)</button>
            <button type="button" class="role-switch-btn" id="mode-url-btn">External URL / Video Link</button>
          </div>

          <div id="upload-file-group" class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="up-file">Select File (PDF, DOC, DOCX, Video) <span class="required">*</span></label>
            <input type="file" id="up-file" class="form-control" accept=".pdf,.doc,.docx,.mp4,.webm,.ogg,.mov" />
            <span class="form-hint">Uploaded directly to the college Google Drive storage account.</span>
          </div>

          <div id="upload-url-group" class="form-group hidden" style="margin-bottom:0;">
            <label class="form-label" for="up-url">External Learning / Video URL <span class="required">*</span></label>
            <input type="url" id="up-url" class="form-control" placeholder="https://..." />
            <div style="margin-top:0.45rem;">
              <select id="up-url-format" class="form-control" style="width:auto;">
                <option value="link">External Learning Link</option>
                <option value="video">Educational Video Link</option>
              </select>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="submit" id="up-submit-btn" class="btn btn-primary">Publish Resource</button>
        </div>
      </form>
    </div>
  `;

  let uploadMode = 'file';
  const modeFileBtn = backdrop.querySelector('#mode-file-btn');
  const modeUrlBtn = backdrop.querySelector('#mode-url-btn');
  const fileGroup = backdrop.querySelector('#upload-file-group');
  const urlGroup = backdrop.querySelector('#upload-url-group');
  const errBox = backdrop.querySelector('#upload-error');
  const submitBtn = backdrop.querySelector('#up-submit-btn');

  modeFileBtn.addEventListener('click', () => {
    uploadMode = 'file';
    modeFileBtn.classList.add('active');
    modeUrlBtn.classList.remove('active');
    fileGroup.classList.remove('hidden');
    urlGroup.classList.add('hidden');
  });
  modeUrlBtn.addEventListener('click', () => {
    uploadMode = 'url';
    modeUrlBtn.classList.add('active');
    modeFileBtn.classList.remove('active');
    urlGroup.classList.remove('hidden');
    fileGroup.classList.add('hidden');
  });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });

  backdrop.querySelector('#upload-res-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const title = backdrop.querySelector('#up-title').value.trim();
    const category = backdrop.querySelector('#up-category').value;
    const subject = backdrop.querySelector('#up-subject').value.trim();
    const description = backdrop.querySelector('#up-description').value.trim();

    submitBtn.disabled = true;
    submitBtn.textContent = uploadMode === 'file' ? 'Uploading...' : 'Publishing...';

    try {
      if (uploadMode === 'file') {
        const fileInput = backdrop.querySelector('#up-file');
        if (!fileInput.files || !fileInput.files[0]) {
          throw new Error('Please choose a file to upload.');
        }
        const fd = new FormData();
        fd.append('title', title);
        fd.append('category', category);
        fd.append('subject', subject);
        fd.append('description', description);
        fd.append('file', fileInput.files[0]);
        await API.post('/api/resources', fd);
      } else {
        const externalUrl = backdrop.querySelector('#up-url').value.trim();
        const format = backdrop.querySelector('#up-url-format').value;
        if (!externalUrl) throw new Error('Please enter an external URL.');
        await API.post('/api/resources', { title, category, subject, description, externalUrl, format });
      }
      showToast('Resource published successfully!', 'success');
      close();
      loadResources();
    } catch (err) {
      errBox.textContent = err.message || 'Upload failed.';
      errBox.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Publish Resource';
    }
  });

  document.body.appendChild(backdrop);
}

async function loadResources() {
  const container = document.getElementById('resources-list');
  container.innerHTML = '<p class="text-muted">Loading resources...</p>';

  const params = new URLSearchParams({ limit: '60' });
  if (currentResourceCategory) params.set('category', currentResourceCategory);
  const q = document.getElementById('res-search').value.trim();
  if (q) params.set('search', q);
  if (document.getElementById('res-only-mine').checked) params.set('mine', 'true');

  try {
    const data = await API.get(`/api/resources?${params.toString()}`);
    document.getElementById('drive-warning').classList.toggle('hidden', Boolean(data.driveConfigured));
    const items = data.resources || [];

    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="upload"></i></div>
          <h3>No resources found</h3>
          <p>Click "Upload Resource" to share notes, PYQs, lab records, observations, or programming guides.</p>
        </div>
      `;
      refreshIcons();
      return;
    }

    container.innerHTML = `<div class="cards-grid">${items
      .map((r) => {
        const isOwner = r.uploadedBy && String(r.uploadedBy.id) === String(mentorUser.id);
        return `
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
            </div>
            <div class="resource-actions">
              <button type="button" class="btn btn-primary btn-sm" data-view-res="${escapeHtml(r.id)}">
                <i data-lucide="${r.isUploaded ? 'eye' : 'external-link'}"></i>${r.isUploaded ? 'View' : 'Open Link'}
              </button>
              ${r.downloadUrl ? `<a href="${escapeHtml(safeUrl(r.downloadUrl))}" class="btn btn-secondary btn-sm"><i data-lucide="download"></i>Download</a>` : ''}
              ${isOwner ? `<button type="button" class="btn btn-danger-outline btn-sm" data-del-res="${escapeHtml(r.id)}" data-del-title="${escapeHtml(r.title)}">Delete</button>` : ''}
            </div>
          </article>
        `;
      })
      .join('')}</div>`;

    container.querySelectorAll('[data-view-res]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = items.find((x) => String(x.id) === btn.dataset.viewRes);
        if (r) openResourcePreview(r);
      });
    });
    container.querySelectorAll('[data-del-res]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await showConfirmDialog({
          title: 'Delete resource?',
          message: `Delete "${btn.dataset.delTitle}"? This removes it for all students.`,
          confirmText: 'Delete'
        });
        if (!ok) return;
        try {
          await API.delete(`/api/resources/${encodeURIComponent(btn.dataset.delRes)}`);
          showToast('Resource deleted.', 'success');
          loadResources();
        } catch (err) {
          showToast(err.message || 'Unable to delete resource.', 'error');
        }
      });
    });
    refreshIcons();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- 2. SEARCH: First-Year Students ---------- */
async function loadStudents() {
  const tbody = document.getElementById('students-tbody');
  tbody.innerHTML = '<tr><td colspan="6" class="text-muted text-center" style="padding:1.5rem;">Loading students...</td></tr>';

  const params = new URLSearchParams();
  const q = document.getElementById('student-search').value.trim();
  const dept = document.getElementById('student-dept').value;
  const sem = document.getElementById('student-sem').value;
  if (q) params.set('search', q);
  if (dept) params.set('department', dept);
  if (sem) params.set('semester', sem);

  try {
    const data = await API.get(`/api/users/students?${params.toString()}`);
    if (!studentDeptsLoaded && data.departments) {
      studentDeptsLoaded = true;
      const sel = document.getElementById('student-dept');
      sel.innerHTML =
        '<option value="">All Departments</option>' +
        data.departments.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    }
    const students = data.students || [];
    if (students.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-muted text-center" style="padding:2rem;">No first-year students found.</td></tr>';
      return;
    }
    tbody.innerHTML = students
      .map(
        (s) => `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td><code>${escapeHtml(s.usn)}</code></td>
          <td>${escapeHtml(s.department)}</td>
          <td>Year ${escapeHtml(s.currentYear)}</td>
          <td>Semester ${escapeHtml(s.semester)}</td>
          <td>${escapeHtml(s.section)}</td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-danger text-center" style="padding:1.5rem;">${escapeHtml(err.message)}</td></tr>`;
  }
}

/* ---------- 4. MY CLASSES (Includes History, Attendance, Ratings & Feedback) ---------- */
function renderClasses() {
  const container = document.getElementById('classes-container');
  const list =
    currentClassTab === 'scheduled'
      ? cachedClasses.filter((c) => c.status === 'scheduled' || c.status === 'in-progress')
      : cachedClasses.filter((c) => c.status === 'completed');

  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon"><i data-lucide="book-open-check"></i></div>
        <h3>No ${currentClassTab === 'scheduled' ? 'scheduled' : 'completed'} sessions yet</h3>
        <p>Sessions booked by your accepted students will appear here.</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = list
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
      <article class="card" style="margin-bottom:1rem;" data-session-card="${escapeHtml(s.id)}">
        <div class="section-bar" style="margin-bottom:0.5rem;">
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;align-items:center;">
            <span class="badge badge-primary">${escapeHtml(s.category)}</span>
            <span class="badge ${statusBadgeClass}">${escapeHtml(statusLabel)}</span>
          </div>
          <span class="text-muted" style="font-size:0.86rem;">${escapeHtml(formatDate(s.date))} · ${escapeHtml(formatTime24To12(s.time))}</span>
        </div>
        <h4 style="margin:0 0 0.75rem;">${escapeHtml(s.topic)}</h4>

        <div style="margin-bottom:0.85rem;">
          <div class="text-muted" style="font-size:0.8rem;font-weight:700;text-transform:uppercase;margin-bottom:0.4rem;">Attendance</div>
          ${(s.students || [])
            .map(
              (st) => `
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.5rem;padding:0.45rem 0;border-bottom:1px solid var(--border);">
                <div>
                  <strong>${escapeHtml(st.name)}</strong>
                  <span class="text-muted" style="font-size:0.82rem;margin-left:0.4rem;">${escapeHtml(st.usn)} · ${escapeHtml(st.department)} · Sem ${escapeHtml(st.semester)}</span>
                  ${st.joinedAt ? `<div class="text-muted" style="font-size:0.78rem;">Joined call at ${escapeHtml(formatTime(st.joinedAt))}</div>` : ''}
                </div>
                <select class="form-control" style="width:auto;padding:0.35rem 0.6rem;font-size:0.85rem;" data-att-student="${escapeHtml(st.id)}" data-att-session="${escapeHtml(s.id)}">
                  <option value="" ${st.attendanceStatus === 'unmarked' ? 'selected' : ''}>Not Marked</option>
                  <option value="present" ${st.attendanceStatus === 'present' ? 'selected' : ''}>Present (Attended)</option>
                  <option value="absent" ${st.attendanceStatus === 'absent' ? 'selected' : ''}>Absent (Did Not Attend)</option>
                </select>
              </div>
            `
            )
            .join('')}
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:${s.status === 'completed' || s.ratings.length ? '0.85rem' : '0'};">
          ${
            s.status === 'scheduled'
              ? `<button type="button" class="btn btn-primary btn-sm" data-start-sess="${escapeHtml(s.id)}"><i data-lucide="video"></i>Start Session</button>`
              : s.status === 'in-progress'
                ? `<a href="/video-call.html?sessionId=${encodeURIComponent(s.id)}" class="btn btn-primary btn-sm"><i data-lucide="video"></i>Rejoin Session</a>
                   <button type="button" class="btn btn-danger-outline btn-sm" data-end-sess="${escapeHtml(s.id)}">End Session</button>`
                : ''
          }
          <button type="button" class="btn btn-secondary btn-sm" data-save-att="${escapeHtml(s.id)}">Save Attendance</button>
          ${s.status !== 'completed' ? `<button type="button" class="btn btn-success btn-sm" data-complete-sess="${escapeHtml(s.id)}">Mark Completed</button>` : ''}
        </div>

        ${
          s.status === 'completed'
            ? `
          <div style="background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);padding:0.85rem;font-size:0.88rem;">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.65rem;">
              <div><span class="text-muted">Duration</span><div style="font-weight:700;">${escapeHtml(formatDuration(s.durationSeconds))}</div></div>
              <div><span class="text-muted">Attended Count</span><div style="font-weight:700;">${escapeHtml(s.attendedCount)}</div></div>
              <div><span class="text-muted">Attended</span><div>${s.attendedStudents.length ? escapeHtml(s.attendedStudents.join(', ')) : 'None'}</div></div>
              <div><span class="text-muted">Did Not Attend</span><div>${s.absentStudents.length ? escapeHtml(s.absentStudents.join(', ')) : 'None'}</div></div>
            </div>
            ${
              s.ratings.length
                ? `<div style="margin-top:0.75rem;padding-top:0.65rem;border-top:1px solid var(--border);">
                     <div class="text-muted" style="font-size:0.78rem;font-weight:700;text-transform:uppercase;margin-bottom:0.35rem;">Student Ratings &amp; Feedback</div>
                     ${s.ratings
                       .map(
                         (rt) => `
                         <div style="margin-bottom:0.45rem;">
                           <strong>${escapeHtml(rt.studentName)}</strong> · ${renderStars(rt.rating)}
                           ${rt.feedback ? `<div class="text-secondary" style="font-size:0.86rem;">"${escapeHtml(rt.feedback)}"</div>` : ''}
                         </div>
                       `
                       )
                       .join('')}
                   </div>`
                : `<div class="text-muted" style="margin-top:0.65rem;font-size:0.84rem;">No student ratings submitted yet.</div>`
            }
          </div>
        `
            : ''
        }
      </article>
    `;
    })
    .join('');

  const collectAttendance = (sessionId) => {
    const entries = [];
    container.querySelectorAll(`[data-att-session="${sessionId}"]`).forEach((sel) => {
      if (sel.value === 'present' || sel.value === 'absent') {
        entries.push({ studentId: sel.dataset.attStudent, status: sel.value });
      }
    });
    return entries;
  };

  container.querySelectorAll('[data-start-sess]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.startSess;
      btn.disabled = true;
      btn.textContent = 'Starting...';
      try {
        await API.patch(`/api/sessions/${encodeURIComponent(sid)}/start`, {});
        window.location.href = `/video-call.html?sessionId=${encodeURIComponent(sid)}`;
      } catch (err) {
        showToast(err.message || 'Unable to start session.', 'error');
        btn.disabled = false;
        btn.textContent = 'Start Session';
      }
    });
  });

  container.querySelectorAll('[data-end-sess]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.endSess;
      const ok = await showConfirmDialog({
        title: 'End live session?',
        message: 'This will mark the session as completed, record attendance, and disconnect any active video call.',
        confirmText: 'End Session'
      });
      if (!ok) return;
      try {
        const res = await API.patch(`/api/sessions/${encodeURIComponent(sid)}/end`, {
          attendance: collectAttendance(sid)
        });
        showToast(res.message || 'Session ended.', 'success');
        loadClasses();
        refreshProfileRating();
      } catch (err) {
        showToast(err.message || 'Unable to end session.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-save-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.saveAtt;
      try {
        const res = await API.patch(`/api/sessions/${encodeURIComponent(sid)}/manage`, {
          attendance: collectAttendance(sid),
          markCompleted: false
        });
        showToast(res.message || 'Attendance saved.', 'success');
        loadClasses();
      } catch (err) {
        showToast(err.message || 'Unable to save attendance.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-complete-sess]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sid = btn.dataset.completeSess;
      try {
        const res = await API.patch(`/api/sessions/${encodeURIComponent(sid)}/manage`, {
          attendance: collectAttendance(sid),
          markCompleted: true
        });
        showToast(res.message || 'Session marked completed!', 'success');
        loadClasses();
        refreshProfileRating();
      } catch (err) {
        showToast(err.message || 'Unable to complete session.', 'error');
      }
    });
  });

  refreshIcons();
}

async function loadClasses() {
  const container = document.getElementById('classes-container');
  container.innerHTML = '<p class="text-muted">Loading classes...</p>';
  try {
    const data = await API.get('/api/sessions');
    cachedClasses = data.sessions || [];
    document.getElementById('cls-scheduled-count').textContent = cachedClasses.filter(
      (c) => c.status === 'scheduled' || c.status === 'in-progress'
    ).length;
    document.getElementById('cls-completed-count').textContent = cachedClasses.filter((c) => c.status === 'completed').length;
    renderClasses();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------- 5. REQUESTS ---------- */
async function loadRequests() {
  const container = document.getElementById('requests-container');
  container.innerHTML = '<p class="text-muted">Loading requests...</p>';

  const status = document.getElementById('req-status-filter').value;
  const query = status ? `?status=${encodeURIComponent(status)}` : '';

  try {
    const data = await API.get(`/api/requests${query}`);
    const requests = data.requests || [];

    const pendingCount = requests.filter((r) => r.status === 'pending').length;
    if (!status) {
      const badge = document.getElementById('nav-requests-badge');
      badge.textContent = String(pendingCount);
      badge.classList.toggle('hidden', pendingCount === 0);
    }

    if (requests.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="inbox"></i></div>
          <h3>No mentoring requests</h3>
          <p>Incoming requests from first-year students will appear here.</p>
        </div>
      `;
      refreshIcons();
      return;
    }

    container.innerHTML = requests
      .map(
        (r) => `
        <article class="card" style="margin-bottom:0.85rem;">
          <div class="section-bar" style="margin-bottom:0.5rem;">
            <div>
              <strong style="font-size:1.02rem;">${escapeHtml(r.student?.name || 'Student')}</strong>
              <div class="text-muted" style="font-size:0.84rem;">
                ${escapeHtml(r.student?.usn || '')} · ${escapeHtml(r.student?.department || '')} · Year ${escapeHtml(r.student?.currentYear || '')} · Sem ${escapeHtml(r.student?.semester || '')} · Sec ${escapeHtml(r.student?.section || '')}
              </div>
            </div>
            <span class="badge ${r.status === 'accepted' ? 'badge-success' : r.status === 'rejected' ? 'badge-danger' : 'badge-warning'}" style="text-transform:capitalize;">${escapeHtml(r.status)}</span>
          </div>
          <p class="text-secondary" style="font-size:0.92rem;margin:0 0 0.85rem;"><strong>Reason:</strong> ${escapeHtml(r.reason)}</p>
          ${
            r.status === 'pending'
              ? `<div style="display:flex;gap:0.5rem;">
                   <button type="button" class="btn btn-success btn-sm" data-req-action="accepted" data-req-id="${escapeHtml(r.id)}">Accept</button>
                   <button type="button" class="btn btn-danger-outline btn-sm" data-req-action="rejected" data-req-id="${escapeHtml(r.id)}">Reject</button>
                 </div>`
              : `<span class="text-muted" style="font-size:0.8rem;">Updated ${escapeHtml(formatDate(r.updatedAt))}</span>`
          }
        </article>
      `
      )
      .join('');

    container.querySelectorAll('[data-req-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await API.patch(`/api/requests/${encodeURIComponent(btn.dataset.reqId)}`, {
            status: btn.dataset.reqAction
          });
          showToast(res.message || 'Request updated.', 'success');
          loadRequests();
          chatWidget?.loadConnections();
        } catch (err) {
          showToast(err.message || 'Unable to update request.', 'error');
        }
      });
    });
    refreshIcons();
  } catch (err) {
    container.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

async function refreshProfileRating() {
  try {
    const data = await API.get('/api/users/profile');
    mentorUser = data.user;
    const avg = Number(data.user.averageRating || 0).toFixed(1);
    document.getElementById('mentor-rating-pill').textContent = `★ ${avg}`;
    document.getElementById('cls-avg-rating').textContent = avg;
  } catch {
    // Ignore transient rating refresh error
  }
}

/* ---------- Boot ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  if (document.body.dataset.page !== 'mentor-dashboard') return;

  const user = await requireRoleSession('mentor');
  if (!user) return;
  mentorUser = user;

  const closeSidebar = setupSidebarMobile();
  document.getElementById('user-avatar').textContent = user.name.trim().split(/\s+/).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
  document.getElementById('user-name').textContent = user.name;
  document.getElementById('logout-btn').addEventListener('click', logoutUser);
  document.getElementById('edit-mentor-profile-btn').addEventListener('click', openEditMentorProfileModal);
  document.getElementById('open-upload-modal-btn').addEventListener('click', openUploadResourceModal);

  chatWidget = createChatWidget({ currentUser: user });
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
  document.getElementById('res-only-mine').addEventListener('change', loadResources);

  // Search students filters
  document.getElementById('student-search').addEventListener('input', debounce(loadStudents, 300));
  document.getElementById('student-dept').addEventListener('change', loadStudents);
  document.getElementById('student-sem').addEventListener('change', loadStudents);

  // Classes tabs & requests filter
  document.querySelectorAll('[data-cls-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cls-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      currentClassTab = btn.dataset.clsTab;
      renderClasses();
    });
  });
  document.getElementById('req-status-filter').addEventListener('change', loadRequests);

  await Promise.all([loadResources(), refreshProfileRating(), loadRequests()]);
  refreshIcons();
});
