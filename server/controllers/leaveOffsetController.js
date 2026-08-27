import LeaveOffset, { LEAVE_TYPES, OFFSET_TYPES } from "../models/LeaveOffset.js";
import Employee from "../models/Employee.js";
import { saveAttachment } from "../utils/attachmentStorage.js";
import { recordAudit } from "../utils/auditHelper.js";

/**
 * Google Drive folder for leave / offset forms. Must be a folder inside a Shared
 * Drive (service accounts have no personal storage quota). Falls back to the
 * general file folder, matching how WFH attachments resolve theirs.
 */
const LEAVE_DRIVE_FOLDER =
  process.env.GOOGLE_DRIVE_FOLDER_ID_LEAVE ||
  process.env.GOOGLE_DRIVE_FOLDER_ID_FILE ||
  process.env.GOOGLE_DRIVE_FOLDER_ID ||
  process.env.GOOGLE_DRIVE_FOLDER_ID_IMAGE;

const STATUSES = ["Pending", "Approved", "Rejected", "Cancelled"];

/** Validate a payload. Returns an error string, or null. */
const validate = (b = {}, { partial = false } = {}) => {
  if (!partial) {
    if (!b.empId && !b.employeeId) return "Employee is required.";
    if (!b.kind) return "Choose whether this is a leave or an offset.";
    if (!b.date) return "Start date is required.";
  }
  if (b.kind !== undefined && !["leave", "offset"].includes(b.kind)) {
    return "Type must be leave or offset.";
  }
  if (b.leaveType !== undefined && b.leaveType !== null && b.leaveType !== "") {
    const allowed = b.kind === "offset" ? OFFSET_TYPES : LEAVE_TYPES;
    // Only enforce the catalogue when the kind is known, so a partial update
    // that changes only the dates is not rejected for a category it never sent.
    if (b.kind && !allowed.includes(b.leaveType)) {
      return `"${b.leaveType}" is not a valid ${b.kind === "offset" ? "offset" : "leave"} type.`;
    }
  }
  if (b.status !== undefined && b.status !== null && b.status !== "") {
    if (!STATUSES.includes(b.status)) return "Invalid status.";
  }
  if (b.date && b.endDate) {
    if (new Date(b.endDate) < new Date(b.date)) {
      return "The end date cannot be earlier than the start date.";
    }
  }
  return null;
};

/** Normalise the day boundaries so a range query cannot miss an edge day. */
const dayStart = (v) => {
  const d = new Date(v);
  d.setHours(0, 0, 0, 0);
  return d;
};
const dayEnd = (v) => {
  const d = new Date(v);
  d.setHours(23, 59, 59, 999);
  return d;
};

// ── GET /api/leave-offsets ───────────────────────────────────────────────────
// @query start, end, empId, kind, status, includeInactive
export const list = async (req, res) => {
  try {
    const { start, end, empId, kind, status, includeInactive } = req.query;
    const q = {};
    if (empId) q.empId = empId;
    if (kind) q.kind = kind;
    if (status) q.status = { $in: String(status).split(",").map((s) => s.trim()).filter(Boolean) };
    if (includeInactive !== "true") q.active = { $ne: false };

    // A record overlaps the window when it starts before the window ends AND
    // ends after the window starts. Records with no endDate are single-day.
    if (start || end) {
      const s = start ? dayStart(start) : null;
      const e = end ? dayEnd(end) : null;
      q.$and = [];
      if (e) q.$and.push({ date: { $lte: e } });
      if (s) {
        q.$and.push({
          $or: [{ endDate: { $gte: s } }, { endDate: null }, { endDate: { $exists: false } }],
        });
        // A single-day record has no endDate, so also allow date >= s.
        q.$and.push({ $or: [{ endDate: { $gte: s } }, { date: { $gte: s } }] });
      }
      if (!q.$and.length) delete q.$and;
    }

    const rows = await LeaveOffset.find(q).sort({ date: -1, createdAt: -1 }).lean({ virtuals: true });
    return res.json({ success: true, data: rows });
  } catch (e) {
    console.error("leaveOffset list error:", e);
    return res.status(500).json({ success: false, message: "Failed to load leaves / offsets" });
  }
};

// ── GET /api/leave-offsets/catalog ───────────────────────────────────────────
// The type catalogue, so the form never hard-codes a list the server rejects.
export const catalog = (_req, res) =>
  res.json({
    success: true,
    data: { leaveTypes: LEAVE_TYPES, offsetTypes: OFFSET_TYPES, statuses: STATUSES },
  });

