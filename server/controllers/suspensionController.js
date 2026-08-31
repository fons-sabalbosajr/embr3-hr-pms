import Suspension from "../models/Suspension.js";
import { recordAudit } from '../utils/auditHelper.js';
import { normalizeSuspensionStartTime } from "../utils/suspensionTime.js";

/**
 * Coerce an incoming `startTime` to the stored "HH:mm" form.
 *
 * The picker sends "HH:mm" already, but the field is also set from CSV import
 * and from hand-built API calls, where "3:00 PM" is the natural thing to type.
 * A value that cannot be read at all is rejected rather than silently dropped —
 * quietly storing "" would turn a half-day suspension into a whole-day one.
 */
const readStartTime = (value) => {
  if (value === undefined) return undefined; // not part of this request
  if (value === null || String(value).trim() === "") return "";
  const normalized = normalizeSuspensionStartTime(value);
  if (!normalized) {
    const err = new Error(
      `"${value}" is not a valid suspension start time. Use a 24-hour time such as 12:00 or 15:00.`
    );
    err.statusCode = 400;
    throw err;
  }
  return normalized;
};

export const list = async (req, res) => {
  try {
    const { start, end, includeInactive } = req.query;
    const query = {};
    if (start && end) {
      query.$or = [
        { date: { $gte: new Date(start), $lte: new Date(end) } },
        { endDate: { $exists: true, $ne: null, $gte: new Date(start) } },
      ];
    }
    // By default exclude inactive unless explicitly requested
    if (!includeInactive || includeInactive === "false") {
      query.active = { $ne: false };
    }
    // Most-recently-encoded first (not effective date) — see task requirement.
    const docs = await Suspension.find(query).sort({ createdAt: -1 });
    res.json({ success: true, data: docs });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

export const create = async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    const startTime = readStartTime(body.startTime);
    if (startTime !== undefined) body.startTime = startTime;
    const doc = await Suspension.create(body);
    recordAudit('suspension:created', req, {
      id: String(doc._id),
      title: doc.title,
      date: doc.date,
      startTime: doc.startTime || "(whole day)",
    });
    res.json({ success: true, data: doc });
  } catch (e) {
    res.status(e.statusCode || 400).json({ success: false, message: e.message });
  }
};

export const update = async (req, res) => {
  try {
    const { id } = req.params;
    const allowed = [
      "title",
      "date",
      "endDate",
      "startTime",
      "scope",
      "location",
      "referenceType",
      "referenceNo",
      "attachmentUrl",
      "notes",
      "active",
    ];
    const payload = {};
    Object.entries(req.body || {}).forEach(([k, v]) => {
      if (allowed.includes(k)) payload[k] = v;
    });
    if ("startTime" in payload) payload.startTime = readStartTime(payload.startTime);
    // `runValidators` so an update is held to the same startTime rule as a
    // create — without it findByIdAndUpdate skips the schema validator.
    const doc = await Suspension.findByIdAndUpdate(id, payload, {
      new: true,
      runValidators: true,
    });
    recordAudit('suspension:updated', req, { id, changes: payload });
    res.json({ success: true, data: doc });
  } catch (e) {
    res.status(e.statusCode || 400).json({ success: false, message: e.message });
  }
};

export const remove = async (req, res) => {
  try {
    const { id } = req.params;
    await Suspension.findByIdAndDelete(id);
    recordAudit('suspension:deleted', req, { id });
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ success: false, message: e.message });
  }
};
