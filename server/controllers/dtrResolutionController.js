import DTRLog from "../models/DTRLog.js";
import DTRResolution from "../models/DTRResolution.js";
import Employee from "../models/Employee.js";
// The dashboard heatmap applies saved fills, so a fill that is not reflected
// until the read cache expires makes HR fix a day and watch it stay flagged.
import { invalidateAttendanceSummary } from "./attendanceSummaryController.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

const parseInLocalTz = (value) => {
  if (!value) return dayjs(NaN); // invalid dayjs instance (dayjs.invalid() is not a valid API)
  if (value instanceof Date || typeof value === "number") return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
};

const normalizeDigits = (v) => (v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "");

const PUNCH_FIELDS = [
  ["timeIn", "Time In"],
  ["breakOut", "Break Out"],
  ["breakIn", "Break In"],
  ["timeOut", "Time Out"],
];
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
// "h:mm A" — the format the View DTR modal writes and payroll reads back
// (payrollController.parseResolutionTime). Anything else silently became a
// missing punch there, and the day was deducted as incomplete.
const TIME_RE = /^(1[0-2]|0?[1-9]):([0-5]\d)\s*([AaPp][Mm])$/;

/**
 * Validate one day's entry and normalise its times to "h:mm A".
 * @returns {{error: string} | {value: {timeIn, breakOut, breakIn, timeOut}}}
 */
export function validateDayEntry(dateKey, e) {
  if (!DATE_KEY_RE.test(String(dateKey || "")) || !dayjs(dateKey, "YYYY-MM-DD").isValid()) {
    return { error: `Invalid date "${dateKey}". Expected YYYY-MM-DD.` };
  }
  const value = {};
  const present = [];
  for (const [key, label] of PUNCH_FIELDS) {
    const raw = e?.[key] == null ? "" : String(e[key]).trim();
    if (!raw) {
      value[key] = "";
      continue;
    }
    const m = TIME_RE.exec(raw);
    if (!m) return { error: `${label} "${raw}" is not a valid time. Use the form 8:05 AM.` };
    let h = Number(m[1]) % 12;
    if (m[3].toUpperCase() === "PM") h += 12;
    const minutes = h * 60 + Number(m[2]);
    value[key] = `${Number(m[1])}:${m[2]} ${m[3].toUpperCase()}`;
    present.push({ label, minutes, text: value[key] });
  }
  // The punches must run forward through the day (Time In → Break Out →
  // Break In → Time Out); a wrong AM/PM otherwise passes as a valid time.
  for (let i = 1; i < present.length; i++) {
    if (present[i].minutes <= present[i - 1].minutes) {
      return {
        error: `${present[i].label} (${present[i].text}) must be later than ${present[i - 1].label} (${present[i - 1].text}) on ${dateKey}.`,
      };
    }
  }
  return { value };
}

const SOURCES = new Set(["biometric", "manual", "training"]);

/**
 * GET /dtr-resolutions/search-biometric
 * Search across all uploaded DTR Data for an employee's biometric punches on specific dates.
 * Query: empId (required), startDate, endDate
 */
