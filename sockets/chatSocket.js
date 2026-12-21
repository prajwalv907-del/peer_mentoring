const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Message = require('../models/Message');
const Session = require('../models/Session');
const { verifyAcceptedPair } = require('../controllers/chatController');
const { verifySessionParticipant } = require('../controllers/sessionController');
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
  // Active one-to-one video rooms: sessionId -> Map<userId, socketId>
  const videoRooms = new Map();

  function isUserOnline(userId) {
    const sockets = onlineUsers.get(String(userId));
    return Boolean(sockets && sockets.size > 0);
  }

  function removeSocketFromVideoRooms(socket) {
    for (const [sessionId, participants] of videoRooms.entries()) {
      for (const [uid, sid] of participants.entries()) {
        if (sid === socket.id) {
          participants.delete(uid);
          socket.to(`video:${sessionId}`).emit('video:peer-left', {
            userId: uid,
            name: socket.user?.name || 'Participant',
            role: socket.user?.role || ''
          });
        }
      }
      if (participants.size === 0) {
        videoRooms.delete(sessionId);
      }
    }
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

    /* ---------- WebRTC One-to-One Video Call Signaling ---------- */

    socket.on('video:join', async (payload = {}, callback) => {
      try {
        const sessionId = String(payload.sessionId || '').trim();
        const check = await verifySessionParticipant(sessionId, userId);
        if (check.error) {
          if (typeof callback === 'function') callback({ ok: false, error: check.error });
          return;
        }

        const { session, role } = check;
        if (session.status === 'completed') {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'This session has already been completed.' });
          }
          return;
        }
        if (role === 'student' && session.status !== 'in-progress') {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Waiting for the mentor to start the session.' });
          }
          return;
        }

        let participants = videoRooms.get(sessionId);
        if (!participants) {
          participants = new Map();
          videoRooms.set(sessionId, participants);
        }

        // Enforce strictly 2 distinct authorized participants per room.
        if (!participants.has(userId) && participants.size >= 2) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'This one-to-one call room is already full.' });
          }
          return;
        }

        // If the same user reconnected with a new socket, cleanly replace the old entry.
        const previousSocketId = participants.get(userId);
        if (previousSocketId && previousSocketId !== socket.id) {
          const oldSock = io.sockets.sockets.get(previousSocketId);
          if (oldSock) {
            oldSock.leave(`video:${sessionId}`);
            oldSock.emit('video:replaced', { sessionId });
          }
        }

        participants.set(userId, socket.id);
        socket.join(`video:${sessionId}`);

        // Track student actual join time & default attendance without clobbering mentor edits.
        if (role === 'student') {
          const alreadyJoined = (session.studentJoinTimes || []).some(
            (j) => j.studentId.toString() === userId
          );
          const alreadyMarked = (session.attendance || []).some(
            (a) => a.studentId.toString() === userId
          );
          let modified = false;
          if (!alreadyJoined) {
            session.studentJoinTimes.push({ studentId: userId, joinedAt: new Date() });
            modified = true;
          }
          if (!alreadyMarked) {
            session.attendance.push({ studentId: userId, status: 'present' });
            modified = true;
          }
          if (modified) {
            await Session.findByIdAndUpdate(session._id, {
              studentJoinTimes: session.studentJoinTimes,
              attendance: session.attendance
            });
          }
        }

        const otherPeerIds = Array.from(participants.keys()).filter((id) => id !== userId);
        const peerPresent = otherPeerIds.length > 0;

        // Notify the other participant that we joined (or rejoined)
        socket.to(`video:${sessionId}`).emit('video:peer-joined', {
          userId,
          name: socket.user.name,
          role
        });

        if (typeof callback === 'function') {
          callback({
            ok: true,
            sessionStatus: session.status,
            actualStartTime: session.actualStartTime,
            peerPresent,
            role
          });
        }
      } catch (error) {
        console.error('video:join error:', error.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Unable to join video call room.' });
        }
      }
    });

    async function relayVideoSignal(eventName, payload = {}) {
      try {
        const sessionId = String(payload.sessionId || '').trim();
        const participants = videoRooms.get(sessionId);
        if (!participants || participants.get(userId) !== socket.id) {
          return;
        }
        const check = await verifySessionParticipant(sessionId, userId);
        if (check.error || check.session.status === 'completed') return;

        socket.to(`video:${sessionId}`).emit(eventName, {
          sessionId,
          fromUserId: userId,
          fromRole: check.role,
          ...(eventName === 'video:ice-candidate'
            ? { candidate: payload.candidate }
            : { sdp: payload.sdp })
        });
      } catch (err) {
        console.error(`${eventName} relay error:`, err.message);
      }
    }

    socket.on('video:offer', (payload) => relayVideoSignal('video:offer', payload));
    socket.on('video:answer', (payload) => relayVideoSignal('video:answer', payload));
    socket.on('video:ice-candidate', (payload) => relayVideoSignal('video:ice-candidate', payload));

    socket.on('video:leave', (payload = {}) => {
      const sessionId = String(payload.sessionId || '').trim();
      const participants = videoRooms.get(sessionId);
      if (participants && participants.get(userId) === socket.id) {
        participants.delete(userId);
        socket.leave(`video:${sessionId}`);
        socket.to(`video:${sessionId}`).emit('video:peer-left', {
          userId,
          name: socket.user.name,
          role: socket.user.role
        });
        if (participants.size === 0) {
          videoRooms.delete(sessionId);
        }
      }
    });

    socket.on('disconnect', () => {
      // Leave video rooms WITHOUT ending the session or marking student missed (handles temporary drops).
      removeSocketFromVideoRooms(socket);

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
