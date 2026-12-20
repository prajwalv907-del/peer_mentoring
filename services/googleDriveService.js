const { Readable } = require('stream');
const { google } = require('googleapis');

function getDriveConfig() {
  return {
    clientId: process.env.GOOGLE_DRIVE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_DRIVE_REDIRECT_URI || 'https://developers.google.com/oauthplayground',
    refreshToken: process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '',
    folderId: process.env.GOOGLE_DRIVE_FOLDER_ID || ''
  };
}

function isDriveConfigured() {
  const cfg = getDriveConfig();
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.refreshToken);
}

function createDriveClient() {
  const cfg = getDriveConfig();
  if (!isDriveConfigured()) {
    const err = new Error(
      'Google Drive storage is not configured. Set GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN in .env.'
    );
    err.status = 503;
    throw err;
  }

  const oauth2Client = new google.auth.OAuth2(
    cfg.clientId,
    cfg.clientSecret,
    cfg.redirectUri
  );
  oauth2Client.setCredentials({ refresh_token: cfg.refreshToken });

  return google.drive({ version: 'v3', auth: oauth2Client });
}

/**
 * Upload a file buffer (from Multer memoryStorage) to the dedicated Google Drive folder.
 * Returns only Google Drive file metadata (never stores binary data in MongoDB).
 */
async function uploadFileToDrive({ buffer, originalName, mimeType }) {
  const drive = createDriveClient();
  const { folderId } = getDriveConfig();

  const requestBody = {
    name: originalName
  };
  if (folderId) {
    requestBody.parents = [folderId];
  }

  const response = await drive.files.create({
    requestBody,
    media: {
      mimeType,
      body: Readable.from(buffer)
    },
    fields: 'id, name, mimeType, size, webViewLink'
  });

  return {
    fileId: response.data.id,
    fileName: response.data.name,
    mimeType: response.data.mimeType || mimeType,
    size: Number(response.data.size) || buffer.length,
    webViewLink: response.data.webViewLink || ''
  };
}

/**
 * Get a readable stream for authenticated preview or download through Express.
 */
async function getDriveFileStream(fileId, rangeHeader = null) {
  const drive = createDriveClient();

  const metaRes = await drive.files.get({
    fileId,
    fields: 'id, name, mimeType, size'
  });

  const axiosOpts = { responseType: 'stream' };
  if (rangeHeader) {
    axiosOpts.headers = { Range: rangeHeader };
  }

  const fileRes = await drive.files.get(
    { fileId, alt: 'media' },
    axiosOpts
  );

  return {
    metadata: {
      id: metaRes.data.id,
      name: metaRes.data.name,
      mimeType: metaRes.data.mimeType || 'application/octet-stream',
      size: metaRes.data.size ? Number(metaRes.data.size) : null
    },
    stream: fileRes.data,
    headers: fileRes.headers || {},
    status: fileRes.status || 200
  };
}

/**
 * Delete a file from Google Drive when a mentor deletes a resource.
 */
async function deleteFileFromDrive(fileId) {
  if (!fileId || !isDriveConfigured()) return false;
  try {
    const drive = createDriveClient();
    await drive.files.delete({ fileId });
    return true;
  } catch (error) {
    console.warn('Warning: Failed to delete file from Google Drive:', error.message);
    return false;
  }
}

module.exports = {
  isDriveConfigured,
  uploadFileToDrive,
  getDriveFileStream,
  deleteFileFromDrive
};