export const searchBiometricLogs = async (req, res) => {
  try {
    const { empId, startDate, endDate } = req.query;
    if (!empId) {
      return res.status(400).json({ success: false, message: "empId is required" });
    }

    const employee = await Employee.findOne({ empId }).lean();
    if (!employee) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }

    // Build all possible AC-No identifiers for this employee
    const allIds = [employee.empId, ...(employee.alternateEmpIds || []), employee.empNo].filter(Boolean);
    const digits = [...new Set(allIds.map(normalizeDigits).filter(Boolean))];

    // Build filter
    const or = [];
    if (digits.length) {
      or.push({ normalizedAcNo: { $in: digits } });
      // Suffix match for biometric systems that prefix IDs
      digits.filter((d) => d.length >= 3).forEach((d) => {
        or.push({ normalizedAcNo: new RegExp(`${d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
      });
    }

    if (!or.length) {
      return res.json({ success: true, data: [] });
    }

    const filter = { $or: or };

    if (startDate || endDate) {
      filter.Time = {};
      if (startDate) {
        const s = parseInLocalTz(startDate);
        if (s.isValid()) filter.Time.$gte = s.startOf("day").toDate();
      }
      if (endDate) {
        const e = parseInLocalTz(endDate);
        if (e.isValid()) filter.Time.$lte = e.endOf("day").toDate();
      }
    }

    const logs = await DTRLog.find(filter)
      .populate("DTR_ID", "DTR_Record_Name")
      .sort({ Time: 1 })
      .limit(2000)
      .lean();

    // Group by date and state
    const grouped = {};
    for (const log of logs) {
      const t = parseInLocalTz(log.Time);
      if (!t.isValid()) continue;
      const dateKey = t.format("YYYY-MM-DD");
      if (!grouped[dateKey]) grouped[dateKey] = [];
      grouped[dateKey].push({
        _id: log._id,
        time: t.format("h:mm A"),
        time24: t.format("HH:mm"),
        state: log.State || "",
        name: log.Name || "",
        acNo: log["AC-No"] || "",
        source: log.DTR_ID?.DTR_Record_Name || "Unknown",
      });
    }

    res.json({ success: true, data: grouped });
  } catch (err) {
    console.error("searchBiometricLogs error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * GET /dtr-resolutions
 * Load saved resolutions for an employee + record.
 * Query: empId, recordId
 */
export const getResolutions = async (req, res) => {
  try {
    const { empId, recordId } = req.query;
    if (!empId || !recordId) {
      return res.status(400).json({ success: false, message: "empId and recordId are required" });
    }

    const resolutions = await DTRResolution.find({ empId, recordId }).lean();
    const map = {};
    for (const r of resolutions) {
      map[r.dateKey] = {
        _id: r._id,
        timeIn: r.timeIn || "",
        breakOut: r.breakOut || "",
        breakIn: r.breakIn || "",
        timeOut: r.timeOut || "",
        workStatus: r.workStatus || "",
        blank: !!r.blank,
        source: r.source,
      };
    }

    res.json({ success: true, data: map });
  } catch (err) {
    console.error("getResolutions error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * POST /dtr-resolutions
 * Save or update a resolution for a specific date.
 * Body: { empId, recordId, dateKey, timeIn, breakOut, breakIn, timeOut, source }
 */
export const saveResolution = async (req, res) => {
  try {
    const { empId, recordId, dateKey, timeIn, breakOut, breakIn, timeOut, workStatus, source, blank } = req.body;
    if (!empId || !recordId || !dateKey) {
      return res.status(400).json({ success: false, message: "empId, recordId, and dateKey are required" });
    }

    const callerId = req.user?.id || req.user?._id;
    const isBlank = !!blank;

    const checked = validateDayEntry(dateKey, isBlank ? {} : { timeIn, breakOut, breakIn, timeOut });
    if (checked.error) return res.status(400).json({ success: false, message: checked.error });
    if (source && !SOURCES.has(source)) {
      return res.status(400).json({ success: false, message: `Unknown source "${source}".` });
    }

    const resolution = await DTRResolution.findOneAndUpdate(
      { empId, recordId, dateKey },
      {
        // A blank override never carries time values.
        ...checked.value,
        // Only touch the day marker when the caller sent one. A times-only edit
        // (e.g. from the Payroll Summary) used to wipe a CTO / RSO / Leave marker
        // HR had set on View DTR, silently turning a paid day into a deduction.
        ...(workStatus !== undefined
          ? { workStatus: String(workStatus || "").trim().slice(0, 200) }
          : {}),
        blank: isBlank,
        source: source || "manual",
        createdBy: callerId,
      },
      { upsert: true, new: true }
    );

    invalidateAttendanceSummary();
    res.json({ success: true, data: resolution });
  } catch (err) {
    console.error("saveResolution error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * POST /dtr-resolutions/bulk
 * Save or update multiple resolutions at once.
 * Body: { empId, recordId, entries: [{ dateKey, timeIn, breakOut, breakIn, timeOut, source }] }
 */
export const bulkSaveResolutions = async (req, res) => {
  try {
    const { empId, recordId, entries } = req.body;
    if (!empId || !recordId || !Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ success: false, message: "empId, recordId, and entries array are required" });
    }

    const callerId = req.user?.id || req.user?._id;
    // Fill All works from raw scans, where a device glitch can put a Break In
    // before its Break Out. Such a day is skipped and named in the answer
    // rather than written — and rather than refusing every other, valid day.
    const checkedEntries = [];
    const skipped = [];
    for (const e of entries) {
      const checked = validateDayEntry(e?.dateKey, e);
      const badSource = e?.source && !SOURCES.has(e.source);
      if (checked.error || badSource) {
        skipped.push({ dateKey: e?.dateKey || "", reason: checked.error || `Unknown source "${e.source}".` });
        continue;
      }
      checkedEntries.push({ dateKey: e.dateKey, source: e.source, ...checked.value });
    }
    if (!checkedEntries.length) {
      return res.status(400).json({ success: false, message: skipped[0]?.reason || "No valid entries.", skipped });
    }
    const ops = checkedEntries.map((e) => ({
      updateOne: {
        filter: { empId, recordId, dateKey: e.dateKey },
        update: {
          timeIn: e.timeIn,
          breakOut: e.breakOut,
          breakIn: e.breakIn,
          timeOut: e.timeOut,
          source: e.source || "biometric",
          createdBy: callerId,
        },
        upsert: true,
      },
    }));

    await DTRResolution.bulkWrite(ops);

    // Return the updated map
    const resolutions = await DTRResolution.find({ empId, recordId }).lean();
    const map = {};
    for (const r of resolutions) {
      map[r.dateKey] = {
        _id: r._id,
        timeIn: r.timeIn || "",
        breakOut: r.breakOut || "",
        breakIn: r.breakIn || "",
        timeOut: r.timeOut || "",
        // Echoed so the modal's merge keeps every day's full state.
        workStatus: r.workStatus || "",
        blank: !!r.blank,
        source: r.source,
      };
    }

    invalidateAttendanceSummary();
    res.json({ success: true, data: map, count: checkedEntries.length, skipped });
  } catch (err) {
    console.error("bulkSaveResolutions error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/**
 * DELETE /dtr-resolutions/:id
 * Remove a saved resolution.
 */
export const deleteResolution = async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^[0-9a-f]{24}$/i.test(String(id))) {
      return res.status(400).json({ success: false, message: "Invalid time record id" });
    }
    const removed = await DTRResolution.findByIdAndDelete(id);
    // Said plainly, so the modal never reports a removal that did not happen.
    if (!removed) return res.status(404).json({ success: false, message: "Time record not found — it may already have been removed." });
    invalidateAttendanceSummary();
    res.json({ success: true, message: "Resolution removed" });
  } catch (err) {
    console.error("deleteResolution error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
