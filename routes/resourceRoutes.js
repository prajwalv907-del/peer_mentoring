const express = require('express');
const multer = require('multer');
const {
  listResources,
  createResource,
  previewResource,
  downloadResource,
  deleteResource
} = require('../controllers/resourceController');
const { authenticate, verifyCsrf } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const router = express.Router();

const maxUploadMb = Number(process.env.MAX_UPLOAD_SIZE_MB) > 0
  ? Number(process.env.MAX_UPLOAD_SIZE_MB)
  : 25;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxUploadMb * 1024 * 1024
  }
});

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        error: `File size exceeds the maximum allowed limit of ${maxUploadMb} MB.`
      });
    }
    return res.status(400).json({ error: err.message || 'File upload failed.' });
  });
}

router.use(authenticate);

router.get('/', listResources);
router.get('/:id/preview', previewResource);
router.get('/:id/download', downloadResource);
router.post('/', verifyCsrf, requireRole('mentor'), handleUpload, createResource);
router.delete('/:id', verifyCsrf, requireRole('mentor'), deleteResource);

module.exports = router;
