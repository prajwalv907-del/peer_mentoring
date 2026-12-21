const User = require('../models/User');
const Rating = require('../models/Rating');
const MentoringRequest = require('../models/MentoringRequest');
const {
  deriveRoleAndValidateAcademic,
  normalizeUsn,
  isValidUsn,
  isValidSection,
  normalizeStringArray,
  cleanString,
  escapeRegex,
  isValidObjectId,
  parsePagination
} = require('../utils/validators');

async function getRatingMap(mentorIds) {
  if (!mentorIds.length) return new Map();
  const agg = await Rating.aggregate([
    { $match: { mentorId: { $in: mentorIds } } },
    {
      $group: {
        _id: '$mentorId',
        averageRating: { $avg: '$rating' },
        ratingCount: { $sum: 1 }
      }
    }
  ]);

  const map = new Map();
  for (const row of agg) {
    map.set(row._id.toString(), {
      averageRating: Math.round(row.averageRating * 10) / 10,
      ratingCount: row.ratingCount
    });
  }
  return map;
}

/**
 * GET /api/users/profile
 */
async function getProfile(req, res) {
  const userData = req.user.toSafeJSON();
  if (req.user.role === 'mentor') {
    const ratingMap = await getRatingMap([req.user._id]);
    const info = ratingMap.get(req.user._id.toString()) || { averageRating: 0, ratingCount: 0 };
    userData.averageRating = info.averageRating;
    userData.ratingCount = info.ratingCount;
  }
  return res.json({ user: userData });
}

/**
 * PUT /api/users/profile
 * Allows both students and mentors to update their permitted profile fields.
 * Email, role, and passwordHash cannot be changed through this endpoint.
 */
async function updateProfile(req, res) {
  try {
    const user = req.user;
    const body = req.body || {};

    if (body.name !== undefined) {
      const name = cleanString(body.name, 120);
      if (name.length < 2) {
        return res.status(400).json({ error: 'Name must be at least 2 characters.' });
      }
      user.name = name;
    }

    if (body.usn !== undefined) {
      const usn = normalizeUsn(body.usn);
      if (!isValidUsn(usn)) {
        return res.status(400).json({ error: 'USN must be 5 to 20 alphanumeric characters.' });
      }
      if (usn !== user.usn) {
        const existingUsn = await User.findOne({ _id: { $ne: user._id }, usn });
        if (existingUsn) {
          return res.status(409).json({ error: 'This USN is already registered with another account.' });
        }
        user.usn = usn;
      }
    }

    if (body.department !== undefined) {
      const department = cleanString(body.department, 120);
      if (!department) {
        return res.status(400).json({ error: 'Department cannot be empty.' });
      }
      user.department = department;
    }

    if (body.section !== undefined) {
      const section = cleanString(body.section, 10).toUpperCase();
      if (!isValidSection(section)) {
        return res.status(400).json({ error: 'Please enter a valid section (e.g. A, B, C).' });
      }
      user.section = section;
    }

    if (body.currentYear !== undefined || body.semester !== undefined) {
      const nextYear = body.currentYear !== undefined ? body.currentYear : user.currentYear;
      const nextSem = body.semester !== undefined ? body.semester : user.semester;
      const academic = deriveRoleAndValidateAcademic(nextYear, nextSem);
      if (!academic.valid) {
        return res.status(400).json({ error: academic.error });
      }
      if (academic.role !== user.role) {
        return res.status(400).json({
          error:
            user.role === 'student'
              ? 'Student accounts must remain in Year 1 (Semester 1 or 2).'
              : 'Mentor accounts must remain in Year 2 to Year 4 (Semester 3 to 8).'
        });
      }
      user.currentYear = academic.currentYear;
      user.semester = academic.semester;
    }

    if (user.role === 'mentor') {
      if (body.skills !== undefined) {
        user.skills = normalizeStringArray(body.skills, 20, 60);
      }
      if (body.expertise !== undefined) {
        user.expertise = normalizeStringArray(body.expertise, 20, 60);
      }
    }

    await user.save();
    return res.json({
      message: 'Profile updated successfully.',
      user: user.toSafeJSON()
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({ error: 'This USN is already registered with another account.' });
    }
    console.error('Update profile error:', error.message);
    return res.status(500).json({ error: 'Unable to update profile.' });
  }
}

/**
 * GET /api/users/mentors (Student role)
 * Searchable list of mentors with rating + current student's request status.
 */
async function searchMentors(req, res) {
  try {
    const { page, limit, skip } = parsePagination(req.query, 20, 50);
    const filter = { role: 'mentor' };

    const department = cleanString(req.query.department, 120);
    if (department) {
      filter.department = new RegExp(`^${escapeRegex(department)}$`, 'i');
    }

    const year = Number(req.query.year);
    if (Number.isInteger(year) && year >= 2 && year <= 4) {
      filter.currentYear = year;
    }

    const search = cleanString(req.query.search, 120);
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { name: rx },
        { department: rx },
        { skills: rx },
        { expertise: rx }
      ];
    }

    const [total, mentors, departments] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .select('name department currentYear skills expertise')
        .sort({ currentYear: -1, name: 1 })
        .skip(skip)
        .limit(limit),
      User.distinct('department', { role: 'mentor' })
    ]);

    const mentorIds = mentors.map((m) => m._id);
    const [ratingMap, myRequests] = await Promise.all([
      getRatingMap(mentorIds),
      MentoringRequest.find({
        studentId: req.user._id,
        mentorId: { $in: mentorIds }
      })
        .sort({ createdAt: -1 })
        .lean()
    ]);

    // Latest request per mentor (prioritize accepted > pending > rejected)
    const requestMap = new Map();
    const priority = { accepted: 3, pending: 2, rejected: 1 };
    for (const reqDoc of myRequests) {
      const mid = reqDoc.mentorId.toString();
      const existing = requestMap.get(mid);
      if (!existing || priority[reqDoc.status] > priority[existing.status]) {
        requestMap.set(mid, {
          id: reqDoc._id,
          status: reqDoc.status,
          reason: reqDoc.reason,
          createdAt: reqDoc.createdAt
        });
      }
    }

    const items = mentors.map((m) => {
      const id = m._id.toString();
      return {
        ...m.toPublicMentorJSON(ratingMap.get(id)),
        request: requestMap.get(id) || null
      };
    });

    return res.json({
      mentors: items,
      departments: departments.filter(Boolean).sort(),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error) {
    console.error('Search mentors error:', error.message);
    return res.status(500).json({ error: 'Unable to load mentors.' });
  }
}

