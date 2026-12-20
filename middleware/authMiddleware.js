const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { sanitizeObject, clearAuthCookies } = require('../utils/validators');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Verify JWT from HTTP-only cookie (or Authorization Bearer header as fallback)
 * and attach fresh user document to req.user.
 */
async function authenticate(req, res, next) {
  try {
    let token = req.cookies && req.cookies.token;
    if (!token) {
      const authHeader = req.get('Authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      }
    }

    if (!token) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: 'Server authentication is not configured.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Account not found. Please sign in again.' });
    }

    req.user = user;
    return next();
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    return res.status(500).json({ error: 'Unable to verify session.' });
  }
}

/**
 * Double-submit CSRF protection for state-changing cookie-authenticated requests.
 */
function verifyCsrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // If authenticated purely via Bearer header without cookie, CSRF is not applicable.
  if (!(req.cookies && req.cookies.token) && req.get('Authorization')) {
    return next();
  }

  const cookieToken = req.cookies && req.cookies.csrfToken;
  const headerToken = req.get('X-CSRF-Token');

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return res.status(403).json({
      error: 'Invalid or missing CSRF token. Please refresh the page and try again.'
    });
  }

  return next();
}

/**
 * Strip MongoDB operator keys ($, .) from body, query, and params.
 */
function sanitizeRequest(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeObject(req.params);
  }
  next();
}

module.exports = {
  authenticate,
  verifyCsrf,
  sanitizeRequest
};
