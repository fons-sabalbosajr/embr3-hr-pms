/**
 * VERIFY DRIVE UPLOADS ACTUALLY WORK
 * ==================================
 *   node scripts/googleDriveCheck.js
 *
 * Reports which credential is in use, resolves every configured folder, and —
 * the only conclusive test — creates a small file in each and deletes it again.
 *
 * Metadata alone is misleading: a My Drive folder shared with a service account
 * reports `canAddChildren: true` and still refuses every upload, because the
 * permission and the storage quota are different things. Only a real write
 * settles it.
 */
import "dotenv/config";
import { Readable } from "stream";
import { buildDriveClient, driveAuthMode, hasOAuthUserCredentials } from "../utils/googleAuth.js";

const TARGETS = [
  ["images (avatars, photos)", "GOOGLE_DRIVE_FOLDER_ID_IMAGE"],
  ["documents (PDF, DOCX)", "GOOGLE_DRIVE_FOLDER_ID_DOCS"],
  ["leave / offset forms", "GOOGLE_DRIVE_FOLDER_ID_LEAVE"],
  ["work-from-home forms", "GOOGLE_DRIVE_FOLDER_ID_WFH"],
  ["generic fallback", "GOOGLE_DRIVE_FOLDER_ID"],
];

const run = async () => {
  console.log(`\nCredential in use : ${driveAuthMode()}`);
  const drive = buildDriveClient(["https://www.googleapis.com/auth/drive"]);

  try {
    const { data } = await drive.about.get({
      fields: "user(emailAddress,displayName),storageQuota(limit,usage)",
    });
    console.log(`Acting as         : ${data.user?.displayName || "?"} <${data.user?.emailAddress || "?"}>`);
    if (data.storageQuota?.limit) {
      const gb = (n) => (Number(n) / 1024 ** 3).toFixed(2);
      console.log(`Drive storage     : ${gb(data.storageQuota.usage)} GB of ${gb(data.storageQuota.limit)} GB used`);
    }
  } catch (e) {
    console.log(`Acting as         : (could not read) ${e?.errors?.[0]?.message || e.message}`);
  }

  if (!hasOAuthUserCredentials()) {
    console.log(
      "\nNOTE: running on a service account. That works only against a Shared Drive\n" +
        "      (Google Workspace) — it cannot own files in a personal My Drive folder.\n" +
        "      Run scripts/googleOauthSetup.js to authorise a real account instead."
    );
  }

  const seen = new Set();
  let anyConfigured = false;
  let allOk = true;

  for (const [label, envVar] of TARGETS) {
    const id = process.env[envVar];
    if (!id) {
      console.log(`\n${label}\n  ${envVar}: not set`);
      continue;
    }
    anyConfigured = true;
    console.log(`\n${label}\n  ${envVar} = ${id}`);
    if (seen.has(id)) {
      console.log("  (same folder as above — already tested)");
      continue;
    }
    seen.add(id);

    let meta;
    try {
      const { data } = await drive.files.get({
        fileId: id,
        fields: "id,name,driveId,owners(emailAddress)",
        supportsAllDrives: true,
      });
      meta = data;
      console.log(`  folder    : "${data.name}"`);
      console.log(`  location  : ${data.driveId ? `Shared Drive ${data.driveId}` : "My Drive"}`);
      console.log(`  owner     : ${data.owners?.[0]?.emailAddress || "(shared drive)"}`);
    } catch (e) {
      console.log(`  RESOLVE   : FAILED — ${e?.errors?.[0]?.message || e.message}`);
      allOk = false;
      continue;
    }

    try {
      const { data: created } = await drive.files.create({
        requestBody: { name: `__dtrms_write_test_${Date.now()}.txt`, parents: [meta.id] },
        media: { mimeType: "text/plain", body: Readable.from(Buffer.from("dtrms write test")) },
        fields: "id",
        supportsAllDrives: true,
      });
      await drive.files.delete({ fileId: created.id, supportsAllDrives: true });
      console.log("  WRITE TEST: OK");
    } catch (e) {
      console.log(`  WRITE TEST: FAILED — ${e?.errors?.[0]?.message || e.message}`);
      allOk = false;
    }
  }

  if (!anyConfigured) {
    console.log("\nNo Drive folders configured — every upload will be stored on this server.");
  } else {
    console.log(
      allOk
        ? "\nAll configured folders are writable. Uploads will go to Drive.\n"
        : "\nAt least one folder is not writable. Those uploads fall back to local storage\n" +
            "(unless GOOGLE_DRIVE_REQUIRED=true, which turns the fallback into an error).\n"
    );
  }
};

run().catch((e) => {
  console.error("\nCheck failed:", e?.response?.data || e.message);
  process.exit(1);
});
