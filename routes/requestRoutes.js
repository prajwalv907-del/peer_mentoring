const express = require('express');
const {
  createRequest,
  listRequests,
  respondToRequest
} = require('../controllers/requestController');
const { authenticate, verifyCsrf } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', listRequests);
router.post('/', verifyCsrf, requireRole('student'), createRequest);
router.patch('/:id', verifyCsrf, requireRole('mentor'), respondToRequest);

module.exports = router;
