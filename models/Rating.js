const mongoose = require('mongoose');

const ratingSchema = new mongoose.Schema(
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
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Session',
      required: true
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5
    },
    feedback: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000
    }
  },
  {
    timestamps: true
  }
);

// Only one rating per student per completed session.
ratingSchema.index({ studentId: 1, sessionId: 1 }, { unique: true });
ratingSchema.index({ mentorId: 1, createdAt: -1 });

module.exports = mongoose.model('Rating', ratingSchema);