/**
 * GET /api/users/students (Mentor role)
 * Search registered first-year student profiles (safe fields only — no password/sensitive data).
 */
async function searchStudents(req, res) {
  try {
    const { page, limit, skip } = parsePagination(req.query, 20, 50);
    const filter = { role: 'student', currentYear: 1 };

    const department = cleanString(req.query.department, 120);
    if (department) {
      filter.department = new RegExp(`^${escapeRegex(department)}$`, 'i');
    }

    const semester = Number(req.query.semester);
    if (semester === 1 || semester === 2) {
      filter.semester = semester;
    }

    const section = cleanString(req.query.section, 10).toUpperCase();
    if (section) {
      filter.section = section;
    }

    const search = cleanString(req.query.search, 120);
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { usn: rx }, { department: rx }, { section: rx }];
    }

    const [total, students, departments] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .select('name usn department currentYear semester section')
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit),
      User.distinct('department', { role: 'student', currentYear: 1 })
    ]);

    return res.json({
      students: students.map((s) => s.toPublicStudentJSON()),
      departments: departments.filter(Boolean).sort(),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error) {
    console.error('Search students error:', error.message);
    return res.status(500).json({ error: 'Unable to load students.' });
  }
}

/**
 * GET /api/users/mentors/:id
 */
async function getMentorById(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid mentor ID.' });
    }
    const mentor = await User.findOne({ _id: id, role: 'mentor' }).select(
      'name department currentYear skills expertise'
    );
    if (!mentor) {
      return res.status(404).json({ error: 'Mentor not found.' });
    }
    const ratingMap = await getRatingMap([mentor._id]);
    return res.json({
      mentor: mentor.toPublicMentorJSON(ratingMap.get(mentor._id.toString()))
    });
  } catch (error) {
    console.error('Get mentor by id error:', error.message);
    return res.status(500).json({ error: 'Unable to load mentor.' });
  }
}

module.exports = {
  getProfile,
  updateProfile,
  searchMentors,
  searchStudents,
  getMentorById,
  getRatingMap
};
