const Session = require('../models/Session');
const Rating = require('../models/Rating');
const { hasAcceptedConnection } = require('./requestController');
const {
  SESSION_CATEGORIES,
  ATTENDANCE_STATUSES,
  cleanString,
  isValidObjectId
} = require('../utils/validators');

/**
 * Build WebRTC ICE server configuration from environment variables.
 * Permanent TURN credentials are only ever returned to authenticated session participants.
 */
function buildIceServers() {
  const servers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ];

  const turnUrl = (process.env.TURN_URL || '').trim();
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();

  if (turnUrl) {
    const turnEntry = { urls: turnUrl.includes(',') ? turnUrl.split(',').map((u) => u.trim()).filter(Boolean) : turnUrl };
    if (turnUsername) turnEntry.username = turnUsername;
    if (turnCredential) turnEntry.credential = turnCredential;
    servers.push(turnEntry);
  }

  return servers;
}

/**
 * Verify that userId is the assigned mentor or assigned student of sessionId
 * and that an accepted mentoring connection exists in MongoDB.
 */
async function verifySessionParticipant(sessionId, userId) {
  if (!isValidObjectId(sessionId)) {
    return { error: 'Invalid session ID.', status: 400 };
  }

  const session = await Session.findById(sessionId)
    .populate('mentorId', 'name department currentYear')
    .populate('studentIds', 'name usn department semester section');

  if (!session) {
    return { error: 'Mentoring session not found.', status: 404 };
  }

  const uid = userId.toString();
  const isMentor = session.mentorId && session.mentorId._id.toString() === uid;
  const studentDoc = (session.studentIds || []).find((st) => st._id.toString() === uid);

  if (!isMentor && !studentDoc) {
    return { error: 'You are not authorized to access this mentoring session.', status: 403 };
  }

  // Enforce one-to-one accepted connection check against MongoDB.
  const targetStudentId = isMentor
    ? session.studentIds[0]?._id
    : studentDoc._id;
  const targetMentorId = session.mentorId?._id;

  if (!targetStudentId || !targetMentorId) {
    return { error: 'Session participants are incomplete.', status: 400 };
  }

  const connected = await hasAcceptedConnection(targetStudentId, targetMentorId);
  if (!connected) {
    return {
      error: 'An accepted mentoring connection is required to access this video session.',
      status: 403
    };
  }

  return {
    session,
    role: isMentor ? 'mentor' : 'student',
    studentDoc: session.studentIds[0]
  };
}

/**
 * POST /api/sessions (Student only)
 * Book a mentoring session with an accepted mentor.
 */
async function bookSession(req, res) {
  try {
    const body = req.body || {};
    const { mentorId } = body;
    const category = cleanString(body.category, 80);
    const topic = cleanString(body.topic, 300);
    const date = cleanString(body.date, 20);
    const time = cleanString(body.time, 10);

    if (!mentorId || !isValidObjectId(mentorId)) {
      return res.status(400).json({ error: 'Please select a valid mentor.' });
    }
    if (!SESSION_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Please select a valid mentoring session category.' });
    }
    if (topic.length < 3) {
      return res.status(400).json({ error: 'Please enter a topic or reason for the session.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Please select a valid date (YYYY-MM-DD).' });
    }
    if (!/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({ error: 'Please select a valid time (HH:mm).' });
    }

    const scheduledAt = new Date(`${date}T${time}:00`);
    if (Number.isNaN(scheduledAt.getTime())) {
      return res.status(400).json({ error: 'Invalid date or time value.' });
    }

    const connected = await hasAcceptedConnection(req.user._id, mentorId);
    if (!connected) {
      return res.status(403).json({
        error: 'You can only book sessions with mentors who have accepted your mentoring request.'
      });
    }

    const session = await Session.create({
      mentorId,
      studentIds: [req.user._id],
      category,
      topic,
      date,
      time,
      scheduledAt,
      status: 'scheduled',
      attendance: [],
      studentJoinTimes: []
    });

    await session.populate('mentorId', 'name department currentYear');

    return res.status(201).json({
      message: 'Mentoring session booked successfully!',
      session: {
        id: session._id,
        mentor: session.mentorId,
        category: session.category,
        topic: session.topic,
        date: session.date,
        time: session.time,
        scheduledAt: session.scheduledAt,
        status: session.status
      }
    });
  } catch (error) {
    console.error('Book session error:', error.message);
    return res.status(500).json({ error: 'Unable to book mentoring session.' });
  }
}

