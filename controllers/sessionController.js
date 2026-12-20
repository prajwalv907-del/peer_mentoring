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

    // Must have an accepted mentoring request!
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
      attendance: []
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
 * Student: returns sessions for My Lessons (upcoming, scheduled, completed) with student's attendance & rating.
 * Mentor: returns sessions for My Classes (upcoming/scheduled, conducted/completed) with attendance names, ratings & feedback.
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
          isUpcoming: s.status === 'scheduled' && new Date(s.scheduledAt) >= now,
          status: s.status,
          attendanceStatus: attStatus,
          canRate,
          myRating: myRating
            ? { rating: myRating.rating, feedback: myRating.feedback, createdAt: myRating.createdAt }
            : null
        };
      });

      return res.json({ sessions: items });
    }

    // Mentor view (My Classes + Mentor History)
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
      const students = (s.studentIds || []).map((st) => ({
        id: st._id,
        name: st.name,
        usn: st.usn,
        department: st.department,
        semester: st.semester,
        section: st.section,
        attendanceStatus: attMap.get(st._id.toString()) || 'unmarked'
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
        isUpcoming: s.status === 'scheduled' && new Date(s.scheduledAt) >= now,
        status: s.status,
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
 * Derived directly from Session and attendance records — no duplicate history collection.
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
 * PATCH /api/sessions/:id/manage (Mentor only)
 * Mark attendance (present / absent per student) and optionally mark session as completed.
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
      session.status = 'completed';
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
 * Submit 1-5 star rating and written feedback after attending a completed session.
 * Enforces strictly ONE rating per student per completed session.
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
  bookSession,
  listSessions,
  getStudentHistory,
  manageSession,
  rateSession
};
