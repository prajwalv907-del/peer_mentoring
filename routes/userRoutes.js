const express = require('express');
const {
  getProfile,
  updateProfile,
  searchMentors,
  searchStudents,
  getMentorById
} = require('../controllers/userController');
const { authenticate, verifyCsrf } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/profile', getProfile);
router.put('/profile', verifyCsrf, updateProfile);

// Students search mentors
router.get('/mentors', requireRole('student'), searchMentors);
router.get('/mentors/:id', requireRole('student'), getMentorById);

// Mentors search first-year students
router.get('/students', requireRole('mentor'), searchStudents);

module.exports = router;