// ── POST /api/leave-offsets ──────────────────────────────────────────────────
export const create = async (req, res) => {
  try {
    const err = validate(req.body);
    if (err) return res.status(400).json({ success: false, message: err });

    const b = req.body;
    // Resolve the employee so the denormalised name/type stay accurate, and so a
    // filing against a non-existent employee is rejected rather than orphaned.
    let emp = null;
    if (b.employeeId) emp = await Employee.findById(b.employeeId).lean();
    if (!emp && b.empId) emp = await Employee.findOne({ empId: String(b.empId) }).lean();
    if (!emp) {
      return res.status(400).json({ success: false, message: "Employee not found." });
    }

    const doc = await LeaveOffset.create({
      ...b,
      employeeId: emp._id,
      empId: emp.empId,
      employeeName: emp.name || b.employeeName || "",
      employeeType: emp.empType || b.employeeType || "",
      date: dayStart(b.date),
      endDate: b.endDate ? dayStart(b.endDate) : undefined,
      createdBy: req.user?.name || req.user?.username || "",
      ...(b.status === "Approved"
        ? { approvedBy: req.user?.name || req.user?.username || "", approvedAt: new Date() }
        : {}),
    });

    await recordAudit("leaveOffset:created", req, {
      id: String(doc._id),
      empId: doc.empId,
      kind: doc.kind,
      leaveType: doc.leaveType,
      date: doc.date,
      endDate: doc.endDate,
      status: doc.status,
    });

    return res.status(201).json({ success: true, data: doc.toJSON() });
  } catch (e) {
    console.error("leaveOffset create error:", e);
    return res.status(400).json({ success: false, message: e.message });
  }
};

// ── PUT /api/leave-offsets/:id ───────────────────────────────────────────────
export const update = async (req, res) => {
  try {
    const existing = await LeaveOffset.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: "Record not found" });

    // Validate against the MERGED record, so a partial update cannot produce an
    // invalid combination (e.g. switching kind without switching the category).
    const merged = { ...existing.toObject(), ...req.body };
    const err = validate(merged, { partial: true });
    if (err) return res.status(400).json({ success: false, message: err });

    const patch = { ...req.body };
    if (patch.date) patch.date = dayStart(patch.date);
    if (patch.endDate) patch.endDate = dayStart(patch.endDate);
    else if (patch.endDate === null || patch.endDate === "") patch.endDate = undefined;

    // Record who approved it, the moment it becomes approved.
    if (patch.status === "Approved" && existing.status !== "Approved") {
      patch.approvedBy = req.user?.name || req.user?.username || "";
      patch.approvedAt = new Date();
    }

    const doc = await LeaveOffset.findByIdAndUpdate(
      req.params.id,
      { $set: patch },
      { new: true, runValidators: true }
    );

    await recordAudit("leaveOffset:updated", req, {
      id: String(doc._id),
      empId: doc.empId,
      changed: Object.keys(req.body || {}),
      statusBefore: existing.status,
      statusAfter: doc.status,
    });

    return res.json({ success: true, data: doc.toJSON() });
  } catch (e) {
    console.error("leaveOffset update error:", e);
    return res.status(400).json({ success: false, message: e.message });
  }
};

// ── DELETE /api/leave-offsets/:id ────────────────────────────────────────────
export const remove = async (req, res) => {
  try {
    const doc = await LeaveOffset.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Record not found" });
    await recordAudit("leaveOffset:deleted", req, {
      id: String(req.params.id),
      empId: doc.empId,
      kind: doc.kind,
      date: doc.date,
    });
    return res.json({ success: true });
  } catch (e) {
    console.error("leaveOffset remove error:", e);
    return res.status(500).json({ success: false, message: "Failed to delete the record" });
  }
};

// ── POST /api/leave-offsets/upload ───────────────────────────────────────────
// Uploads the filled leave / CTO form to Drive and returns the attachment
// fields; the caller then saves them with the record.
export const uploadAttachment = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file uploaded" });
    }

    const { originalname, mimetype, buffer } = req.file;
    // A missing or misconfigured Drive folder no longer blocks the filing: the
    // form is stored on this server instead and the response says so. Filing a
    // leave is the operation that matters; where the scan lives is a
    // configuration detail that should not stop HR working.
    const saved = await saveAttachment({
      buffer,
      mimeType: mimetype,
      filename: originalname,
      folderId: LEAVE_DRIVE_FOLDER,
      subdir: "leave-forms",
      req,
    });

    return res.json({
      success: true,
      data: {
        attachmentUrl: saved.url,
        attachmentName: saved.name,
        attachmentDriveId: saved.driveId,
        storage: saved.provider,
      },
      notice: saved.notice || undefined,
    });
  } catch (e) {
    console.error(`[LeaveOffset] attachment upload failed: ${e.message}`);
    if (e.remedy) console.error(`[LeaveOffset] ${e.remedy}`);
    return res.status(e.driveReason ? 503 : 500).json({
      success: false,
      message: e.driveReason
        ? `Could not store the form. ${e.message}`
        : e.message || "Upload failed",
    });
  }
};
