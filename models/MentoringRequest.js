const mongoose = require('mongoose');
const { REQUEST_STATUSES } = require('../utils/validators');

const mentoringRequestSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    mentorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000
    },
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      default: 'pending'
    }
  },
  {
    timestamps: true
  }
);

// Prevent duplicate pending or accepted requests between the same student and mentor.
mentoringRequestSchema.index(
  { studentId: 1, mentorId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['pending', 'accepted'] }
    }
  }
);
mentoringRequestSchema.index({ mentorId: 1, status: 1, createdAt: -1 });
mentoringRequestSchema.index({ studentId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('MentoringRequest', mentoringRequestSchema);
