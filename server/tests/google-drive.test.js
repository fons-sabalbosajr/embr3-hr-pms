/**
 * GOOGLE DRIVE UPLOAD — error classification.
 *
 * The failure this pins is the one seen in production:
 *
 *   403 "Service Accounts do not have storage quota. Leverage shared drives, or
 *        use OAuth delegation instead."
 *
 * A service account owns no storage, so it can never be the OWNER of a created
 * file — write access to a My Drive folder does not help. The fix is
 * configuration (Shared Drive, or GOOGLE_IMPERSONATE_EMAIL + domain-wide
 * delegation), so the job of the code is to say WHICH configuration is wrong, in
 * one readable line rather than a hundred-line GaxiosError dump.
 */
import { jest } from "@jest/globals";

const driveApi = {
  files: { create: jest.fn(), get: jest.fn() },
  permissions: { create: jest.fn() },
};

jest.unstable_mockModule("../utils/googleAuth.js", () => ({
  buildDriveClient: () => driveApi,
  buildGoogleAuth: jest.fn(),
  default: {},
}));

const { uploadToDrive } = await import("../utils/googleDrive.js");

beforeEach(() => {
  driveApi.files.create.mockReset();
  driveApi.files.get.mockReset();
  driveApi.permissions.create.mockReset();
  driveApi.permissions.create.mockResolvedValue({});
  driveApi.files.get.mockResolvedValue({
    data: { id: "id-1", webViewLink: "https://drive.google.com/file/d/id-1/view" },
  });
});

describe("a successful upload", () => {
  it("returns the id and view link", async () => {
    driveApi.files.create.mockResolvedValue({ data: { id: "id-1" } });

    const res = await uploadToDrive({
      buffer: Buffer.from("hello"),
      mimeType: "application/pdf",
      filename: "form.pdf",
      folderId: "folder-1",
    });

    expect(res).toEqual({
      id: "id-1",
      webViewLink: "https://drive.google.com/file/d/id-1/view",
      webContentLink: undefined,
    });
    // Shared Drive support must be requested on every call, or a Shared Drive
    // folder id is rejected as not found.
    expect(driveApi.files.create).toHaveBeenCalledWith(
      expect.objectContaining({ supportsAllDrives: true })
    );
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// The real GaxiosError shape, taken from the production log
// ───────────────────────────────────────────────────────────────────────────────
describe("classifying the actual Drive failure", () => {
  // Reproduces how googleapis surfaces the 403: the useful message is on
  // `cause`, NOT on `err.message`, which is why a naive
  // `err.message.includes("storage quota")` check would have missed it.
  const realQuotaError = () => {
    const err = new Error("Service Accounts do not have storage quota.");
    err.name = "GaxiosError";
    err.code = 403;
    err.status = 403;
    err.cause = {
      message:
        "Service Accounts do not have storage quota. Leverage shared drives (https://developers.google.com/workspace/drive/api/guides/about-shareddrives), or use OAuth delegation (http://support.google.com/a/answer/7281227) instead.",
      code: 403,
      status: "Forbidden",
      errors: [{}],
    };
    // The bulk that made the log unreadable.
    err.config = { retryConfig: {}, body: {}, errorRedactor: () => {} };
    err.response = { status: 403, data: { error: {} }, config: {} };
    return err;
  };

  it("recognises the service-account quota 403 and names the remedy", async () => {
    driveApi.files.create.mockRejectedValue(realQuotaError());

    await expect(
      uploadToDrive({
        buffer: Buffer.from("x"),
        mimeType: "application/pdf",
        filename: "f.pdf",
        folderId: "folder-1",
      })
    ).rejects.toMatchObject({
      name: "DriveConfigError",
      driveReason: "service_account_no_quota",
      status: 403,
    });

    const err = await uploadToDrive({
      buffer: Buffer.from("x"),
      mimeType: "application/pdf",
      filename: "f.pdf",
      folderId: "folder-1",
    }).catch((e) => e);

    // A short message a person can act on, and the fix spelled out.
    expect(err.message).toMatch(/cannot own files/i);
    expect(err.message.length).toBeLessThan(200);
    expect(err.remedy).toMatch(/Shared Drive/);
    expect(err.remedy).toMatch(/GOOGLE_IMPERSONATE_EMAIL/);
    // The original is retained for anyone who needs it, but is not the message.
    expect(err.cause).toBeTruthy();
  });

  it("recognises a missing folder", async () => {
    const err404 = new Error("File not found: abc.");
    err404.status = 404;
    driveApi.files.create.mockRejectedValue(err404);

    await expect(
      uploadToDrive({ buffer: Buffer.from("x"), filename: "f.pdf", folderId: "abc" })
    ).rejects.toMatchObject({ driveReason: "folder_not_found" });
  });

  it("recognises a permission refusal", async () => {
    const err403 = new Error("The user does not have sufficient permissions for this file.");
    err403.status = 403;
    driveApi.files.create.mockRejectedValue(err403);

    await expect(
      uploadToDrive({ buffer: Buffer.from("x"), filename: "f.pdf", folderId: "abc" })
    ).rejects.toMatchObject({ driveReason: "no_permission" });
  });

  it("recognises bad credentials", async () => {
    const err401 = new Error("invalid_grant: Invalid JWT Signature.");
    err401.status = 401;
    driveApi.files.create.mockRejectedValue(err401);

    await expect(
      uploadToDrive({ buffer: Buffer.from("x"), filename: "f.pdf", folderId: "abc" })
    ).rejects.toMatchObject({ driveReason: "bad_credentials" });
  });

  it("leaves an unrecognised error alone rather than mislabelling it a config problem", async () => {
    driveApi.files.create.mockRejectedValue(new TypeError("boom"));

    const err = await uploadToDrive({
      buffer: Buffer.from("x"),
      filename: "f.pdf",
      folderId: "abc",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(TypeError);
    expect(err.driveReason).toBeUndefined();
  });

  it("still returns the file when only the link re-read fails", async () => {
    // The upload succeeded; failing the whole call at that point would discard a
    // file that is already in Drive.
    driveApi.files.create.mockResolvedValue({
      data: { id: "id-9", webViewLink: "https://drive.google.com/file/d/id-9/view" },
    });
    driveApi.files.get.mockRejectedValue(new Error("transient"));

    const res = await uploadToDrive({
      buffer: Buffer.from("x"),
      filename: "f.pdf",
      folderId: "abc",
    });
    expect(res.id).toBe("id-9");
    expect(res.webViewLink).toContain("id-9");
  });
});
