const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const User = require('../models/User');
const { getRedirectPath } = require('../controllers/authController');
const { requireRole } = require('../middleware/roleMiddleware');
const { verifyCsrf } = require('../middleware/authMiddleware');
const { isDriveConfigured } = require('../services/googleDriveService');
const { buildIceServers } = require('../controllers/sessionController');
const { SESSION_STATUSES } = require('../utils/validators');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test('getRedirectPath routes student and mentor to exact dashboards', () => {
  assert.equal(getRedirectPath({ role: 'student' }), '/student-dashboard.html');
  assert.equal(getRedirectPath({ role: 'mentor' }), '/mentor-dashboard.html');
});

test('User projections never expose passwordHash or sensitive fields', () => {
  const student = new User({
    name: 'Karthik',
    usn: '1MS25CS001',
    currentYear: 1,
    semester: 1,
    email: 'karthik@gmail.com',
    department: 'CSE',
    section: 'A',
    passwordHash: '$2b$10$secret',
    role: 'student'
  });

  const safe = student.toSafeJSON();
  assert.equal(safe.passwordHash, undefined);

  const pubStudent = student.toPublicStudentJSON();
  assert.equal(pubStudent.name, 'Karthik');
  assert.equal(pubStudent.usn, '1MS25CS001');
  assert.equal(pubStudent.department, 'CSE');
  assert.equal(pubStudent.currentYear, 1);
  assert.equal(pubStudent.semester, 1);
  assert.equal(pubStudent.section, 'A');
  assert.equal(pubStudent.passwordHash, undefined);
  assert.equal(pubStudent.email, undefined);

  const mentor = new User({
    name: 'Ananya',
    usn: '1MS23CS014',
    currentYear: 3,
    semester: 5,
    email: 'ananya@gmail.com',
    department: 'CSE',
    section: 'B',
    passwordHash: '$2b$10$secret',
    role: 'mentor',
    skills: ['C', 'DSA'],
    expertise: ['Placement Guidance']
  });
  const pubMentor = mentor.toPublicMentorJSON({ averageRating: 4.5, ratingCount: 2 });
  assert.equal(pubMentor.averageRating, 4.5);
  assert.equal(pubMentor.ratingCount, 2);
  assert.equal(pubMentor.passwordHash, undefined);
  assert.equal(pubMentor.email, undefined);
  assert.equal(pubMentor.usn, undefined);
});

test('requireRole and verifyCsrf enforce role separation and CSRF protection', () => {
  let called = false;
  let res = mockRes();
  requireRole('mentor')({ user: { role: 'student' } }, res, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res.statusCode, 403);

  called = false;
  res = mockRes();
  requireRole('mentor')({ user: { role: 'mentor' } }, res, () => {
    called = true;
  });
  assert.equal(called, true);

  called = false;
  res = mockRes();
  verifyCsrf(
    { method: 'POST', cookies: { token: 'jwt', csrfToken: 'a' }, get: () => 'b' },
    res,
    () => {
      called = true;
    }
  );
  assert.equal(called, false);
  assert.equal(res.statusCode, 403);
});

test('googleDriveService safely reports unconfigured when env vars are missing', () => {
  const prev = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  delete process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  assert.equal(isDriveConfigured(), false);
  if (prev !== undefined) process.env.GOOGLE_DRIVE_REFRESH_TOKEN = prev;
});

