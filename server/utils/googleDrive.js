import { Readable } from 'stream';
import { buildDriveClient } from './googleAuth.js';

// Initialize Google Drive client using env-based builder (supports BASE64/inline JSON or key file path)
export const getDriveClient = () => buildDriveClient(['https://www.googleapis.com/auth/drive']);

/**
 * A Drive failure that more configuration would fix, carrying a short message
 * and the remedy.
 *
 * Raw GaxiosError is deliberately not propagated: it stringifies to the entire
 * request and response — headers, both PassThrough streams, the retry config —
 * which buried the one line that mattered ("Service Accounts do not have storage
 * quota") in about a hundred lines of object dump.
 */
export class DriveConfigError extends Error {
  constructor(message, { reason, remedy, status, cause } = {}) {
    super(message);
    this.name = 'DriveConfigError';
    this.driveReason = reason || 'unknown';
    this.remedy = remedy || null;
    this.status = status || null;
    if (cause) this.cause = cause;
  }
}

/** Pull the real Google message out of a GaxiosError, wherever it ended up. */
function googleMessage(err) {
  return (
    err?.cause?.message ||
    err?.response?.data?.error?.message ||
    err?.errors?.[0]?.message ||
    err?.message ||
    'Unknown Drive error'
  );
}

/**
 * Translate a Drive failure into something actionable. Anything not recognised
 * is re-thrown untouched, so a genuine bug is not disguised as a config problem.
 */
function classifyDriveError(err) {
  const status = err?.status || err?.code || err?.response?.status || null;
  const msg = googleMessage(err);
  const lower = String(msg).toLowerCase();

  if (lower.includes('storage quota')) {
    return new DriveConfigError(
      'The Google service account cannot own files, so it has nowhere to put this upload.',
      {
        reason: 'service_account_no_quota',
        status,
        cause: err,
        remedy:
          'Fix ONE of these: (a) move the target folder onto a Shared Drive and share it with the service account as Content manager — files there are owned by the drive, not the uploader; or (b) set GOOGLE_IMPERSONATE_EMAIL to a real Workspace user and grant the service account domain-wide delegation.',
      }
    );
  }
  if (status === 404 || lower.includes('file not found')) {
    return new DriveConfigError(
      'The target Google Drive folder was not found.',
      {
        reason: 'folder_not_found',
        status,
        cause: err,
        remedy:
          'Check the folder ID in the GOOGLE_DRIVE_FOLDER_ID* variable and confirm the folder is shared with the service account.',
      }
    );
  }
  if (status === 403 && (lower.includes('permission') || lower.includes('insufficient'))) {
    return new DriveConfigError(
      'The service account is not allowed to write to the target Drive folder.',
      {
        reason: 'no_permission',
        status,
        cause: err,
        remedy:
          'Share the folder with the service account address as Content manager (Shared Drive) or Editor.',
      }
    );
  }
  if (status === 401 || lower.includes('invalid_grant') || lower.includes('unauthorized')) {
    return new DriveConfigError('Google rejected the service account credentials.', {
      reason: 'bad_credentials',
      status,
      cause: err,
      remedy:
        'Check GOOGLE_SERVICE_ACCOUNT_JSON / _BASE64 / _KEY. If GOOGLE_IMPERSONATE_EMAIL is set, domain-wide delegation must be granted for the Drive scope.',
    });
  }
  return err;
}

export const uploadToDrive = async ({ buffer, mimeType, filename, folderId }) => {
  const drive = getDriveClient();
  // Create file metadata
  const fileMetadata = {
    name: filename,
    parents: folderId ? [folderId] : undefined,
  };
  const media = {
    mimeType: mimeType || 'application/octet-stream',
    body: Buffer.isBuffer(buffer) ? BufferToStream(buffer) : buffer,
  };
  const supportsAllDrives = true;

  let data;
  try {
    ({ data } = await drive.files.create({
      requestBody: fileMetadata,
      media,
      fields: 'id, name, mimeType, webViewLink, webContentLink',
      supportsAllDrives,
    }));
  } catch (err) {
    throw classifyDriveError(err);
  }

  // Make the file viewable by anyone with the link
  try {
    await drive.permissions.create({
      fileId: data.id,
      requestBody: { role: 'reader', type: 'anyone' },
      supportsAllDrives,
    });
  } catch (_) {
    // ignore permission errors if not allowed; link may still work if folder is shared appropriately
  }

  // Fetch webViewLink after setting permissions
  try {
    const { data: meta } = await drive.files.get({
      fileId: data.id,
      fields: 'id, webViewLink, webContentLink',
      supportsAllDrives,
    });
    return { id: meta.id, webViewLink: meta.webViewLink, webContentLink: meta.webContentLink };
  } catch (_) {
    // The file exists; only the link re-read failed. Returning what the create
    // call already gave us beats failing an upload that actually succeeded.
    return {
      id: data.id,
      webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
      webContentLink: data.webContentLink,
    };
  }
};

function BufferToStream(buffer) {
  const stream = new Readable();
  stream.push(buffer);
  stream.push(null);
  return stream;
}