/**
 * GET /api/sessions
 */
async function listSessions(req, res) {
  try {
    const user = req.user;
    const now = new Date();

    if (user.role === 'student') {
      const sessions = await Session.find({ studentIds: user._id })
        .populate('mentorId', 'name department currentYear')
        .sort({ scheduledAt: -1 })
        .lean();

      const sessionIds = sessions.map((s) => s._id);
      const myRatings = await Rating.find({
        studentId: user._id,
        sessionId: { $in: sessionIds }
      }).lean();
      const ratingBySession = new Map(myRatings.map((r) => [r.sessionId.toString(), r]));

      const items = sessions.map((s) => {
        const myAtt = (s.attendance || []).find(
          (a) => a.studentId.toString() === user._id.toString()
        );
        const myJoin = (s.studentJoinTimes || []).find(
          (j) => j.studentId.toString() === user._id.toString()
        );
        const attStatus = myAtt ? myAtt.status : 'unmarked';
        const myRating = ratingBySession.get(s._id.toString()) || null;
        const canRate = s.status === 'completed' && attStatus === 'present' && !myRating;

        return {
          id: s._id,
          mentor: s.mentorId
            ? {
                id: s.mentorId._id,
                name: s.mentorId.name,
                department: s.mentorId.department,
                currentYear: s.mentorId.currentYear
              }
            : null,
          category: s.category,
          topic: s.topic,
          date: s.date,
          time: s.time,
          scheduledAt: s.scheduledAt,
          isUpcoming: s.status === 'in-progress' || (s.status === 'scheduled' && new Date(s.scheduledAt) >= now),
          status: s.status,
          actualStartTime: s.actualStartTime || null,
          actualEndTime: s.actualEndTime || null,
          durationSeconds: s.durationSeconds || 0,
          joinedAt: myJoin ? myJoin.joinedAt : null,
          attendanceStatus: attStatus,
          canRate,
          myRating: myRating
            ? { rating: myRating.rating, feedback: myRating.feedback, createdAt: myRating.createdAt }
            : null
        };
      });

      return res.json({ sessions: items });
    }

    // Mentor view
    const sessions = await Session.find({ mentorId: user._id })
      .populate('studentIds', 'name usn department semester section')
      .sort({ scheduledAt: -1 })
      .lean();

    const sessionIds = sessions.map((s) => s._id);
    const ratings = await Rating.find({
      mentorId: user._id,
      sessionId: { $in: sessionIds }
    })
      .populate('studentId', 'name usn')
      .lean();

    const ratingsBySession = new Map();
    for (const r of ratings) {
      const key = r.sessionId.toString();
      if (!ratingsBySession.has(key)) ratingsBySession.set(key, []);
      ratingsBySession.get(key).push({
        id: r._id,
        studentName: r.studentId ? r.studentId.name : 'Student',
        rating: r.rating,
        feedback: r.feedback || '',
        createdAt: r.createdAt
      });
    }

    const items = sessions.map((s) => {
      const attMap = new Map(
        (s.attendance || []).map((a) => [a.studentId.toString(), a.status])
      );
      const joinMap = new Map(
        (s.studentJoinTimes || []).map((j) => [j.studentId.toString(), j.joinedAt])
      );

      const students = (s.studentIds || []).map((st) => ({
        id: st._id,
        name: st.name,
        usn: st.usn,
        department: st.department,
        semester: st.semester,
        section: st.section,
        attendanceStatus: attMap.get(st._id.toString()) || 'unmarked',
        joinedAt: joinMap.get(st._id.toString()) || null
      }));

      const attendedStudents = students.filter((st) => st.attendanceStatus === 'present');
      const absentStudents = students.filter((st) => st.attendanceStatus === 'absent');

      return {
        id: s._id,
        category: s.category,
        topic: s.topic,
        date: s.date,
        time: s.time,
        scheduledAt: s.scheduledAt,
        isUpcoming: s.status === 'in-progress' || (s.status === 'scheduled' && new Date(s.scheduledAt) >= now),
        status: s.status,
        actualStartTime: s.actualStartTime || null,
        actualEndTime: s.actualEndTime || null,
        durationSeconds: s.durationSeconds || 0,
        students,
        attendedCount: attendedStudents.length,
        attendedStudents: attendedStudents.map((st) => st.name),
        absentStudents: absentStudents.map((st) => st.name),
        ratings: ratingsBySession.get(s._id.toString()) || []
      };
    });

    return res.json({ sessions: items });
  } catch (error) {
    console.error('List sessions error:', error.message);
    return res.status(500).json({ error: 'Unable to load sessions.' });
  }
}

