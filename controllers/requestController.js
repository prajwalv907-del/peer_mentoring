const MentoringRequest = require('../models/MentoringRequest');
const User = require('../models/User');
const { cleanString, isValidObjectId } = require('../utils/validators');

/**
 * Helper used across chat & session modules to verify an accepted connection exists.
 */
async function hasAcceptedConnection(studentId, mentorId) {
  const doc = await MentoringRequest.findOne({
    studentId,
    mentorId,
    status: 'accepted'
  }).select('_id');
  return Boolean(doc);
}

/**
 * POST /api/requests (Student only)
 * Send a mentoring request to a mentor with a reason.
 * Prevents duplicate pending or accepted requests.
 */
async function createRequest(req, res) {
  try {
    const { mentorId } = req.body || {};
    const reason = cleanString((req.body || {}).reason, 1000);

    if (!mentorId || !isValidObjectId(mentorId)) {
      return res.status(400).json({ error: 'A valid mentor ID is required.' });
    }
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Please provide a brief reason (at least 5 characters).' });
    }

    const mentor = await User.findOne({ _id: mentorId, role: 'mentor' }).select('name');
    if (!mentor) {
      return res.status(404).json({ error: 'Mentor not found.' });
    }

    const existing = await MentoringRequest.findOne({
      studentId: req.user._id,
      mentorId,
      status: { $in: ['pending', 'accepted'] }
    });

    if (existing) {
      return res.status(409).json({
        error:
          existing.status === 'accepted'
            ? 'You are already connected with this mentor.'
            : 'You already have a pending request with this mentor.'
      });
    }

    const created = await MentoringRequest.create({
      studentId: req.user._id,
      mentorId,
      reason,
      status: 'pending'
    });

    await created.populate('mentorId', 'name department currentYear skills expertise');

    return res.status(201).json({
      message: `Mentoring request sent to ${mentor.name}.`,
      request: {
        id: created._id,
        mentor: created.mentorId,
        reason: created.reason,
        status: created.status,
        createdAt: created.createdAt
      }
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        error: 'A pending or accepted request already exists with this mentor.'
      });
    }
    console.error('Create mentoring request error:', error.message);
    return res.status(500).json({ error: 'Unable to send mentoring request.' });
  }
}

/**
 * GET /api/requests
 * Student: returns requests sent by the student.
 * Mentor: returns requests received by the mentor (with student academic details).
 */
async function listRequests(req, res) {
  try {
    const statusFilter = cleanString(req.query.status, 20).toLowerCase();
    const filter = {};
    if (['pending', 'accepted', 'rejected'].includes(statusFilter)) {
      filter.status = statusFilter;
    }

    if (req.user.role === 'student') {
      filter.studentId = req.user._id;
      const requests = await MentoringRequest.find(filter)
        .populate('mentorId', 'name department currentYear skills expertise')
        .sort({ createdAt: -1 });

      return res.json({
        requests: requests.map((r) => ({
          id: r._id,
          mentor: r.mentorId
            ? {
                id: r.mentorId._id,
                name: r.mentorId.name,
                department: r.mentorId.department,
                currentYear: r.mentorId.currentYear,
                skills: r.mentorId.skills || [],
                expertise: r.mentorId.expertise || []
              }
            : null,
          reason: r.reason,
          status: r.status,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt
        }))
      });
    }

    // Mentor view
    filter.mentorId = req.user._id;
    const requests = await MentoringRequest.find(filter)
      .populate('studentId', 'name usn department currentYear semester section')
      .sort({ createdAt: -1 });

    return res.json({
      requests: requests.map((r) => ({
        id: r._id,
        student: r.studentId
          ? {
              id: r.studentId._id,
              name: r.studentId.name,
              usn: r.studentId.usn,
              department: r.studentId.department,
              currentYear: r.studentId.currentYear,
              semester: r.studentId.semester,
              section: r.studentId.section
            }
          : null,
        reason: r.reason,
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt
      }))
    });
  } catch (error) {
    console.error('List mentoring requests error:', error.message);
    return res.status(500).json({ error: 'Unable to load mentoring requests.' });
  }
}

/**
 * PATCH /api/requests/:id (Mentor only)
 * Accept or reject a mentoring request.
 */
async function respondToRequest(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid request ID.' });
    }

    const action = cleanString((req.body || {}).status || (req.body || {}).action, 20).toLowerCase();
    let nextStatus;
    if (action === 'accepted' || action === 'accept') nextStatus = 'accepted';
    else if (action === 'rejected' || action === 'reject') nextStatus = 'rejected';
    else {
      return res.status(400).json({ error: 'Status must be accepted or rejected.' });
    }

    const requestDoc = await MentoringRequest.findOne({
      _id: id,
      mentorId: req.user._id
    }).populate('studentId', 'name usn department currentYear semester section');

    if (!requestDoc) {
      return res.status(404).json({ error: 'Mentoring request not found.' });
    }
    if (requestDoc.status !== 'pending') {
      return res.status(400).json({ error: `This request has already been ${requestDoc.status}.` });
    }

    requestDoc.status = nextStatus;
    await requestDoc.save();

    return res.json({
      message:
        nextStatus === 'accepted'
          ? `Accepted mentoring request from ${requestDoc.studentId?.name || 'student'}. Messaging and session booking are now enabled.`
          : `Rejected mentoring request from ${requestDoc.studentId?.name || 'student'}.`,
      request: {
        id: requestDoc._id,
        student: requestDoc.studentId,
        reason: requestDoc.reason,
        status: requestDoc.status,
        updatedAt: requestDoc.updatedAt
      }
    });
  } catch (error) {
    console.error('Respond to request error:', error.message);
    return res.status(500).json({ error: 'Unable to update request status.' });
  }
}

module.exports = {
  hasAcceptedConnection,
  createRequest,
  listRequests,
  respondToRequest
};
