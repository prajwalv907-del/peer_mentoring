const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Message = require('../models/Message');
const { verifyAcceptedPair } = require('../controllers/chatController');
const { cleanString } = require('../utils/validators');

function parseCookieHeader(header) {
  if (!header || typeof header !== 'string') return {};
  const result = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function initChatSocket(io) {
  const onlineUsers = new Map();

  function isUserOnline(userId) {
    const sockets = onlineUsers.get(String(userId));
    return Boolean(sockets && sockets.size > 0);
  }

  // Authenticate every Socket.IO connection via JWT HTTP-only cookie.
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = cookies.token;
      if (!token) {
        return next(new Error('Authentication required.'));
      }
      if (!process.env.JWT_SECRET) {
        return next(new Error('Server authentication is not configured.'));
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return next(new Error('Invalid or expired session.'));
      }

      const user = await User.findById(decoded.userId).select('name role');
      if (!user) {
        return next(new Error('Account not found.'));
      }

      socket.user = {
        id: user._id.toString(),
        name: user.name,
        role: user.role
      };
      return next();
    } catch (error) {
      console.error('Socket auth error:', error.message);
      return next(new Error('Authentication failed.'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.user.id;

    let userSockets = onlineUsers.get(userId);
    const wasOffline = !userSockets || userSockets.size === 0;
    if (!userSockets) {
      userSockets = new Set();
      onlineUsers.set(userId, userSockets);
    }
    userSockets.add(socket.id);

    socket.join(`user:${userId}`);
    if (wasOffline) {
      socket.broadcast.emit('user:status', { userId, isOnline: true });
    }

    // Persist message ONLY if an accepted mentoring request exists!
    socket.on('send_message', async (payload = {}, callback) => {
      try {
        const peerId = String(payload.receiverId || '').trim();
        const text = cleanString(payload.message, 2000);

        if (!text) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Message cannot be empty.' });
          return;
        }

        const check = await verifyAcceptedPair(
          { _id: userId, role: socket.user.role },
          peerId
        );
        if (check.error) {
          if (typeof callback === 'function') callback({ ok: false, error: check.error });
          return;
        }

        const saved = await Message.create({
          senderId: userId,
          receiverId: peerId,
          message: text,
          isRead: false
        });

        const messagePayload = {
          id: saved._id.toString(),
          senderId: userId,
          receiverId: peerId,
          message: saved.message,
          isRead: saved.isRead,
          createdAt: saved.createdAt
        };

        io.to(`user:${userId}`).emit('new_message', messagePayload);
        io.to(`user:${peerId}`).emit('new_message', messagePayload);

        if (typeof callback === 'function') {
          callback({ ok: true, message: messagePayload });
        }
      } catch (error) {
        console.error('send_message error:', error.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Failed to send message.' });
        }
      }
    });

    socket.on('mark_read', async (payload = {}, callback) => {
      try {
        const peerId = String(payload.peerId || '').trim();
        const check = await verifyAcceptedPair(
          { _id: userId, role: socket.user.role },
          peerId
        );
        if (check.error) {
          if (typeof callback === 'function') callback({ ok: false, error: check.error });
          return;
        }

        const result = await Message.updateMany(
          { senderId: peerId, receiverId: userId, isRead: false },
          { $set: { isRead: true } }
        );

        if (result.modifiedCount > 0) {
          io.to(`user:${peerId}`).emit('messages_read', { readBy: userId });
        }

        if (typeof callback === 'function') {
          callback({ ok: true, updatedCount: result.modifiedCount || 0 });
        }
      } catch (error) {
        console.error('mark_read error:', error.message);
        if (typeof callback === 'function') callback({ ok: false, error: 'Unable to update read status.' });
      }
    });

    socket.on('typing', async (payload = {}) => {
      try {
        const peerId = String(payload.receiverId || '').trim();
        const check = await verifyAcceptedPair(
          { _id: userId, role: socket.user.role },
          peerId
        );
        if (check.error) return;
        io.to(`user:${peerId}`).emit('typing', {
          userId,
          isTyping: Boolean(payload.isTyping)
        });
      } catch {
        // Ignore transient typing errors
      }
    });

    socket.on('disconnect', () => {
      const sockets = onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUsers.delete(userId);
          socket.broadcast.emit('user:status', { userId, isOnline: false });
        }
      }
    });
  });

  return { isUserOnline };
}

module.exports = initChatSocket;
