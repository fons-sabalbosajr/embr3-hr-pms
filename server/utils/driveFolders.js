/**
 * WHICH DRIVE FOLDER A FILE BELONGS IN
 * ====================================
 * Two containers, chosen by what the file IS:
 *
 *   image     avatars, employee photos, scanned images  -> GOOGLE_DRIVE_FOLDER_ID_IMAGE
 *   document  PDF / DOCX / XLSX forms and attachments   -> GOOGLE_DRIVE_FOLDER_ID_DOCS
 *
 * This exists because five call sites had each grown their own chain of
 * environment variables, and they did not agree. The leave, work-from-home and
 * dev-test paths all ended with `|| GOOGLE_DRIVE_FOLDER_ID_IMAGE`, so a PDF
 * whose own folder was unset was filed with the avatars; `driveUpload` went
 * further and tried the IMAGE folder FIRST for anything with no explicit
 * parent. Every chain also passed through a generic `GOOGLE_DRIVE_FOLDER_ID`
 * that pointed at a folder on a different Google account, which the authorised
 * account cannot write to at all.
 *
 * One resolver, so a new upload path cannot invent a sixth ordering.
 *
 * Kept separate from attachmentStorage.js so callers that only need to choose a
 * folder do not pull in the local-disk fallback and `fs` along with it.
 */

const IMAGE_MIME = /^image\//i;

/** Classify by MIME type when the caller has not said which kind it is. */
export const kindOfMime = (mimeType) =>
  IMAGE_MIME.test(String(mimeType || "")) ? "image" : "document";

/**
 * @param {"image"|"document"} kind
 * @param {string} [feature]  Optional per-feature override key, e.g. "leave"
 *                            reads GOOGLE_DRIVE_FOLDER_ID_LEAVE first. Lets one
 *                            office file leave forms separately without
 *                            reopening the routing for everyone else.
 * @returns {string|null} folder id, or null when Drive is not configured
 */
export function resolveDriveFolder(kind, feature) {
  const env = process.env;

  const featureVar = feature
    ? env[`GOOGLE_DRIVE_FOLDER_ID_${String(feature).toUpperCase()}`]
    : null;
  if (featureVar) return featureVar;

  if (kind === "image") {
    return env.GOOGLE_DRIVE_FOLDER_ID_IMAGE || env.GOOGLE_DRIVE_FOLDER_ID || null;
  }

  // Documents never fall through to the image folder. The legacy `_FILE` and
  // generic ids are still honoured for installations that have not migrated,
  // but they come after the container this app now uses.
  return (
    env.GOOGLE_DRIVE_FOLDER_ID_DOCS ||
    env.GOOGLE_DRIVE_FOLDER_ID_FILE ||
    env.GOOGLE_DRIVE_FOLDER_ID ||
    null
  );
}

export default { resolveDriveFolder, kindOfMime };
