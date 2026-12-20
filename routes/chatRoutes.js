const express = require('express');
const {
  getConnections,
  getMessagesWithPeer,
  markMessagesRead
} = require('../controllers/chatController');
const { authenticate, verifyCsrf } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/connections', getConnections);
router.get('/:peerId', getMessagesWithPeer);
router.patch('/:peerId/read', verifyCsrf, markMessagesRead);

module.exports = router;
