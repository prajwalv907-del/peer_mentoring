const path = require('path');
const Resource = require('../models/Resource');
const {
  isDriveConfigured,
  uploadFileToDrive,
  getDriveFileStream,
  deleteFileFromDrive
} = require('../services/googleDriveService');
const {
  RESOURCE_CATEGORIES,
  RESOURCE_CATEGORY_LABELS,
  validateExternalUrl,
  isVideoUrl,
  cleanString,
  escapeRegex,
  isValidObjectId,
  parsePagination
} = require('../utils/validators');

const ALLOWED_EXTENSIONS = {
  '.pdf': { format: 'pdf', mimes: ['application/pdf'] },
  '.doc': { format: 'doc', mimes: ['application/msword'] },
  '.docx': {
    format: 'docx',
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document']
  },
  '.mp4': { format: 'video', mimes: ['video/mp4'] },
  '.webm': { format: 'video', mimes: ['video/webm'] },
  '.ogg': { format: 'video', mimes: ['video/ogg'] },
  '.mov': { format: 'video', mimes: ['video/quicktime'] }
};

function formatResource(doc) {
  const obj = doc.toObject ? doc.toObject() : doc;
  const uploader =
    obj.uploadedBy && typeof obj.uploadedBy === 'object'
      ? {
          id: obj.uploadedBy._id,
          name: obj.uploadedBy.name,
          department: obj.uploadedBy.department || '',
          currentYear: obj.uploadedBy.currentYear || null
        }
      : null;

  const isUploaded = Boolean(obj.driveFileId);
  return {
    id: obj._id,
    title: obj.title,
    category: obj.category,
    categoryLabel: RESOURCE_CATEGORY_LABELS[obj.category] || obj.category,
    subject: obj.subject,
    description: obj.description || '',
    format: obj.format,
    isUploaded,
    fileName: obj.fileName || null,
    mimeType: obj.mimeType || null,
    fileSize: obj.fileSize || null,
    externalUrl: obj.externalUrl || null,
    previewUrl: isUploaded ? `/api/resources/${obj._id}/preview` : obj.externalUrl,
    downloadUrl: isUploaded ? `/api/resources/${obj._id}/download` : null,
    uploadedBy: uploader,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt
  };
}

/**
 * GET /api/resources
 */
async function listResources(req, res) {
  try {
    const { page, limit, skip } = parsePagination(req.query, 24, 60);
    const filter = {};

    const category = cleanString(req.query.category, 40).toLowerCase();
    if (category && RESOURCE_CATEGORIES.includes(category)) {
      filter.category = category;
    }

    const format = cleanString(req.query.format, 20).toLowerCase();
    if (format && ['pdf', 'doc', 'docx', 'video', 'link'].includes(format)) {
      filter.format = format;
    }

    const search = cleanString(req.query.search, 120);
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ title: rx }, { subject: rx }, { description: rx }];
    }

    if (req.query.mine === 'true' && req.user.role === 'mentor') {
      filter.uploadedBy = req.user._id;
    }

    const [total, resources] = await Promise.all([
      Resource.countDocuments(filter),
      Resource.find(filter)
        .populate('uploadedBy', 'name department currentYear')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
    ]);

    return res.json({
      resources: resources.map(formatResource),
      driveConfigured: isDriveConfigured(),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error) {
    console.error('List resources error:', error.message);
    return res.status(500).json({ error: 'Unable to load resources.' });
  }
}

/**
 * POST /api/resources (Mentor only)
 * Supports multipart file upload (to Google Drive API v3) OR external URL (learning link / video link).
 */
