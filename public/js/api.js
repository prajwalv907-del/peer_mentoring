/* ==========================================================================
   CampusBridge — Shared API, Constants, Security & UI Helpers
   ========================================================================== */

const RESOURCE_CATEGORIES = [
  { key: 'pyq', label: 'Previous Year Question Papers (PYQs)' },
  { key: 'notes', label: 'Notes' },
  { key: 'lab-records', label: 'Lab Records' },
  { key: 'lab-observations', label: 'Lab Observations' },
  { key: 'programming-notes', label: 'Programming Notes' }
];

const SESSION_CATEGORIES = [
  'College-Related Mentoring',
  'Career-Related Mentoring',
  'Scholarship Guidance',
  'Internship Guidance',
  'Placement Guidance',
  'Sports-Related Mentoring',
  'Other Guidance'
];

const API = {
  csrfToken: '',

  getCookie(name) {
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : '';
  },

  setCsrfToken(token) {
    if (token) this.csrfToken = token;
  },

  async request(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const isFormData = options.body instanceof FormData;
    const headers = {
      Accept: 'application/json',
      ...(options.headers || {})
    };

    if (options.body && !isFormData && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const token = this.csrfToken || this.getCookie('csrfToken');
      if (token) headers['X-CSRF-Token'] = token;
    }

    const response = await fetch(url, {
      ...options,
      method,
      headers,
      credentials: 'same-origin'
    });

    let data = {};
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json().catch(() => ({}));
    }

    if (data && data.csrfToken) {
      this.setCsrfToken(data.csrfToken);
    }

    if (!response.ok) {
      const err = new Error(data.error || `Request failed (${response.status})`);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  },

  get(url) {
    return this.request(url, { method: 'GET' });
  },

  post(url, body) {
    return this.request(url, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body || {})
    });
  },

  put(url, body) {
    return this.request(url, {
      method: 'PUT',
      body: JSON.stringify(body || {})
    });
  },

  patch(url, body) {
    return this.request(url, {
      method: 'PATCH',
      body: JSON.stringify(body || {})
    });
  },

  delete(url) {
    return this.request(url, { method: 'DELETE' });
  }
};

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('/')) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    return '';
  } catch {
    return '';
  }
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function getInitials(name) {
  if (!name) return '?';
  return String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function renderAvatar(name) {
  return `<span class="avatar" aria-hidden="true">${escapeHtml(getInitials(name))}</span>`;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatTime24To12(timeStr) {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return timeStr || '';
  const [hStr, mStr] = timeStr.split(':');
  let h = Number(hStr);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mStr} ${ampm}`;
}

function formatRelativeTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return formatTime(dateStr);
  const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(totalSeconds) {
  const sec = Number(totalSeconds) || 0;
  if (sec <= 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatBadgeClass(format) {
  const map = {
    pdf: 'badge-danger',
    doc: 'badge-primary',
    docx: 'badge-primary',
    video: 'badge-warning',
    link: 'badge-success'
  };
  return map[format] || 'badge-neutral';
}

function categoryLabel(key) {
  const found = RESOURCE_CATEGORIES.find((c) => c.key === key);
  return found ? found.label : key;
}

function renderStars(avg, count = null) {
  const val = Number(avg) || 0;
  const filled = Math.round(val);
  let stars = '';
  for (let i = 1; i <= 5; i++) {
    stars += i <= filled ? '★' : '☆';
  }
  const suffix = count !== null ? ` (${val.toFixed(1)}/5 · ${count})` : ` (${val.toFixed(1)}/5)`;
  return `<span class="star-display" title="${val.toFixed(1)} out of 5 stars"><span class="stars">${stars}</span><span class="star-text">${escapeHtml(suffix)}</span></span>`;
}

function debounce(fn, delay = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function ensureToastContainer() {
  let el = document.getElementById('toast-container');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast-container';
    el.className = 'toast-container';
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  return el;
}

function showToast(message, type = 'info', duration = 4000) {
  const container = ensureToastContainer();
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  const msg = document.createElement('span');
  msg.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.addEventListener('click', () => toast.remove());

  toast.appendChild(msg);
  toast.appendChild(close);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, duration);
  }
}

function showConfirmDialog({
  title = 'Confirm action',
  message = 'Are you sure?',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = true
} = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="modal-close" data-action="cancel" aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <p style="margin:0;color:var(--text-secondary);">${escapeHtml(message)}</p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;
    const cleanup = (res) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      resolve(res);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-action="cancel"]')) cleanup(false);
      if (e.target.closest('[data-action="confirm"]')) cleanup(true);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(backdrop);
  });
}

function openResourcePreview(resource) {
  const url = safeUrl(resource.previewUrl);
  if (!url) return;

  if (resource.format === 'link' || !resource.isUploaded) {
    // External video embed for YouTube
    const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
    if (ytMatch) {
      openEmbedModal(resource.title, `https://www.youtube.com/embed/${ytMatch[1]}`, url, null);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  if (resource.format === 'video') {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal modal-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(resource.title)}</h3>
          <button type="button" class="modal-close" data-close aria-label="Close">×</button>
        </div>
        <div class="modal-body" style="display:flex;align-items:center;justify-content:center;background:#0f172a;">
          <video controls style="width:100%;max-height:68vh;border-radius:8px;" src="${escapeHtml(url)}"></video>
        </div>
        <div class="modal-footer">
          ${resource.downloadUrl ? `<a href="${escapeHtml(safeUrl(resource.downloadUrl))}" class="btn btn-primary btn-sm"><i data-lucide="download"></i>Download</a>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-close>Close</button>
        </div>
      </div>
    `;
    const close = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-close]')) close();
    });
    document.body.appendChild(backdrop);
    refreshIcons();
    return;
  }

  if (resource.format === 'pdf') {
    openEmbedModal(resource.title, url, url, resource.downloadUrl);
    return;
  }

  // DOC / DOCX trigger download
  window.open(safeUrl(resource.downloadUrl || url), '_blank', 'noopener,noreferrer');
}

