const mongoose = require('mongoose');
const { SESSION_CATEGORIES, SESSION_STATUSES, ATTENDANCE_STATUSES } = require('../utils/validators');

const attendanceEntrySchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    status: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      required: true
    }
  },
  { _id: false }
);

const studentJoinEntrySchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    joinedAt: {
      type: Date,
      required: true
    }
  },
  { _id: false }
);

const sessionSchema = new mongoose.Schema(
  {
    mentorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    studentIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one student must be part of the session.'
      }
    },
    category: {
      type: String,
      enum: SESSION_CATEGORIES,
      required: true
    },
    topic: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300
    },
    date: {
      type: String, // YYYY-MM-DD
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/
    },
    time: {
      type: String, // HH:mm
      required: true,
      match: /^\d{2}:\d{2}$/
    },
    scheduledAt: {
      type: Date,
      required: true
    },
    status: {
      type: String,
      enum: SESSION_STATUSES,
      default: 'scheduled'
    },
    actualStartTime: {
      type: Date,
      default: null
    },
    actualEndTime: {
      type: Date,
      default: null
    },
    durationSeconds: {
      type: Number,
      default: 0,
      min: 0
    },
    studentJoinTimes: {
      type: [studentJoinEntrySchema],
      default: []
    },
    attendance: {
      type: [attendanceEntrySchema],
      default: []
    }
  },
  {
    timestamps: true
  }
);

sessionSchema.index({ mentorId: 1, scheduledAt: -1 });
sessionSchema.index({ studentIds: 1, scheduledAt: -1 });
sessionSchema.index({ status: 1, scheduledAt: 1 });

module.exports = mongoose.model('Session', sessionSchema);
