/**
 * ATTACHMENT STORAGE — the Drive-quota failure and the local fallback.
 *
 * The bug being pinned: uploads went to Google Drive with a service-account
 * credential, and Drive returns a hard 403 "Service Accounts do not have storage
 * quota" because a service account cannot OWN a file. That is a configuration
 * problem (Shared Drive, or OAuth delegation), but it must not be an outage for
 * an HR user filing a leave — and the raw GaxiosError must not be logged in full.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { jest } from "@jest/globals";

const DRIVE_MOCK = { uploadToDrive: jest.fn() };

jest.unstable_mockModule("../utils/googleDrive.js", () => ({
  ...DRIVE_MOCK,
  getDriveClient: jest.fn(),
  DriveConfigError: class DriveConfigError extends Error {
    constructor(message, { reason, remedy, status, cause } = {}) {
      super(message);
      this.name = "DriveConfigError";
      this.driveReason = reason || "unknown";
      this.remedy = remedy || null;
      this.status = status || null;
      if (cause) this.cause = cause;
    }
  },
}));

const { saveAttachment, resolveDriveFolder } = await import("../utils/attachmentStorage.js");
const { DriveConfigError } = await import("../utils/googleDrive.js");

let tmpDir;
let errorSpy;
const ORIGINAL_ENV = { ...process.env };

beforeEach(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dtrms-att-"));
  process.env.ATTACHMENT_UPLOAD_DIR = tmpDir;
  delete process.env.GOOGLE_DRIVE_REQUIRED;
  delete process.env.SERVER_PUBLIC_URL;
  DRIVE_MOCK.uploadToDrive.mockReset();
  // These tests deliberately provoke Drive failures, which the module logs.
  // Captured rather than printed, so real problems are not lost in expected
  // noise — one test asserts on what was captured.
  errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  errorSpy.mockRestore();
  process.env = { ...ORIGINAL_ENV };
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
});

const req = { protocol: "https", headers: {}, get: () => "dtrms.example.gov.ph" };

const file = (over = {}) => ({
  buffer: Buffer.from("scanned leave form"),
  mimeType: "application/pdf",
  filename: "Leave Form.pdf",
  subdir: "leave-forms",
  req,
  ...over,
});

const quotaError = () =>
  new DriveConfigError(
    "The Google service account cannot own files, so it has nowhere to put this upload.",
    { reason: "service_account_no_quota", status: 403, remedy: "Use a Shared Drive." }
  );

describe("Drive succeeds", () => {
  it("returns the Drive link and does not touch the disk", async () => {
    DRIVE_MOCK.uploadToDrive.mockResolvedValue({
      id: "drive-123",
      webViewLink: "https://drive.google.com/file/d/drive-123/view",
    });

    const res = await saveAttachment(file({ folderId: "folder-1" }));

    expect(res.provider).toBe("drive");
    expect(res.driveId).toBe("drive-123");
    expect(res.url).toContain("drive.google.com");
    expect(res.notice).toBeUndefined();
    // Nothing was written locally.
    expect(fs.existsSync(path.join(tmpDir, "leave-forms"))).toBe(false);
  });
});

describe("Drive refuses because a service account has no quota", () => {
  it("falls back to local storage instead of failing the upload", async () => {
    DRIVE_MOCK.uploadToDrive.mockRejectedValue(quotaError());

    const res = await saveAttachment(file({ folderId: "folder-1" }));

    expect(res.provider).toBe("local");
    expect(res.driveId).toBeNull();
    // The original name is what HR sees; the stored name is uniquified.
    expect(res.name).toBe("Leave Form.pdf");
    expect(res.url).toMatch(/^https:\/\/dtrms\.example\.gov\.ph\/uploads\/leave-forms\//);
    // And the caller is TOLD, rather than silently believing it reached Drive.
    expect(res.notice).toMatch(/instead of Google Drive/i);

    const written = await fs.promises.readdir(path.join(tmpDir, "leave-forms"));
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^Leave Form-\d+-[0-9a-f]{12}\.pdf$/);
    expect(
      await fs.promises.readFile(path.join(tmpDir, "leave-forms", written[0]), "utf8")
    ).toBe("scanned leave form");
  });

  it("logs one readable line, not the whole Gaxios object", async () => {
    DRIVE_MOCK.uploadToDrive.mockRejectedValue(quotaError());

    await saveAttachment(file({ folderId: "folder-1" }));

    const logged = errorSpy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("service_account_no_quota");
    expect(logged).toContain("Shared Drive");
    // The markers of the old dump.
    expect(logged).not.toContain("PassThrough");
    expect(logged).not.toContain("retryConfig");
    expect(logged).not.toContain("errorRedactor");
    // Every call is a string, never an object that would stringify to a dump.
    for (const call of errorSpy.mock.calls) {
      for (const arg of call) expect(typeof arg).toBe("string");
    }
  });

  it("rethrows instead of falling back when Drive is mandatory", async () => {
    process.env.GOOGLE_DRIVE_REQUIRED = "true";
    DRIVE_MOCK.uploadToDrive.mockRejectedValue(quotaError());

    await expect(saveAttachment(file({ folderId: "folder-1" }))).rejects.toThrow(
      /cannot own files/
    );
    expect(fs.existsSync(path.join(tmpDir, "leave-forms"))).toBe(false);
  });
});

describe("no Drive folder configured", () => {
  it("stores locally and never calls Drive", async () => {
    const res = await saveAttachment(file());
    expect(DRIVE_MOCK.uploadToDrive).not.toHaveBeenCalled();
    expect(res.provider).toBe("local");
    expect(res.notice).toMatch(/Configure a Google Drive/i);
  });

  it("refuses when Drive is mandatory but unconfigured", async () => {
    process.env.GOOGLE_DRIVE_REQUIRED = "true";
    await expect(saveAttachment(file())).rejects.toMatchObject({
      driveReason: "no_folder",
    });
  });
});

describe("local filenames", () => {
  it("cannot be used to write outside the target directory", async () => {
    const res = await saveAttachment(
      file({ filename: "../../../../etc/passwd" })
    );
    const dir = path.join(tmpDir, "leave-forms");
    const written = await fs.promises.readdir(dir);
    expect(written).toHaveLength(1);
    expect(written[0]).not.toContain("..");
    expect(written[0]).not.toContain("/");
    expect(written[0]).not.toContain("\\");
    expect(path.resolve(dir, written[0]).startsWith(path.resolve(dir))).toBe(true);
    expect(res.provider).toBe("local");
  });

  it("keeps two uploads of the same name apart", async () => {
    await saveAttachment(file());
    await saveAttachment(file());
    const written = await fs.promises.readdir(path.join(tmpDir, "leave-forms"));
    expect(written).toHaveLength(2);
    expect(written[0]).not.toBe(written[1]);
  });

  it("strips a subdirectory that is not a plain name", async () => {
    await saveAttachment(file({ subdir: "../escape" }));
    // The separators are removed rather than honoured.
    expect(fs.existsSync(path.join(tmpDir, "escape"))).toBe(true);
    expect(fs.existsSync(path.resolve(tmpDir, "..", "escape"))).toBe(false);
  });

  it("prefers SERVER_PUBLIC_URL over the request host when set", async () => {
    process.env.SERVER_PUBLIC_URL = "https://dtr.emb3.gov.ph/";
    const res = await saveAttachment(file());
    expect(res.url).toMatch(/^https:\/\/dtr\.emb3\.gov\.ph\/uploads\//);
  });
});

/**
 * Pictures and paperwork go to two different Drive folders, chosen by what the
 * file IS rather than by each controller assembling its own chain of env vars.
 */
