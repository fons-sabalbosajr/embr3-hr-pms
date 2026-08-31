import fs from "fs";
import path from "path";
import crypto from "crypto";
import { uploadToDrive, DriveConfigError } from "./googleDrive.js";
import { resolveDriveFolder, kindOfMime } from "./driveFolders.js";

/**
 * ATTACHMENT STORAGE
 * ==================
 * One place for "save this uploaded file and give me a URL", used by the leave /
 * offset and work-from-home form uploads.
 *
 * WHY THIS EXISTS
 * ---------------
 * Uploads went straight to Google Drive with a service-account credential, and
 * Drive answers that with a hard 403:
 *
 *   "Service Accounts do not have storage quota. Leverage shared drives, or use
 *    OAuth delegation instead."
 *
 * A service account owns no storage, so it cannot be the OWNER of a new file.
 * Being granted write access to somebody's My Drive folder does not help — the
 * created file still needs an owner with quota. There are exactly three working
 * arrangements:
 *
 *   1. Put the folder on a SHARED DRIVE. Files there are owned by the drive, not
 *      by the uploader, so no personal quota is consumed. (`supportsAllDrives`
 *      is already set on every call.)
 *   2. Use OAUTH DELEGATION — set `GOOGLE_IMPERSONATE_EMAIL` to a real Workspace
 *      user and grant the service account domain-wide delegation. The file is
 *      then owned by that user and charged to their quota.
 *   3. Don't use Drive. Store the file on the server, served from `/uploads`.
 *
 * The first two are configuration and cannot be fixed in code. What code CAN do
 * is stop the third case from being an outage: when Drive is unconfigured or
 * refuses for a reason more configuration would fix, the file is saved locally
 * instead, so an HR user filing a leave with a scanned form is never blocked by
 * a Drive setting. `GOOGLE_DRIVE_REQUIRED=true` turns the fallback off for
 * deployments that must keep every document in Drive.
 */

/** Where local attachments live. Mirrors app.js, which serves this at /uploads. */
function uploadsRoot() {
  const configured = process.env.ATTACHMENT_UPLOAD_DIR || process.env.AVATAR_UPLOAD_DIR;
  if (configured) {
    return path.isAbsolute(configured)
      ? configured.replace(/[/\\]+$/, "")
      : path.resolve(process.cwd(), configured).replace(/[/\\]+$/, "");
  }
  return path.resolve(process.cwd(), "server", "uploads");
}

/** True when local fallback is forbidden by configuration. */
const driveRequired = () =>
  String(process.env.GOOGLE_DRIVE_REQUIRED || "").toLowerCase() === "true";

// Folder routing lives in driveFolders.js; re-exported here so existing
// importers of attachmentStorage keep working.
export { resolveDriveFolder, kindOfMime };

/**
 * A filesystem-safe name that keeps the original readable but cannot escape the
 * target directory or collide with another upload.
 */
function safeFilename(original) {
  const ext = path.extname(String(original || "")).slice(0, 12);
  const stem = path
    .basename(String(original || "file"), ext)
    .replace(/[^\w.\- ]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "file";
  const unique = crypto.randomBytes(6).toString("hex");
  return `${stem}-${Date.now()}-${unique}${ext}`;
}

/**
 * Absolute URL for a locally stored file, so the link works from the SPA.
 * Uses SERVER_PUBLIC_URL, the variable the avatar and backup URLs already use,
 * rather than introducing a second one that could disagree with it.
 */
function publicUrl(req, relative) {
  const base = String(process.env.SERVER_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (base) return `${base}${relative}`;
  const proto = req?.headers?.["x-forwarded-proto"] || req?.protocol || "http";
  const host = req?.headers?.["x-forwarded-host"] || req?.get?.("host");
  return host ? `${proto}://${host}${relative}` : relative;
}

/**
 * Save one uploaded file.
 *
 * @param {object}  args
 * @param {Buffer}  args.buffer
 * @param {string}  args.mimeType
 * @param {string}  args.filename   The name the user's file had.
 * @param {string} [args.folderId]  Explicit Drive folder. Omit and pass `kind`
 *                                  instead to let the image/document routing
 *                                  choose; pass `null` to skip Drive entirely.
 * @param {"image"|"document"} [args.kind]    What is being stored.
 * @param {string} [args.feature]   Optional per-feature override key, e.g.
 *                                  "leave" -> GOOGLE_DRIVE_FOLDER_ID_LEAVE.
 * @param {string}  args.subdir     Local subdirectory, e.g. "leave-forms".
 * @param {object} [args.req]       Used only to build an absolute URL.
 * @returns {Promise<{url, name, driveId, provider, notice?}>}
 */
export async function saveAttachment({
  buffer,
  mimeType,
  filename,
  folderId,
  kind,
  feature,
  subdir,
  req,
}) {
  let driveNotice = null;

  // Routing is OPT-IN, chosen by passing `kind`.
  //
  // Resolving a folder whenever `folderId` was merely absent looked tidier, but
  // it silently changed what an omitted folderId means: callers that left it out
  // to say "do not use Drive at all" would suddenly start uploading. Omitting
  // both still means no Drive, exactly as before.
  if (folderId === undefined) {
    folderId = kind ? resolveDriveFolder(kind, feature) : null;
  }

  if (folderId) {
    try {
      const result = await uploadToDrive({ buffer, mimeType, filename, folderId });
      return {
        url: result.webViewLink,
        name: filename,
        driveId: result.id,
        provider: "drive",
      };
    } catch (err) {
      // A configuration problem is worth one readable line, not the whole
      // GaxiosError object — that dumped the request, the response, both
      // PassThrough streams and the retry config into the log, which is how the
      // actual message ended up buried.
      const isConfig = err instanceof DriveConfigError;
      console.error(
        `[Attachment] Drive upload failed (${err.driveReason || "unknown"}): ${err.message}`
      );
      if (isConfig && err.remedy) console.error(`[Attachment] ${err.remedy}`);

      if (driveRequired()) throw err;
      driveNotice = isConfig
        ? `Saved to this server instead of Google Drive: ${err.message}`
        : "Saved to this server instead of Google Drive because Drive could not be reached.";
    }
  } else if (driveRequired()) {
    throw new DriveConfigError(
      "Google Drive is required but no target folder is configured.",
      {
        reason: "no_folder",
        remedy:
          "Set GOOGLE_DRIVE_FOLDER_ID (or the per-feature variable) to a Shared Drive folder ID.",
      }
    );
  } else {
    driveNotice =
      "Saved to this server. Configure a Google Drive Shared Drive folder to store documents in Drive instead.";
  }

  // ── Local fallback ────────────────────────────────────────────────────────
  const cleanSub = String(subdir || "attachments").replace(/[^\w-]+/g, "");
  const dir = path.resolve(uploadsRoot(), cleanSub);
  await fs.promises.mkdir(dir, { recursive: true });

  const name = safeFilename(filename);
  const target = path.resolve(dir, name);
  // Belt and braces: a name that resolved outside its directory would be a
  // path-traversal write. safeFilename already strips separators.
  if (!target.startsWith(path.resolve(dir) + path.sep)) {
    throw new Error("Rejected attachment filename");
  }
  await fs.promises.writeFile(target, buffer);

  return {
    url: publicUrl(req, `/uploads/${cleanSub}/${encodeURIComponent(name)}`),
    name: filename,
    driveId: null,
    provider: "local",
    notice: driveNotice,
  };
}

export default { saveAttachment, resolveDriveFolder, kindOfMime };