test('Express server serves exact pages, protects all API routes, and has no admin endpoint', async () => {
  const { app } = require('../server');
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);

    // Public lightweight /health endpoint for Render self-ping & UptimeRobot
    const rootHealth = await fetch(`${base}/health`);
    assert.equal(rootHealth.status, 200);
    const rootHealthJson = await rootHealth.json();
    assert.equal(rootHealthJson.status, 'ok');
    assert.equal(typeof rootHealthJson.uptime, 'number');
    assert.equal(typeof rootHealthJson.timestamp, 'string');

    // HEAD /health works for external monitors
    const headHealth = await fetch(`${base}/health`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);

    // All protected endpoints reject unauthenticated callers with 401
    for (const ep of [
      '/api/auth/me',
      '/api/users/profile',
      '/api/users/mentors',
      '/api/users/students',
      '/api/resources',
      '/api/requests',
      '/api/messages/connections',
      '/api/sessions',
      '/api/sessions/history'
    ]) {
      const r = await fetch(`${base}${ep}`);
      assert.equal(r.status, 401, `${ep} must return 401 when unauthenticated`);
    }

    // No admin route exists
    const adminRes = await fetch(`${base}/api/admin/stats`);
    assert.equal(adminRes.status, 404);

    // Core frontend pages served with 200 OK
    for (const page of [
      'index.html',
      'login.html',
      'registration.html',
      'student-dashboard.html',
      'mentor-dashboard.html'
    ]) {
      assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', page)), `${page} missing`);
      const r = await fetch(`${base}/${page}`);
      assert.equal(r.status, 200, `${page} should return 200`);
    }

    // Verify exact 5 navigation buttons on each dashboard and chatWidget loaded before dashboard JS
    const studentHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'student-dashboard.html'), 'utf8');
    const mentorHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'mentor-dashboard.html'), 'utf8');
    const studentNavCount = (studentHtml.match(/class="sidebar-link[^"]*"\s+data-section="/g) || []).length;
    const mentorNavCount = (mentorHtml.match(/class="sidebar-link[^"]*"\s+data-section="/g) || []).length;
    assert.equal(studentNavCount, 5, 'Student dashboard must have exactly 5 nav options');
    assert.equal(mentorNavCount, 5, 'Mentor dashboard must have exactly 5 nav options');

    assert.ok(
      studentHtml.indexOf('js/chatWidget.js') > -1 &&
        studentHtml.indexOf('js/chatWidget.js') < studentHtml.indexOf('js/student.js'),
      'student-dashboard.html must load js/chatWidget.js before js/student.js'
    );
    assert.ok(
      mentorHtml.indexOf('js/chatWidget.js') > -1 &&
        mentorHtml.indexOf('js/chatWidget.js') < mentorHtml.indexOf('js/mentor.js'),
      'mentor-dashboard.html must load js/chatWidget.js before js/mentor.js'
    );

    // Every getElementById referenced in student.js, mentor.js, and chatWidget.js must exist in HTML
    const chatWidgetJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chatWidget.js'), 'utf8');
    for (const [html, jsFile] of [
      [studentHtml, 'student.js'],
      [mentorHtml, 'mentor.js']
    ]) {
      const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', jsFile), 'utf8');
      const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
      for (const m of js.matchAll(/getElementById\('([^']+)'\)/g)) {
        assert.ok(ids.has(m[1]), `${jsFile} references missing #${m[1]}`);
      }
      for (const m of chatWidgetJs.matchAll(/getElementById\('([^']+)'\)/g)) {
        assert.ok(ids.has(m[1]), `chatWidget.js references missing #${m[1]} in ${jsFile} page`);
      }
    }

    // Verify local Lucide vendor bundle, CSS & video call assets
    assert.equal((await fetch(`${base}/vendor/lucide/lucide.min.js`)).status, 200);
    assert.equal((await fetch(`${base}/css/style.css`)).status, 200);
    assert.equal((await fetch(`${base}/js/chatWidget.js`)).status, 200);
    assert.equal((await fetch(`${base}/video-call.html`)).status, 200);
    assert.equal((await fetch(`${base}/css/video-call.css`)).status, 200);
    assert.equal((await fetch(`${base}/js/video-call.js`)).status, 200);

    // Every getElementById referenced in video-call.js must exist in video-call.html
    const videoHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'video-call.html'), 'utf8');
    const videoJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'video-call.js'), 'utf8');
    const videoIds = new Set([...videoHtml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const m of videoJs.matchAll(/getElementById\('([^']+)'\)/g)) {
      assert.ok(videoIds.has(m[1]), `video-call.js references missing #${m[1]}`);
    }

    // Video session endpoints reject unauthenticated callers
    assert.equal((await fetch(`${base}/api/sessions/507f1f77bcf86cd799439011/call`)).status, 401);
    assert.equal(
      (await fetch(`${base}/api/sessions/507f1f77bcf86cd799439011/start`, { method: 'PATCH' })).status,
      401
    );
    assert.equal(
      (await fetch(`${base}/api/sessions/507f1f77bcf86cd799439011/end`, { method: 'PATCH' })).status,
      401
    );
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('WebRTC session statuses and ICE/TURN config behave correctly', () => {
  assert.deepEqual(SESSION_STATUSES, ['scheduled', 'in-progress', 'completed']);

  const prevUrl = process.env.TURN_URL;
  const prevUser = process.env.TURN_USERNAME;
  const prevCred = process.env.TURN_CREDENTIAL;
  try {
    delete process.env.TURN_URL;
    const stunOnly = buildIceServers();
    assert.equal(stunOnly.length, 2);
    assert.ok(stunOnly[0].urls.startsWith('stun:'));

    process.env.TURN_URL = 'turn:turn.example.com:3478';
    process.env.TURN_USERNAME = 'u';
    process.env.TURN_CREDENTIAL = 'p';
    const withTurn = buildIceServers();
    assert.equal(withTurn.length, 3);
    assert.equal(withTurn[2].urls, 'turn:turn.example.com:3478');
    assert.equal(withTurn[2].username, 'u');
    assert.equal(withTurn[2].credential, 'p');
  } finally {
    if (prevUrl === undefined) delete process.env.TURN_URL;
    else process.env.TURN_URL = prevUrl;
    if (prevUser === undefined) delete process.env.TURN_USERNAME;
    else process.env.TURN_USERNAME = prevUser;
    if (prevCred === undefined) delete process.env.TURN_CREDENTIAL;
    else process.env.TURN_CREDENTIAL = prevCred;
  }
});

test('self-ping runs only in production and prevents duplicate timers', () => {
  const { startSelfPing, stopSelfPing } = require('../server');
  const prevEnv = process.env.NODE_ENV;
  const prevExt = process.env.RENDER_EXTERNAL_URL;
  const prevFallback = process.env.RENDER_URL;

  try {
    // Non-production must not start a timer
    process.env.NODE_ENV = 'development';
    process.env.RENDER_EXTERNAL_URL = 'https://example.onrender.com';
    assert.equal(startSelfPing(), null);

    // Production without URL must skip cleanly
    process.env.NODE_ENV = 'production';
    delete process.env.RENDER_EXTERNAL_URL;
    delete process.env.RENDER_URL;
    assert.equal(startSelfPing(), null);

    // Production with fallback RENDER_URL starts one timer and prevents duplicates
    process.env.RENDER_URL = 'https://example.onrender.com/';
    const t1 = startSelfPing();
    const t2 = startSelfPing();
    assert.ok(t1, 'timer should start in production');
    assert.equal(t1, t2, 'duplicate timer must not be created');
  } finally {
    stopSelfPing();
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevExt === undefined) delete process.env.RENDER_EXTERNAL_URL;
    else process.env.RENDER_EXTERNAL_URL = prevExt;
    if (prevFallback === undefined) delete process.env.RENDER_URL;
    else process.env.RENDER_URL = prevFallback;
  }
});
