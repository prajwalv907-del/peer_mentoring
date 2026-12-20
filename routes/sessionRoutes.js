const express = require('express');
const {
  bookSession,
  listSessions,
  getStudentHistory,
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
router.patch('/:id/manage', verifyCsrf, requireRole('mentor'), manageSession);
router.post('/:id/rate', verifyCsrf, requireRole('student'), rateSession);

module.exports = router;
