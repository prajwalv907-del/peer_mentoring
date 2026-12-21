const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const BCRYPT_ROUNDS = 10;

const RESOURCE_CATEGORIES = [
  'pyq',
  'notes',
  'lab-records',
  'lab-observations',
  'programming-notes'
];

const RESOURCE_CATEGORY_LABELS = {
  pyq: 'Previous Year Question Papers (PYQs)',
  notes: 'Notes',
  'lab-records': 'Lab Records',
  'lab-observations': 'Lab Observations',
  'programming-notes': 'Programming Notes'
};

const RESOURCE_FORMATS = ['pdf', 'doc', 'docx', 'video', 'link'];

const SESSION_CATEGORIES = [
  'College-Related Mentoring',
  'Career-Related Mentoring',
  'Scholarship Guidance',
  'Internship Guidance',
  'Placement Guidance',
  'Sports-Related Mentoring',
  'Other Guidance'
];

const REQUEST_STATUSES = ['pending', 'accepted', 'rejected'];
const SESSION_STATUSES = ['scheduled', 'in-progress', 'completed'];
const ATTENDANCE_STATUSES = ['present', 'absent'];

const USN_REGEX = /^[A-Z0-9]{5,20}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SECTION_REGEX = /^[A-Za-z0-9\s-]{1,10}$/;

function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

function isValidEmail(email) {
  return EMAIL_REGEX.test(email) && email.length <= 254;
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return false;
  }
  try {
    return await bcrypt.compare(password, storedHash);
  } catch {
    return false;
  }
}

/**
 * Derive role from academic year and strictly validate year <-> semester mapping:
 * Year 1 -> student, Sem 1 or 2
 * Year 2 -> mentor,  Sem 3 or 4
 * Year 3 -> mentor,  Sem 5 or 6
 * Year 4 -> mentor,  Sem 7 or 8
 */
function deriveRoleAndValidateAcademic(currentYear, semester) {
  const year = Number(currentYear);
  const sem = Number(semester);

  if (!Number.isInteger(year) || year < 1 || year > 4) {
    return { valid: false, error: 'Current year must be between 1 and 4.' };
  }
  if (!Number.isInteger(sem) || sem < 1 || sem > 8) {
    return { valid: false, error: 'Semester must be between 1 and 8.' };
  }

  const expectedMinSem = (year - 1) * 2 + 1;
  const expectedMaxSem = year * 2;
  if (sem < expectedMinSem || sem > expectedMaxSem) {
    return {
      valid: false,
      error: `Year ${year} must correspond to Semester ${expectedMinSem} or ${expectedMaxSem}.`
    };
  }

  const role = year === 1 ? 'student' : 'mentor';
  return { valid: true, currentYear: year, semester: sem, role };
}

function normalizeUsn(usn) {
  if (typeof usn !== 'string') return '';
  return usn.trim().replace(/\s+/g, '').toUpperCase();
}

function isValidUsn(usn) {
  return USN_REGEX.test(usn);
}

function isValidSection(section) {
  return typeof section === 'string' && SECTION_REGEX.test(section.trim());
}

/**
 * Validate an external HTTP/HTTPS URL (for external learning links or video URLs).
 */
function validateExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { valid: false, error: 'URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'URL is required.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'URL must start with https:// or http://.' };
    }
    if (!parsed.hostname) {
      return { valid: false, error: 'Please enter a valid URL.' };
    }
    return { valid: true, url: parsed.href };
  } catch {
    return { valid: false, error: 'Please enter a valid URL.' };
  }
}

/**
 * Detect if a URL is likely a video URL (YouTube, Vimeo, or direct video file).
 */
function isVideoUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    return (
      host.includes('youtube.com') ||
      host.includes('youtu.be') ||
      host.includes('vimeo.com') ||
      /\.(mp4|webm|ogg|mov|m4v)$/.test(path)
    );
  } catch {
    return false;
  }
}

function normalizeStringArray(input, maxItems = 15, maxLen = 60) {
  let list = [];
  if (Array.isArray(input)) {
    list = input.map((item) => cleanString(String(item), maxLen));
  } else if (typeof input === 'string') {
    list = input.split(',').map((item) => cleanString(item, maxLen));
  }
  const seen = new Set();
  return list
    .filter((item) => {
      if (!item) return false;
      const lower = item.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    })
    .slice(0, maxItems);
}

function cleanString(value, maxLength = 500) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
}

function parsePagination(query, defaultLimit = 20, maxLimit = 100) {
  let page = parseInt(query.page, 10);
  let limit = parseInt(query.limit, 10);
  if (!Number.isInteger(page) || page < 1) page = 1;
  if (!Number.isInteger(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit) limit = maxLimit;
  return { page, limit, skip: (page - 1) * limit };
}

function sanitizeObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObject(item));
  }
  const clean = {};
  for (const key of Object.keys(obj)) {
    if (
      key.startsWith('$') ||
      key.includes('.') ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      continue;
    }
    clean[key] = sanitizeObject(obj[key]);
  }
  return clean;
}

function generateCsrfToken() {
  return crypto.randomBytes(24).toString('hex');
}

function setCsrfCookie(res, token) {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie('csrfToken', token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

function setAuthCookie(res, jwtToken) {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie('token', jwtToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

function clearAuthCookies(res) {
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie('token', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd
  });
  res.clearCookie('csrfToken', {
    httpOnly: false,
    sameSite: 'lax',
    secure: isProd
  });
}

module.exports = {
  RESOURCE_CATEGORIES,
  RESOURCE_CATEGORY_LABELS,
  RESOURCE_FORMATS,
  SESSION_CATEGORIES,
  REQUEST_STATUSES,
  SESSION_STATUSES,
  ATTENDANCE_STATUSES,
  normalizeEmail,
  isValidEmail,
  isValidPassword,
  hashPassword,
  verifyPassword,
  deriveRoleAndValidateAcademic,
  normalizeUsn,
  isValidUsn,
  isValidSection,
  validateExternalUrl,
  isVideoUrl,
  normalizeStringArray,
  cleanString,
  escapeRegex,
  isValidObjectId,
  parsePagination,
  sanitizeObject,
  generateCsrfToken,
  setCsrfCookie,
  setAuthCookie,
  clearAuthCookies
};
