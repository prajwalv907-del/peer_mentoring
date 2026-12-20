const jwt = require('jsonwebtoken');
const User = require('../models/User');
const {
  normalizeEmail,
  isValidEmail,
  isValidPassword,
  hashPassword,
  verifyPassword,
  deriveRoleAndValidateAcademic,
  normalizeUsn,
  isValidUsn,
  isValidSection,
  normalizeStringArray,
  cleanString,
  generateCsrfToken,
  setCsrfCookie,
  setAuthCookie,
  clearAuthCookies
} = require('../utils/validators');

function getRedirectPath(user) {
  return user.role === 'mentor' ? '/mentor-dashboard.html' : '/student-dashboard.html';
}

function signToken(user) {
  return jwt.sign(
    { userId: user._id.toString(), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

/**
 * GET /api/auth/config
 */
function getAuthConfig(req, res) {
  let csrfToken = req.cookies && req.cookies.csrfToken;
  if (!csrfToken) {
    csrfToken = generateCsrfToken();
    setCsrfCookie(res, csrfToken);
  }
  return res.json({ csrfToken });
}

/**
 * POST /api/auth/register
 * Required fields: name, usn, currentYear, semester, email, department, section, password
 * Role determined automatically from currentYear:
 *   Year 1 -> student (Sem 1 or 2)
 *   Year 2-4 -> mentor (Sem 3-8 matching year)
 */
async function register(req, res) {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: 'Server authentication is not configured.' });
    }

    const body = req.body || {};
    const name = cleanString(body.name, 120);
    const usn = normalizeUsn(body.usn);
    const email = normalizeEmail(body.email);
    const department = cleanString(body.department, 120);
    const section = cleanString(body.section, 10).toUpperCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const academic = deriveRoleAndValidateAcademic(body.currentYear, body.semester);

    const errors = [];
    if (name.length < 2) errors.push('Full name must be at least 2 characters.');
    if (!isValidUsn(usn)) errors.push('USN must be 5 to 20 alphanumeric characters.');
    if (!academic.valid) errors.push(academic.error);
    if (!isValidEmail(email)) errors.push('Please enter a valid Gmail/email address.');
    if (!department) errors.push('Department is required.');
    if (!isValidSection(section)) errors.push('Please enter a valid section (e.g. A, B, C).');
    if (!isValidPassword(password)) errors.push('Password must be between 8 and 128 characters.');

    if (errors.length > 0) {
      return res.status(400).json({ error: errors[0], errors });
    }

    const [existingEmail, existingUsn] = await Promise.all([
      User.findOne({ email }),
      User.findOne({ usn })
    ]);

    if (existingEmail) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }
    if (existingUsn) {
      return res.status(409).json({ error: 'This USN is already registered with another account.' });
    }

    const passwordHash = await hashPassword(password);
    const skills = academic.role === 'mentor' ? normalizeStringArray(body.skills) : [];
    const expertise = academic.role === 'mentor' ? normalizeStringArray(body.expertise) : [];

    const user = await User.create({
      name,
      usn,
      currentYear: academic.currentYear,
      semester: academic.semester,
      email,
      department,
      section,
      passwordHash,
      role: academic.role,
      skills,
      expertise
    });

    const token = signToken(user);
    const csrfToken = generateCsrfToken();
    setAuthCookie(res, token);
    setCsrfCookie(res, csrfToken);

    return res.status(201).json({
      message:
        user.role === 'mentor'
          ? 'Mentor account created successfully.'
          : 'Student account created successfully.',
      user: user.toSafeJSON(),
      redirectTo: getRedirectPath(user),
      csrfToken
    });
  } catch (error) {
    if (error && error.code === 11000) {
      const key = Object.keys(error.keyPattern || {})[0];
      return res.status(409).json({
        error:
          key === 'usn'
            ? 'This USN is already registered with another account.'
            : 'An account with this email address already exists.'
      });
    }
    console.error('Registration error:', error.message);
    return res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
}

/**
 * POST /api/auth/login
 * Accepts email, password, and optional expectedRole ('student' | 'mentor').
 * Rejects login if the account's role does not match the selected login portal.
 */
async function login(req, res) {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: 'Server authentication is not configured.' });
    }

    const body = req.body || {};
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const expectedRole = cleanString(body.loginType || body.role, 20).toLowerCase();

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Please enter a valid email address and password.' });
    }

    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (expectedRole && ['student', 'mentor'].includes(expectedRole) && user.role !== expectedRole) {
      const actualLabel = user.role === 'mentor' ? 'Mentor Login' : 'Student Login';
      return res.status(403).json({
        error: `This account is registered as a ${user.role}. Please use ${actualLabel}.`
      });
    }

    const token = signToken(user);
    const csrfToken = generateCsrfToken();
    setAuthCookie(res, token);
    setCsrfCookie(res, csrfToken);

    return res.json({
      message: 'Signed in successfully.',
      user: user.toSafeJSON(),
      redirectTo: getRedirectPath(user),
      csrfToken
    });
  } catch (error) {
    console.error('Login error:', error.message);
    return res.status(500).json({ error: 'Sign-in failed. Please try again.' });
  }
}

/**
 * POST /api/auth/logout
 */
function logout(req, res) {
  clearAuthCookies(res);
  return res.json({ message: 'Logged out successfully.' });
}

/**
 * GET /api/auth/me
 */
function getMe(req, res) {
  let csrfToken = req.cookies && req.cookies.csrfToken;
  if (!csrfToken) {
    csrfToken = generateCsrfToken();
    setCsrfCookie(res, csrfToken);
  }
  return res.json({
    user: req.user.toSafeJSON(),
    redirectTo: getRedirectPath(req.user),
    csrfToken
  });
}

module.exports = {
  getAuthConfig,
  register,
  login,
  logout,
  getMe,
  getRedirectPath
};
