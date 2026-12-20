const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    usn: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true
    },
    currentYear: {
      type: Number,
      required: true,
      min: 1,
      max: 4
    },
    semester: {
      type: Number,
      required: true,
      min: 1,
      max: 8
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true
    },
    department: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    section: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 10
    },
    passwordHash: {
      type: String,
      required: true,
      select: false
    },
    role: {
      type: String,
      enum: ['student', 'mentor'],
      required: true
    },
    // Mentor profile details
    skills: {
      type: [String],
      default: []
    },
    expertise: {
      type: [String],
      default: []
    }
  },
  {
    timestamps: true
  }
);

userSchema.index({ role: 1, department: 1, currentYear: 1 });
userSchema.index({ name: 1 });

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    name: this.name,
    usn: this.usn,
    currentYear: this.currentYear,
    semester: this.semester,
    email: this.email,
    department: this.department,
    section: this.section,
    role: this.role,
    skills: this.skills || [],
    expertise: this.expertise || [],
    createdAt: this.createdAt,
    updatedAt: this.updatedAt
  };
};

// Public student card for mentors (no passwordHash, no email unless needed — strictly requested fields).
userSchema.methods.toPublicStudentJSON = function toPublicStudentJSON() {
  return {
    id: this._id,
    name: this.name,
    usn: this.usn,
    department: this.department,
    currentYear: this.currentYear,
    semester: this.semester,
    section: this.section
  };
};

// Public mentor card for students (never exposes passwordHash or email).
userSchema.methods.toPublicMentorJSON = function toPublicMentorJSON(ratingInfo = {}) {
  return {
    id: this._id,
    name: this.name,
    department: this.department,
    currentYear: this.currentYear,
    skills: this.skills || [],
    expertise: this.expertise || [],
    averageRating: ratingInfo.averageRating ?? 0,
    ratingCount: ratingInfo.ratingCount ?? 0
  };
};

module.exports = mongoose.model('User', userSchema);
