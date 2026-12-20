const MentoringRequest = require('../models/MentoringRequest');
const Message = require('../models/Message');
const { hasAcceptedConnection } = require('./requestController');
const { isValidObjectId, parsePagination } = require('../utils/validators');

/**
 * Helper: determine (studentId, mentorId) pair and confirm accepted connection exists.
 */
async function verifyAcceptedPair(currentUser, peerId) {
  if (!isValidObjectId(peerId)) {
    return { error: 'Invalid user ID.', status: 400 };
  }

  const studentId = currentUser.role === 'student' ? currentUser._id : peerId;
  const mentorId = currentUser.role === 'mentor' ? currentUser._id : peerId;

  const connected = await hasAcceptedConnection(studentId, mentorId);
  if (!connected) {
    return {
      error: 'Messaging is only allowed after the mentoring request has been accepted.',
      status: 403
    };
  }
  return { studentId, mentorId };
}

/**
 * GET /api/messages/connections
 * Lists all accepted mentoring partners with last message, timestamp, unread count, and online status.
 */
async function getConnections(req, res) {
  try {
    const user = req.user;
    const isStudent = user.role === 'student';

    const accepted = await MentoringRequest.find(
      isStudent
        ? { studentId: user._id, status: 'accepted' }
        : { mentorId: user._id, status: 'accepted' }
    )
      .populate(
        isStudent ? 'mentorId' : 'studentId',
        isStudent
          ? 'name department currentYear skills expertise'
          : 'name usn department currentYear semester section'
      )
      .sort({ updatedAt: -1 });

    const isUserOnline = req.app.get('isUserOnline');
    const items = [];

    for (const reqDoc of accepted) {
      const peer = isStudent ? reqDoc.mentorId : reqDoc.studentId;
      if (!peer) continue;

      const peerId = peer._id;
      const [lastMsg, unreadCount] = await Promise.all([
        Message.findOne({
          $or: [
            { senderId: user._id, receiverId: peerId },
            { senderId: peerId, receiverId: user._id }
          ]
        })
          .sort({ createdAt: -1 })
          .lean(),
        Message.countDocuments({
          senderId: peerId,
          receiverId: user._id,
          isRead: false
        })
      ]);

      items.push({
        peer: {
          id: peerId,
          name: peer.name,
          department: peer.department,
          currentYear: peer.currentYear,
          ...(isStudent
            ? { role: 'mentor' }
            : { role: 'student', usn: peer.usn, semester: peer.semester, section: peer.section }),
          isOnline: isUserOnline ? isUserOnline(peerId.toString()) : false
        },
        lastMessage: lastMsg ? lastMsg.message : '',
        lastMessageAt: lastMsg ? lastMsg.createdAt : reqDoc.updatedAt,
        unreadCount
      });
    }

    items.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
    const totalUnread = items.reduce((sum, i) => sum + i.unreadCount, 0);

    return res.json({ connections: items, totalUnread });
  } catch (error) {
    console.error('Get connections error:', error.message);
    return res.status(500).json({ error: 'Unable to load conversations.' });
  }
}

/**
 * GET /api/messages/:peerId
 * Retrieve chat history with an accepted mentoring partner.
 */
async function getMessagesWithPeer(req, res) {
  try {
    const check = await verifyAcceptedPair(req.user, req.params.peerId);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }

    const { limit, skip } = parsePagination(req.query, 100, 200);
    const peerId = req.params.peerId;

    const docs = await Message.find({
      $or: [
        { senderId: req.user._id, receiverId: peerId },
        { senderId: peerId, receiverId: req.user._id }
      ]
    })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const messages = docs.reverse().map((m) => ({
      id: m._id,
      senderId: m.senderId,
      receiverId: m.receiverId,
      message: m.message,
      isRead: m.isRead,
      createdAt: m.createdAt
    }));

    return res.json({ messages });
  } catch (error) {
    console.error('Get messages error:', error.message);
    return res.status(500).json({ error: 'Unable to load messages.' });
  }
}

/**
 * PATCH /api/messages/:peerId/read
 */
async function markMessagesRead(req, res) {
  try {
    const check = await verifyAcceptedPair(req.user, req.params.peerId);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }

    const result = await Message.updateMany(
      {
        senderId: req.params.peerId,
        receiverId: req.user._id,
        isRead: false
      },
      { $set: { isRead: true } }
    );

    const io = req.app.get('io');
    if (io && result.modifiedCount > 0) {
      io.to(`user:${req.params.peerId}`).emit('messages_read', {
        readBy: req.user._id.toString()
      });
    }

    return res.json({ updatedCount: result.modifiedCount || 0 });
  } catch (error) {
    console.error('Mark read error:', error.message);
    return res.status(500).json({ error: 'Unable to mark messages as read.' });
  }
}

module.exports = {
  verifyAcceptedPair,
  getConnections,
  getMessagesWithPeer,
  markMessagesRead
};