describe("image / document folder routing", () => {
  const FOLDERS = {
    GOOGLE_DRIVE_FOLDER_ID_IMAGE: "img-folder",
    GOOGLE_DRIVE_FOLDER_ID_DOCS: "doc-folder",
    GOOGLE_DRIVE_FOLDER_ID_FILE: "legacy-file-folder",
    GOOGLE_DRIVE_FOLDER_ID: "generic-folder",
    GOOGLE_DRIVE_FOLDER_ID_LEAVE: "leave-folder",
  };

  beforeEach(() => {
    Object.entries(FOLDERS).forEach(([k, v]) => {
      process.env[k] = v;
    });
  });

  afterEach(() => {
    Object.keys(FOLDERS).forEach((k) => delete process.env[k]);
  });

  it("sends images to the image folder", () => {
    expect(resolveDriveFolder("image")).toBe("img-folder");
  });

  it("sends documents to the docs folder", () => {
    expect(resolveDriveFolder("document")).toBe("doc-folder");
  });

  it("lets a per-feature folder override the routing", () => {
    expect(resolveDriveFolder("document", "leave")).toBe("leave-folder");
  });

  it("falls back through the legacy variables when the docs folder is unset", () => {
    delete process.env.GOOGLE_DRIVE_FOLDER_ID_DOCS;
    expect(resolveDriveFolder("document")).toBe("legacy-file-folder");
    delete process.env.GOOGLE_DRIVE_FOLDER_ID_FILE;
    expect(resolveDriveFolder("document")).toBe("generic-folder");
  });

  it("uploads to the routed folder when a kind is given", async () => {
    DRIVE_MOCK.uploadToDrive.mockResolvedValue({ id: "d1", webViewLink: "https://drive/d1" });
    await saveAttachment({ ...file(), kind: "image" });
    expect(DRIVE_MOCK.uploadToDrive).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "img-folder" })
    );
  });

  it("still skips Drive entirely when neither a folder nor a kind is given", async () => {
    // Routing is opt-in: an omitted folderId used to mean "do not use Drive",
    // and resolving one automatically would have silently started uploading
    // files that callers deliberately kept local.
    const res = await saveAttachment(file());
    expect(DRIVE_MOCK.uploadToDrive).not.toHaveBeenCalled();
    expect(res.provider).toBe("local");
  });

  it("honours an explicit folderId over the routing", async () => {
    DRIVE_MOCK.uploadToDrive.mockResolvedValue({ id: "d2", webViewLink: "https://drive/d2" });
    await saveAttachment({ ...file(), kind: "image", folderId: "explicit-folder" });
    expect(DRIVE_MOCK.uploadToDrive).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "explicit-folder" })
    );
  });
});
