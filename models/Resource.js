const mongoose = require('mongoose');
const { RESOURCE_CATEGORIES, RESOURCE_FORMATS } = require('../utils/validators');

const resourceSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180
    },
    category: {
      type: String,
      enum: RESOURCE_CATEGORIES,
      required: true
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1500
    },
    format: {
      type: String,
      enum: RESOURCE_FORMATS,
      required: true
    },
    // Stored ONLY for uploaded files (Google Drive API v3) — never binary/base64!
    driveFileId: {
      type: String,
      trim: true,
      default: null
    },
    fileName: {
      type: String,
      trim: true,
      default: null
    },
    mimeType: {
      type: String,
      trim: true,
      default: null
    },
    fileSize: {
      type: Number,
      default: null
    },
    // Stored ONLY for external links or external video URLs
    externalUrl: {
      type: String,
      trim: true,
      default: null
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true
  }
);

resourceSchema.index({ category: 1, createdAt: -1 });
resourceSchema.index({ uploadedBy: 1, createdAt: -1 });
resourceSchema.index({ subject: 1 });

module.exports = mongoose.model('Resource', resourceSchema);