/**
 * GET /api/sessions/history (Student only)
 */
async function getStudentHistory(req, res) {
  try {
    const sessions = await Session.find({ studentIds: req.user._id })
      .populate('mentorId', 'name department currentYear')
      .sort({ scheduledAt: -1 })
      .lean();

    const mapped = sessions.map((s) => {
      const entry = (s.attendance || []).find(
        (a) => a.studentId.toString() === req.user._id.toString()
      );
      const joinEntry = (s.studentJoinTimes || []).find(
        (j) => j.studentId.toString() === req.user._id.toString()
      );
      return {
        id: s._id,
        mentor: s.mentorId
          ? { id: s.mentorId._id, name: s.mentorId.name, department: s.mentorId.department }
          : null,
        category: s.category,
        topic: s.topic,
        date: s.date,
        time: s.time,
        status: s.status,
        actualStartTime: s.actualStartTime || null,
        actualEndTime: s.actualEndTime || null,
        durationSeconds: s.durationSeconds || 0,
        joinedAt: joinEntry ? joinEntry.joinedAt : null,
        attendanceStatus: entry ? entry.status : 'unmarked'
      };
    });

    const attended = mapped.filter((s) => s.attendanceStatus === 'present');
    const missed = mapped.filter((s) => s.attendanceStatus === 'absent');

    return res.json({
      summary: {
        bookedCount: mapped.length,
        attendedCount: attended.length,
        missedCount: missed.length
      },
      booked: mapped,
      attended,
      missed
    });
  } catch (error) {
    console.error('Get student history error:', error.message);
    return res.status(500).json({ error: 'Unable to load mentoring history.' });
  }
}

/**
 * GET /api/sessions/:id/call
 * Returns authenticated call room details + ICE server configuration for authorized participants only.
 */
async function getSessionCallInfo(req, res) {
  try {
    const check = await verifySessionParticipant(req.params.id, req.user._id);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }

    const { session, role, studentDoc } = check;
    if (session.status === 'completed') {
      return res.status(400).json({ error: 'This mentoring session has already been completed.' });
    }
    if (role === 'student' && session.status !== 'in-progress') {
      return res.status(403).json({
        error: 'Waiting for the mentor to start this session before joining.'
      });
    }

    const joinEntry = (session.studentJoinTimes || []).find(
      (j) => j.studentId.toString() === studentDoc._id.toString()
    );

    return res.json({
      call: {
        sessionId: session._id,
        topic: session.topic,
        category: session.category,
        date: session.date,
        time: session.time,
        status: session.status,
        actualStartTime: session.actualStartTime,
        myRole: role,
        mentor: {
          id: session.mentorId._id,
          name: session.mentorId.name,
          department: session.mentorId.department
        },
        student: {
          id: studentDoc._id,
          name: studentDoc.name,
          usn: studentDoc.usn,
          joinedAt: joinEntry ? joinEntry.joinedAt : null
        },
        iceServers: buildIceServers()
      }
    });
  } catch (error) {
    console.error('Get session call info error:', error.message);
    return res.status(500).json({ error: 'Unable to load video call details.' });
  }
}

/**
 * PATCH /api/sessions/:id/start (Mentor only)
 * Marks session as in-progress, records actualStartTime, and notifies the assigned student in real time.
 */