function openEmbedModal(title, iframeSrc, openHref, downloadHref) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal modal-lg" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(title)}</h3>
        <button type="button" class="modal-close" data-close aria-label="Close">×</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;">
        <iframe class="preview-iframe" src="${escapeHtml(iframeSrc)}" title="${escapeHtml(title)}" allowfullscreen></iframe>
      </div>
      <div class="modal-footer">
        ${downloadHref ? `<a href="${escapeHtml(safeUrl(downloadHref))}" class="btn btn-primary btn-sm"><i data-lucide="download"></i>Download</a>` : ''}
        <a href="${escapeHtml(safeUrl(openHref))}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm"><i data-lucide="external-link"></i>Open in New Tab</a>
        <button type="button" class="btn btn-secondary btn-sm" data-close>Close</button>
      </div>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close]')) close();
  });
  document.body.appendChild(backdrop);
  refreshIcons();
}

window.RESOURCE_CATEGORIES = RESOURCE_CATEGORIES;
window.SESSION_CATEGORIES = SESSION_CATEGORIES;
window.API = API;
window.escapeHtml = escapeHtml;
window.safeUrl = safeUrl;
window.refreshIcons = refreshIcons;
window.renderAvatar = renderAvatar;
window.formatDate = formatDate;
window.formatTime = formatTime;
window.formatTime24To12 = formatTime24To12;
window.formatRelativeTime = formatRelativeTime;
window.formatFileSize = formatFileSize;
window.formatDuration = formatDuration;
window.formatBadgeClass = formatBadgeClass;
window.categoryLabel = categoryLabel;
window.renderStars = renderStars;
window.debounce = debounce;
window.showToast = showToast;
window.showConfirmDialog = showConfirmDialog;
window.openResourcePreview = openResourcePreview;
