const express = require('express');
const {
  bookSession,
  listSessions,
  getStudentHistory,
  getSessionCallInfo,
  startSession,
  endSession,
  manageSession,
  rateSession
} = require('../controllers/sessionController');
const { authenticate, verifyCsrf } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', listSessions);
router.get('/history', requireRole('student'), getStudentHistory);
router.post('/', verifyCsrf, requireRole('student'), bookSession);
router.get('/:id/call', getSessionCallInfo);
router.patch('/:id/start', verifyCsrf, requireRole('mentor'), startSession);
router.patch('/:id/end', verifyCsrf, requireRole('mentor'), endSession);
router.patch('/:id/manage', verifyCsrf, requireRole('mentor'), manageSession);
router.post('/:id/rate', verifyCsrf, requireRole('student'), rateSession);

module.exports = router;