async function startSession(req, res) {
  try {
    const check = await verifySessionParticipant(req.params.id, req.user._id);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }
    if (check.role !== 'mentor') {
      return res.status(403).json({ error: 'Only the assigned mentor can start this session.' });
    }

    const { session, studentDoc } = check;
    if (session.status === 'completed') {
      return res.status(400).json({ error: 'Completed sessions cannot be started again.' });
    }

    if (session.status !== 'in-progress') {
      session.status = 'in-progress';
      if (!session.actualStartTime) {
        session.actualStartTime = new Date();
      }
      await session.save();
    }

    const io = req.app.get('io');
    if (io) {
      const payload = {
        sessionId: session._id.toString(),
        status: session.status,
        actualStartTime: session.actualStartTime,
        topic: session.topic,
        mentorName: session.mentorId.name
      };
      io.to(`user:${studentDoc._id.toString()}`).emit('session:started', payload);
      io.to(`video:${session._id.toString()}`).emit('session:started', payload);
    }

    return res.json({
      message: 'Session started. Waiting for student to join.',
      session: {
        id: session._id,
        status: session.status,
        actualStartTime: session.actualStartTime
      }
    });
  } catch (error) {
    console.error('Start session error:', error.message);
    return res.status(500).json({ error: 'Unable to start session.' });
  }
}

/**
 * PATCH /api/sessions/:id/end (Mentor only)
 * Ends the live session, calculates duration, records attendance (auto-derived from student join time
 * with optional mentor override), and notifies participants via Socket.IO.
 */
async function endSession(req, res) {
  try {
    const check = await verifySessionParticipant(req.params.id, req.user._id);
    if (check.error) {
      return res.status(check.status).json({ error: check.error });
    }
    if (check.role !== 'mentor') {
      return res.status(403).json({ error: 'Only the assigned mentor can end this session.' });
    }

    const { session, studentDoc } = check;
    if (session.status === 'completed') {
      return res.json({
        message: 'Session was already completed.',
        session: {
          id: session._id,
          status: session.status,
          actualStartTime: session.actualStartTime,
          actualEndTime: session.actualEndTime,
          durationSeconds: session.durationSeconds
        }
      });
    }

    const now = new Date();
    session.status = 'completed';
    if (!session.actualStartTime) {
      session.actualStartTime = now;
    }
    session.actualEndTime = now;
    session.durationSeconds = Math.max(
      0,
      Math.round((session.actualEndTime.getTime() - session.actualStartTime.getTime()) / 1000)
    );

    const allowedStudentIds = new Set(session.studentIds.map((st) => st._id.toString()));
    const joinedSet = new Set((session.studentJoinTimes || []).map((j) => j.studentId.toString()));
    const attMap = new Map(
      (session.attendance || []).map((a) => [a.studentId.toString(), a.status])
    );

    // Mentor explicit override (optional confirmation checkbox/list)
    if (Array.isArray((req.body || {}).attendance)) {
      for (const entry of req.body.attendance) {
        if (!entry || !isValidObjectId(entry.studentId)) continue;
        const sid = entry.studentId.toString();
        const st = cleanString(entry.status, 20).toLowerCase();
        if (allowedStudentIds.has(sid) && ATTENDANCE_STATUSES.includes(st)) {
          attMap.set(sid, st);
        }
      }
    }

    // Default any unmarked student based on actual join record
    for (const sid of allowedStudentIds) {
      if (!attMap.has(sid)) {
        attMap.set(sid, joinedSet.has(sid) ? 'present' : 'absent');
      }
    }

    session.attendance = Array.from(attMap.entries()).map(([studentId, status]) => ({
      studentId,
      status
    }));

    await session.save();

    const io = req.app.get('io');
    if (io) {
      const payload = {
        sessionId: session._id.toString(),
        status: session.status,
        actualStartTime: session.actualStartTime,
        actualEndTime: session.actualEndTime,
        durationSeconds: session.durationSeconds
      };
      io.to(`video:${session._id.toString()}`).emit('session:ended', payload);
      io.to(`user:${studentDoc._id.toString()}`).emit('session:ended', payload);
      io.to(`user:${req.user._id.toString()}`).emit('session:ended', payload);
    }

    return res.json({
      message: 'Session ended and attendance recorded.',
      session: {
        id: session._id,
        status: session.status,
        actualStartTime: session.actualStartTime,
        actualEndTime: session.actualEndTime,
        durationSeconds: session.durationSeconds,
        attendance: session.attendance
      }
    });
  } catch (error) {
    console.error('End session error:', error.message);
    return res.status(500).json({ error: 'Unable to end session.' });
  }
}