async function createResource(req, res) {
  try {
    const body = req.body || {};
    const title = cleanString(body.title, 180);
    const category = cleanString(body.category, 40).toLowerCase();
    const subject = cleanString(body.subject, 120);
    const description = cleanString(body.description, 1500);
    const rawExternalUrl = cleanString(body.externalUrl, 1000);
    const requestedFormat = cleanString(body.format, 20).toLowerCase();

    const errors = [];
    if (title.length < 2) errors.push('Resource title is required.');
    if (!RESOURCE_CATEGORIES.includes(category)) {
      errors.push('Please select a valid resource category.');
    }
    if (!subject) errors.push('Subject is required.');
    if (errors.length > 0) {
      return res.status(400).json({ error: errors[0], errors });
    }

    // Mode 1: Uploaded file -> Google Drive API v3
    if (req.file) {
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const allowed = ALLOWED_EXTENSIONS[ext];
      if (!allowed) {
        return res.status(400).json({
          error: 'Unsupported file format. Allowed: PDF, DOC, DOCX, MP4, WEBM, OGG, MOV.'
        });
      }

      if (!isDriveConfigured()) {
        return res.status(503).json({
          error:
            'Google Drive storage is not configured on the server yet. You can still share external learning or video URLs, or configure GOOGLE_DRIVE_* variables in .env.'
        });
      }

      const uploaded = await uploadFileToDrive({
        buffer: req.file.buffer,
        originalName: `${Date.now()}-${path.basename(req.file.originalname)}`,
        mimeType: req.file.mimetype || allowed.mimes[0]
      });

      const resource = await Resource.create({
        title,
        category,
        subject,
        description,
        format: allowed.format,
        driveFileId: uploaded.fileId,
        fileName: req.file.originalname,
        mimeType: uploaded.mimeType,
        fileSize: uploaded.size,
        externalUrl: null,
        uploadedBy: req.user._id
      });

      await resource.populate('uploadedBy', 'name department currentYear');
      return res.status(201).json({
        message: 'Resource uploaded to Google Drive and published!',
        resource: formatResource(resource)
      });
    }

    // Mode 2: External URL (video link or external learning link)
    if (!rawExternalUrl) {
      return res.status(400).json({
        error: 'Please upload a file (PDF, DOC, DOCX, Video) or provide an external URL.'
      });
    }

    const urlCheck = validateExternalUrl(rawExternalUrl);
    if (!urlCheck.valid) {
      return res.status(400).json({ error: urlCheck.error });
    }

    const format =
      requestedFormat === 'video' || isVideoUrl(urlCheck.url) ? 'video' : 'link';

    const resource = await Resource.create({
      title,
      category,
      subject,
      description,
      format,
      driveFileId: null,
      fileName: null,
      mimeType: null,
      fileSize: null,
      externalUrl: urlCheck.url,
      uploadedBy: req.user._id
    });

    await resource.populate('uploadedBy', 'name department currentYear');
    return res.status(201).json({
      message: 'Resource published successfully!',
      resource: formatResource(resource)
    });
  } catch (error) {
    console.error('Create resource error:', error.message);
    const status = error.status || 500;
    return res.status(status).json({
      error: error.status ? error.message : 'Unable to upload resource. Please try again.'
    });
  }
}

/**
 * GET /api/resources/:id/preview
 * Authenticated inline preview/streaming from Google Drive.
 */
async function previewResource(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    const resource = await Resource.findById(id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found.' });
    }
    if (!resource.driveFileId) {
      return res.redirect(resource.externalUrl);
    }

    const { metadata, stream, headers, status } = await getDriveFileStream(
      resource.driveFileId,
      req.headers.range || null
    );

    const safeName = (resource.fileName || metadata.name || 'resource').replace(/["\r\n]/g, '');
    res.status(status === 206 ? 206 : 200);
    res.setHeader('Content-Type', resource.mimeType || metadata.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    if (headers['content-range']) res.setHeader('Content-Range', headers['content-range']);
    if (headers['accept-ranges']) res.setHeader('Accept-Ranges', headers['accept-ranges']);
    if (headers['content-length']) {
      res.setHeader('Content-Length', headers['content-length']);
    } else if (metadata.size) {
      res.setHeader('Content-Length', metadata.size);
    }

    stream.on('error', (err) => {
      console.error('Drive preview stream error:', err.message);
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } catch (error) {
    console.error('Preview resource error:', error.message);
    return res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to preview file from Google Drive.'
    });
  }
}

/**
 * GET /api/resources/:id/download
 * Authenticated attachment download from Google Drive.
 */
async function downloadResource(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    const resource = await Resource.findById(id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found.' });
    }
    if (!resource.driveFileId) {
      return res.status(400).json({ error: 'External link resources cannot be downloaded through the server.' });
    }

    const { metadata, stream } = await getDriveFileStream(resource.driveFileId);
    const safeName = (resource.fileName || metadata.name || 'resource').replace(/["\r\n]/g, '');

    res.setHeader('Content-Type', resource.mimeType || metadata.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    if (metadata.size) res.setHeader('Content-Length', metadata.size);

    stream.on('error', (err) => {
      console.error('Drive download stream error:', err.message);
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } catch (error) {
    console.error('Download resource error:', error.message);
    return res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to download file from Google Drive.'
    });
  }
}

/**
 * DELETE /api/resources/:id (Owner mentor only)
 */
async function deleteResource(req, res) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    const resource = await Resource.findById(id);
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found.' });
    }
    if (resource.uploadedBy.toString() !== req.user._id.toString()) {
      return res.status(403).json({ error: 'You can only delete resources that you uploaded.' });
    }

    if (resource.driveFileId) {
      await deleteFileFromDrive(resource.driveFileId);
    }

    await resource.deleteOne();
    return res.json({ message: 'Resource deleted successfully.' });
  } catch (error) {
    console.error('Delete resource error:', error.message);
    return res.status(500).json({ error: 'Unable to delete resource.' });
  }
}

module.exports = {
  listResources,
  createResource,
  previewResource,
  downloadResource,
  deleteResource
};