/**
 * PATCH /api/sessions/:id/manage (Mentor only)
 * Manual attendance adjustment and optional completion from My Classes.
 */
async function manageSession(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid session ID.' });
    }

    const session = await Session.findOne({ _id: id, mentorId: req.user._id });
    if (!session) {
      return res.status(404).json({ error: 'Session not found or not assigned to you.' });
    }

    const { attendance, markCompleted } = req.body || {};

    if (Array.isArray(attendance)) {
      const allowedStudentIds = new Set(session.studentIds.map((sid) => sid.toString()));
      const updatedMap = new Map(
        (session.attendance || []).map((a) => [a.studentId.toString(), a.status])
      );

      for (const entry of attendance) {
        if (!entry || !isValidObjectId(entry.studentId)) continue;
        const sid = entry.studentId.toString();
        const st = cleanString(entry.status, 20).toLowerCase();
        if (allowedStudentIds.has(sid) && ATTENDANCE_STATUSES.includes(st)) {
          updatedMap.set(sid, st);
        }
      }

      session.attendance = Array.from(updatedMap.entries()).map(([studentId, status]) => ({
        studentId,
        status
      }));
    }

    if (markCompleted === true) {
      const now = new Date();
      session.status = 'completed';
      if (session.actualStartTime && !session.actualEndTime) {
        session.actualEndTime = now;
        session.durationSeconds = Math.max(
          0,
          Math.round((now.getTime() - session.actualStartTime.getTime()) / 1000)
        );
      }
    }

    await session.save();

    return res.json({
      message: markCompleted
        ? 'Session marked as completed and attendance saved.'
        : 'Attendance updated successfully.',
      session
    });
  } catch (error) {
    console.error('Manage session error:', error.message);
    return res.status(500).json({ error: 'Unable to update session.' });
  }
}

/**
 * POST /api/sessions/:id/rate (Student only)
 */
async function rateSession(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid session ID.' });
    }

    const ratingVal = Number((req.body || {}).rating);
    const feedback = cleanString((req.body || {}).feedback, 1000);

    if (!Number.isInteger(ratingVal) || ratingVal < 1 || ratingVal > 5) {
      return res.status(400).json({ error: 'Rating must be a whole number from 1 to 5.' });
    }

    const session = await Session.findById(id);
    if (!session) {
      return res.status(404).json({ error: 'Session not found.' });
    }

    const isParticipant = session.studentIds.some(
      (sid) => sid.toString() === req.user._id.toString()
    );
    if (!isParticipant) {
      return res.status(403).json({ error: 'You are not a participant of this session.' });
    }

    if (session.status !== 'completed') {
      return res.status(400).json({ error: 'You can only rate a session after it is completed.' });
    }

    const attendanceEntry = (session.attendance || []).find(
      (a) => a.studentId.toString() === req.user._id.toString()
    );
    if (!attendanceEntry || attendanceEntry.status !== 'present') {
      return res.status(403).json({
        error: 'Only students who attended this session can submit a rating.'
      });
    }

    const existing = await Rating.findOne({
      studentId: req.user._id,
      sessionId: session._id
    });
    if (existing) {
      return res.status(409).json({ error: 'You have already rated this session.' });
    }

    const rating = await Rating.create({
      studentId: req.user._id,
      mentorId: session.mentorId,
      sessionId: session._id,
      rating: ratingVal,
      feedback
    });

    return res.status(201).json({
      message: 'Thank you for rating your mentoring session!',
      rating: {
        id: rating._id,
        rating: rating.rating,
        feedback: rating.feedback,
        createdAt: rating.createdAt
      }
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({ error: 'You have already rated this session.' });
    }
    console.error('Rate session error:', error.message);
    return res.status(500).json({ error: 'Unable to submit rating.' });
  }
}

module.exports = {
  buildIceServers,
  verifySessionParticipant,
  bookSession,
  listSessions,
  getStudentHistory,
  getSessionCallInfo,
  startSession,
  endSession,
  manageSession,
  rateSession
};
