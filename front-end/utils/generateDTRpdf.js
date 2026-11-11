import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import customParseFormat from "dayjs/plugin/customParseFormat";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import { fetchPhilippineHolidays } from "../src/api/holidayPH";
import axiosInstance from "../src/api/axiosInstance";
import { secureRetrieve, secureSessionGet } from "./secureStorage";
import { getSignatoryEmployees } from "../src/api/employeeAPI.js";
import { fetchLeaveOffsetDays } from "./leaveOffsetDays";
import { trainingCoversDay } from "../src/utils/trainingSpan";
import {
  suspensionLabel,
  suspensionStartsOn,
  formatSuspensionTime,
} from "../src/utils/suspensionLabel";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(customParseFormat);
// Used by the cut-off loop below; registered here rather than relying on some
// other module having loaded them first.
dayjs.extend(isSameOrBefore);
dayjs.extend(isSameOrAfter);
const LOCAL_TZ = "Asia/Manila";

function _stripAmPm(timeStr) {
  if (!timeStr || typeof timeStr !== "string") return timeStr;
  // remove trailing AM/PM (case-insensitive) and any surrounding whitespace
  return timeStr.replace(/\s*(AM|PM)\s*$/i, "").trim();
}

function formatTimeForPdf(val, dateKey, fmt = "h:mm") {
  try {
    // If multiple punches provided, prefer the earliest
    if (Array.isArray(val)) {
      if (val.length === 0) return "";
      // Assume values are time strings; sort ascending by time when possible
      const sorted = val
        .slice()
        .sort((a, b) => {
          try {
            const da = dayjs(a, ["h:mm A", "HH:mm"], true);
            const db = dayjs(b, ["h:mm A", "HH:mm"], true);
            if (da.isValid() && db.isValid()) return da.isBefore(db) ? -1 : 1;
          } catch {}
          return String(a).localeCompare(String(b));
        });
      return formatTimeForPdf(sorted[0], dateKey, fmt);
    }

    if (val === null || val === undefined || val === "") return "";

    // If already a Date
    if (val instanceof Date) {
      const dtDate = dayjs(val).tz(LOCAL_TZ);
      return dtDate.isValid() ? dtDate.format("HH:mm") : "";
    }

    const str = String(val).trim();
    if (!str) return "";

    // Guarded helper to try parsing with dayjs.tz safely
    const tryTz = (input, format) => {
      try {
        const parsed = format
          ? dayjs.tz(input, format, LOCAL_TZ)
          : dayjs.tz(input, LOCAL_TZ);
        return parsed && parsed.isValid() ? parsed : null;
      } catch (e) {
        return null;
      }
    };

    // 1) Try as full ISO/datetime with timezone (guarded)
    let dt = tryTz(str);
    if (dt) return dt.format(fmt);

    // 2) Try parsing time-only with AM/PM (e.g., '1:00 PM' or '01:00PM')
    if (/[AP]M$/i.test(str)) {
      dt = tryTz(str, "h:mm A");
      if (dt) return dt.format(fmt);
    }

    // 3) Try parsing 24-hour time-only combined with dateKey (e.g., '13:00')
    if (/^\d{1,2}:\d{2}$/.test(str) && dateKey) {
      const combined = `${dateKey} ${str}`;
      dt = tryTz(combined, "YYYY-MM-DD HH:mm");
      if (dt) return dt.format(fmt);
    }

    // 4) Try loose parse (without tz)
    try {
      const fallback = dayjs(str);
      if (fallback && fallback.isValid()) return fallback.format(fmt);
    } catch (e) {
      // ignore
    }

    // If nothing works, return empty string to avoid invalid Date errors upstream
    return "";
  } catch (err) {
    // in case any unexpected error occurs, do not throw — return empty string
    return "";
  }
}

async function fetchEmployeeTrainings(empId) {
  try {
    const res = await axiosInstance.get(`/trainings/public/by-employee/${empId}`);
    return res.data?.data || [];
  } catch {
    return [];
  }
}

/**
 * Fetch the saved DTR resolutions (manual "Find Time Record" edits, Flash Fill
 * results and intentional blank-day overrides) for an employee + DTR record.
 * The generated DTR form applies these with OVERRIDE semantics so the printed
 * form matches exactly what HR sees in "View Daily Time Record". Requires an
 * authenticated (HR) session; returns {} for the public/unauthenticated preview.
 * @returns {Promise<Object>} map: dateKey -> { timeIn, breakOut, breakIn, timeOut, workStatus, blank }
 */
async function fetchDtrResolutions(empId, recordIdOrIds) {
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    const ids = (Array.isArray(recordIdOrIds) ? recordIdOrIds : [recordIdOrIds]).filter(Boolean);
    if (!hasToken || !empId || !ids.length) return {};
    // A whole-month form usually spans two uploaded cut-offs (1–15, 16–31), and
    // corrections are saved per cut-off — so read every record the period
    // touches. When two records correct the same day, keep the one payroll
    // keeps (manual > blank > Flash Fill), so the form and payroll agree.
    const maps = await Promise.all(
      ids.map((recordId) =>
        axiosInstance
          .get(`/dtr-resolutions`, { params: { empId, recordId } })
          .then((res) => res.data?.data || {})
          .catch(() => ({}))
      )
    );
    const rank = (r) => (r?.blank ? 2 : r?.source === "manual" ? 3 : 1);
    const merged = {};
    for (const m of maps) {
      for (const [dateKey, r] of Object.entries(m)) {
        if (!merged[dateKey] || rank(r) >= rank(merged[dateKey])) merged[dateKey] = r;
      }
    }
    return merged;
  } catch {
    return {};
  }
}

/**
 * Apply a saved resolution to the four resolved time strings for a day. Manual
 * edits override biometric; a blank override clears the day so the employee can
 * hand-write it. Returns the possibly-updated times plus any manual work status.
 */
function applyResolutionToDay(resolution, times, fmt = "h:mm") {
  if (!resolution) return times;
  if (resolution.blank) {
    return { amIn: "", amOut: "", pmIn: "", pmOut: "", workStatus: resolution.workStatus || "", blank: true };
  }
  return {
    amIn: resolution.timeIn ? formatResolutionTime(resolution.timeIn, fmt) : times.amIn,
    amOut: resolution.breakOut ? formatResolutionTime(resolution.breakOut, fmt) : times.amOut,
    pmIn: resolution.breakIn ? formatResolutionTime(resolution.breakIn, fmt) : times.pmIn,
    pmOut: resolution.timeOut ? formatResolutionTime(resolution.timeOut, fmt) : times.pmOut,
    workStatus: resolution.workStatus || times.workStatus || "",
    blank: false,
  };
}

/** Normalize a resolution time (stored "h:mm A") to the form's "h:mm" display, or to "HH:mm". */
function formatResolutionTime(v, fmt = "h:mm") {
  const d = dayjs(String(v), ["h:mm A", "hh:mm A", "HH:mm", "H:mm"]);
  return d.isValid() ? d.format(fmt) : String(v);
}

/**
 * Fetch the configurable DTR-form signatory settings (immediate supervisor
 * label). Public endpoint so it also works in the unauthenticated employee
 * preview.
 */
async function fetchDtrFormSettings() {
  try {
    const res = await axiosInstance.get(`/public/dtr-form-settings`);
    return res.data || {};
  } catch {
    return {
      supervisorLabel: "Section Incharge/Supervisor",
    };
  }
}

/**
 * CS FORM No. 48 — GEOMETRY AND TYPOGRAPHY
 * ========================================
 * Every measurement below is read from the reference document
 * `feature/DTR_Form_48.docx` and converted from twips (1/1440 in) to mm.
 *
 *   Page      A4, 11906 × 16838 twips
 *   Margins   top/bottom 720 (0.5"), left/right 1008 (0.7")
 *   Columns   2, separated by 1440 twips (1")
 *   Grid      Day 468 | AM Arrival 720 | AM Departure 720 |
 *             PM Arrival 720 | PM Departure 720 |
 *             Undertime Hours 720 | Undertime Minutes 540      = 4608 twips
 *   Rules     thin  w:sz="4"  = 0.5 pt   (table outline + inside)
 *             thick w:sz="12" = 1.5 pt   (between Day / A.M. / P.M. /
 *                                         Undertime groups, and under the head)
 *   Font      Arial throughout (Helvetica is its metric twin in jsPDF)
 *
 * Because the form is a two-column A4 sheet, ONE renderer serves both the
 * single-employee output (left column of an A4 page) and batch printing (two
 * employees per A4 page). There is deliberately no second, batch-only layout.
 */
const TWIP_MM = 25.4 / 1440;

const FORM48 = {
  pageWidth: 210,
  pageHeight: 297,
  marginX: 1008 * TWIP_MM, // 17.78 mm
  marginY: 720 * TWIP_MM, //  12.70 mm
  columnGap: 1440 * TWIP_MM, // 25.40 mm
  colWidths: [468, 720, 720, 720, 720, 720, 540].map((t) => t * TWIP_MM),
};
FORM48.tableWidth = FORM48.colWidths.reduce((a, b) => a + b, 0); // 81.28 mm
FORM48.textColumnWidth =
  (FORM48.pageWidth - FORM48.marginX * 2 - FORM48.columnGap) / 2; // 74.52 mm
FORM48.columnOrigins = [
  FORM48.marginX,
  FORM48.marginX + FORM48.textColumnWidth + FORM48.columnGap,
];
// A single form is not being cut in half, so it sits in the middle of the sheet
// rather than hugging the left column that only exists to make room for a
// second form beside it.
FORM48.centeredOrigin = (FORM48.pageWidth - FORM48.tableWidth) / 2;

const RULE_THIN = 0.18; // w:sz="4"  → 0.5 pt
const RULE_THICK = 0.53; // w:sz="12" → 1.5 pt

/** Point sizes, halved from the document's half-point `w:sz` values. */
const FS = {
  formNo: 8, // Heading2, italic
  title: 12, // Heading3 + sz 24, bold
  ornament: 8,
  name: 10, // Normal, bold
  caption: 8,
  label: 8, // "For the month of", "Regular days", "Saturdays"
  headGroup: 9, // A.M. / P.M.
  headUndertime: 8,
  headCol: 7, // Arrival / Depar-ture / Hours / Min-utes
  headDay: 7,
  cell: 9, // day numbers and time values
  cert: 7, // BodyText, italic
  footer: 5.5,
};

/**
 * CS FORM No. 48 COLUMNS — the official seven-column grid, in order.
 *
 * The form has no Work Status column. A day that is fully accounted for by a
 * weekend, holiday, suspension, training, leave or offset prints its label
 * across the six time columns, which is how the paper form is filled in by
 * hand. A status that coexists with punches (a WFH day, an RSO authority typed
 * by HR) is labelled inside the table itself, so no Remarks line is printed
 * under it.
 */
const FORM48_COLUMNS = [
  { header: "Day", dataKey: "day" },
  { header: "Arrival", dataKey: "amIn" },
  { header: "Depar-\nture", dataKey: "amOut" },
  { header: "Arrival", dataKey: "pmIn" },
  { header: "Depar-\nture", dataKey: "pmOut" },
  { header: "Hours", dataKey: "utHours" },
  { header: "Min-\nutes", dataKey: "utMinutes" },
];

/** Thick rules sit to the RIGHT of these column indices (Day, A.M., P.M.). */
const rightRuleIsThick = (endCol) => endCol === 0 || endCol === 2 || endCol === 4;
/** …and therefore to the LEFT of the column that starts each next group. */
const leftRuleIsThick = (startCol) =>
  startCol === 1 || startCol === 3 || startCol === 5;

/** Per-cell border widths reproducing the document's border scheme. */
function ruleWidths({ startCol, span = 1, thickBottom = false, thickTop = false }) {
  return {
    top: thickTop ? RULE_THICK : RULE_THIN,
    bottom: thickBottom ? RULE_THICK : RULE_THIN,
    left: leftRuleIsThick(startCol) ? RULE_THICK : RULE_THIN,
    right: rightRuleIsThick(startCol + span - 1) ? RULE_THICK : RULE_THIN,
  };
}

/** "19:15" / "7:15 PM" -> minutes past midnight, or null. Bare times are 24-hour. */
function timeToMinutes(v) {
  if (!v) return null;
  const m = String(v).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ap = (m[3] || "").toUpperCase();
  if (ap === "PM" && h < 12) h += 12;
  else if (ap === "AM" && h === 12) h = 0;
  return h * 60 + min;
}

/**
 * Undertime for one day, in whole minutes.
 *
 * Sessions are clamped to the lunch break AND to the creditable flexi window
 * exactly as the payroll engine's `computeDay()` does (workbook DTR!F/G:
 * MAX(in, 7:00) … MIN(out, 19:00)), so the figure printed on the form is the
 * same shortfall payroll deducts for. Without the window clamp a 6:51 arrival
 * was credited nine minutes the payroll never paid, and HR reconciling the
 * printed form against the payroll register found the register "short" by a
 * few pesos a day. A day with no punches at all is NOT undertime — it is an
 * absence, and the form's Undertime column is not where an absence belongs.
 *
 * The form always prints the ACTUAL undertime. An HR-approved attendance
 * exemption (Employee.attendanceExemption) waives the deduction in payroll
 * only, where its memo reference is recorded; it never alters this column.
 *
 * Takes 24-hour "HH:mm" times. The printed form drops AM/PM ("7:00"), and
 * reading those back had turned every 7:00–11:59 PM time-out into a morning
 * one: a full 8:00 AM–7:00 PM day came out as six hours of undertime.
 */
function computeUndertimeMinutes(
  { amIn, amOut, pmIn, pmOut },
  requiredMinutes,
  lunch = { start: 12 * 60, end: 13 * 60 },
  window = { start: 7 * 60, end: 19 * 60 }
) {
  // 24-hour values (see dayClock in buildForm48Data), so nothing is guessed.
  const tIn = timeToMinutes(amIn);
  const tOut = timeToMinutes(amOut);
  const tIn2 = timeToMinutes(pmIn);
  const tOut2 = timeToMinutes(pmOut);
  if (tIn === null && tOut === null && tIn2 === null && tOut2 === null) return 0;

  const morning =
    tIn !== null
      ? Math.max(0, Math.min(tOut ?? lunch.start, lunch.start) - Math.max(tIn, window.start))
      : 0;
  const afternoon =
    tOut2 !== null
      ? Math.max(0, Math.min(tOut2, window.end) - Math.max(tIn2 ?? lunch.end, lunch.end))
      : 0;

  const rendered = morning + afternoon;
  return Math.max(0, Math.round(requiredMinutes - rendered));
}

/**
 * Required minutes, the lunch break, the creditable window and the working
 * days, from office settings. With Compressed Work Week on, the server already
 * sends the fixed schedule (e.g. 7:00-18:00, Mon-Thu) in these same fields.
 */
function resolveUndertimeBasis(dtrFormSettings) {
  const hm = (v, fallback) => {
    const m = String(v || "").match(/^(\d{1,2}):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : fallback;
  };
  const days = Array.isArray(dtrFormSettings?.workingDays)
    ? dtrFormSettings.workingDays.map(Number).filter((d) => d >= 0 && d <= 6)
    : [];
  return {
    workingDays: new Set(days.length ? days : [1, 2, 3, 4, 5]),
    // 10 h is the configured office standard, not 8 — assuming 8 here would
    // print an hour of undertime against everyone.
    requiredMinutes: Math.round((Number(dtrFormSettings?.requiredHoursPerDay) || 10) * 60),
    lunch: {
      start: hm(dtrFormSettings?.lunchStart, 12 * 60),
      end: hm(dtrFormSettings?.lunchEnd, 13 * 60),
    },
    window: {
      start: hm(dtrFormSettings?.flexiWindowStart, 7 * 60),
      end: hm(dtrFormSettings?.flexiWindowEnd, 19 * 60),
    },
  };
}

// Parse any date-ish value anchored to Asia/Manila so day-only comparisons
// are correct regardless of the browser/server's local timezone.
function parseInLocalTz(value) {
  if (!value) return dayjs(NaN);
  if (value instanceof Date || typeof value === "number") return dayjs(value).tz(LOCAL_TZ);
  const s = String(value);
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
  return hasZone ? dayjs(s).tz(LOCAL_TZ) : dayjs.tz(s, LOCAL_TZ);
}

/** Parse a cut-off boundary as a local Manila date without shifting the day. */
function parseCutoff(val) {
  try {
    if (!val) return dayjs().tz(LOCAL_TZ);
    if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return dayjs.tz(`${val} 00:00`, "YYYY-MM-DD HH:mm", LOCAL_TZ);
    }
    if (typeof val === "string") {
      const s = String(val);
      const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
      if (hasZone) {
        const parsed = dayjs(s).tz(LOCAL_TZ);
        if (parsed && parsed.isValid()) return parsed;
      }
      const tzParsed = dayjs.tz(s, LOCAL_TZ);
      if (tzParsed && tzParsed.isValid()) return tzParsed;
    }
    if (val instanceof Date || typeof val === "number") {
      const parsed = dayjs(val).tz(LOCAL_TZ);
      if (parsed && parsed.isValid()) return parsed;
    }
    const basic = dayjs(val);
    return basic && basic.isValid() ? basic.tz(LOCAL_TZ) : dayjs().tz(LOCAL_TZ);
  } catch {
    return dayjs().tz(LOCAL_TZ);
  }
}

function getTrainingOnDay(trainings, dateKey) {
  const day = parseInLocalTz(dateKey);
  // Prefers the employee's exact attendance dates and otherwise uses the
  // training's whole span — the min and max of `trainingDate`, so a one-day
  // training and a listed multi-day one both resolve correctly. Shared with the
  // DTR screens so the printed form cannot name a different set of days.
  return trainings.find((t) => trainingCoversDay(t, day, parseInLocalTz));
}

function reformatName(name) {
  if (!name || !name.includes(",")) {
    return name;
  }
  const parts = name.split(",");
  const lastName = parts[0].trim();
  const firstNameAndMiddle = parts.slice(1).join(",").trim();
  return `${firstNameAndMiddle} ${lastName}`;
}

// Draws text at (x, y), shrinking the font size (down to a floor) if it would
// otherwise overflow maxWidth — prevents long names from clipping past the
// page edge or overrunning a signature underline. Restores the original
// font size afterwards so it doesn't leak into subsequent draws.
function fitText(doc, text, x, y, maxWidth, opts = {}) {
  if (!text) {
    doc.text(text || "", x, y, opts);
    return;
  }
  const originalSize = doc.getFontSize();
  let size = originalSize;
  const minSize = Math.max(5, originalSize - 4);
  while (size > minSize && doc.getTextWidth(text) > maxWidth) {
    size -= 0.5;
    doc.setFontSize(size);
  }
  doc.text(text, x, y, opts);
  doc.setFontSize(originalSize);
}

// Robust getter for time fields that accepts multiple possible key formats
function getDayLogValue(dayLogs, label) {
  if (!dayLogs || !label) return undefined;
  const variants = [
    label,
    label.replace(/\s+/g, ""),
    label.replace(/\s+/g, "_").toLowerCase(),
    label.toLowerCase(),
  ];
  for (const k of variants) {
    if (Object.prototype.hasOwnProperty.call(dayLogs, k)) return dayLogs[k];
  }
  // try case-insensitive search
  const keys = Object.keys(dayLogs || {});
  for (const k of keys) {
    if (String(k).toLowerCase() === String(label).toLowerCase()) return dayLogs[k];
  }
  return undefined;
}

/** Signatories are only readable by an authenticated session; never fatal. */
async function fetchSignatories() {
  try {
    const res = await getSignatoryEmployees();
    return Array.isArray(res?.data) ? res.data : [];
  } catch {
    return [];
  }
}

/** The immediate supervisor who signs for this employee, if one is assigned. */
function resolveSupervisorName(signatories, employee) {
  // An individually-assigned signatory (explicit per-employee override) takes
  // priority over the unit/section match.
  const signatory =
    signatories.find(
      (sig) =>
        Array.isArray(sig.assignedEmployeeIds) &&
        sig.assignedEmployeeIds.includes(employee.empId)
    ) ||
    signatories.find(
      (sig) =>
        sig.signatoryDesignation &&
        employee.sectionOrUnit &&
        sig.signatoryDesignation.includes(employee.sectionOrUnit)
    );
  return signatory ? signatory.name : "";
}

/** Holidays, local holidays and suspensions overlapping the printed period. */
async function fetchHolidayCalendar(start, end) {
  const holidaysPH = await fetchPhilippineHolidays(start.year());
  let localHolidays = [];
  let suspensions = [];
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    if (hasToken) {
      const startStr = start.format("YYYY-MM-DD");
      const endStr = end.format("YYYY-MM-DD");
      const [lhRes, sRes] = await Promise.all([
        axiosInstance.get(`/local-holidays`, { params: { start: startStr, end: endStr } }),
        axiosInstance.get(`/suspensions`, { params: { start: startStr, end: endStr } }),
      ]);
      localHolidays = (lhRes.data?.data || []).map((h) => ({
        date: dayjs(h.date).format("YYYY-MM-DD"),
        endDate: h.endDate ? dayjs(h.endDate).format("YYYY-MM-DD") : null,
        name: h.name,
        type: "Local Holiday",
      }));
      suspensions = (sRes.data?.data || []).map((s) => ({
        date: dayjs(s.date).format("YYYY-MM-DD"),
        endDate: s.endDate ? dayjs(s.endDate).format("YYYY-MM-DD") : null,
        name: s.title,
        type: "Suspension",
        // The time work was actually suspended, so the form can say "from
        // 3:00 PM" rather than implying the whole day was closed.
        startTime: s.startTime || "",
      }));
    }
  } catch {
    /* calendar overlay is optional */
  }
  return [
    ...holidaysPH.map((h) => ({ date: h.date, name: h.localName, type: h.type })),
    ...localHolidays,
    ...suspensions,
  ];
}

/** Work-from-home days (individual filings + group schedules) for an employee. */
async function fetchWfhDaySet(employee, start, end) {
  const wfhDays = new Set();
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    if (!hasToken) return wfhDays;
    const empIds = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);
    const params = { start: start.format("YYYY-MM-DD"), end: end.format("YYYY-MM-DD") };

    const [wfhRes, groupRes] = await Promise.all([
      axiosInstance.get("/work-from-home/public", { params }),
      axiosInstance
        .get("/wfh-groups/public", { params })
        .catch(() => ({ data: { data: [] } })),
    ]);

    const addRange = (from, to) => {
      let d = dayjs(from).startOf("day");
      const last = dayjs(to || from).startOf("day");
      while (d.isSameOrBefore(last, "day")) {
        wfhDays.add(d.format("YYYY-MM-DD"));
        d = d.add(1, "day");
      }
    };

    (wfhRes.data?.data || []).forEach((w) => {
      if (w.empId && !empIds.includes(w.empId)) return;
      addRange(w.date, w.endDate);
    });
    (groupRes.data?.data || []).forEach((g) => {
      const memberIds = (g.members || []).map((m) => m.empId);
      if (!empIds.some((id) => memberIds.includes(id))) return;
      addRange(g.startDate, g.endDate);
    });
  } catch {
    /* WFH lookup optional */
  }
  return wfhDays;
}

/**
 * Builds every value one CS Form 48 needs, for one employee and one cut-off.
 *
 * Shared by the single and batch generators so the two can never disagree
 * about a day's times, its status, or its undertime.
 */
async function buildForm48Data({ employee, dtrLogs, selectedRecord, dtrFormSettings }) {
  const sc = selectedRecord && selectedRecord.DTR_Cut_Off ? selectedRecord.DTR_Cut_Off : null;
  const start = parseCutoff(sc && sc.start);
  const end = parseCutoff(sc && sc.end);

  const cutOffText = start.isSame(end, "month")
    ? `${start.format("MMMM")} ${start.date()}-${end.date()}, ${start.year()}`
    : `${start.format("MMMM DD, YYYY")} - ${end.format("MMMM DD, YYYY")}`;

  const [trainings, resolutions, leaveDays, allHolidays, wfhDays] = await Promise.all([
    fetchEmployeeTrainings(employee.empId),
    fetchDtrResolutions(employee.empId, selectedRecord?.resolutionRecordIds || selectedRecord?._id),
    // Approved leave / offset filings for the printed period. Without these a
    // filed leave printed as an empty row, indistinguishable from an absence.
    fetchLeaveOffsetDays(employee.empId, start, end),
    fetchHolidayCalendar(start, end),
    fetchWfhDaySet(employee, start, end),
  ]);

  const {
    requiredMinutes,
    lunch,
    window: creditWindow,
    workingDays,
  } = resolveUndertimeBasis(dtrFormSettings);

  const startOfMonth = start.startOf("month");
  const endOfMonth = start.endOf("month");
  const cutOffStart = start.startOf("day");
  const cutOffEnd = end.startOf("day");

  const rows = [];
  let currentDate = startOfMonth.clone();

  while (currentDate.isSameOrBefore(endOfMonth, "day")) {
    const dateKey = currentDate.tz(LOCAL_TZ).format("YYYY-MM-DD");
    const dayNum = currentDate.date();
    const dayOfWeek = currentDate.tz(LOCAL_TZ).day();

    let dayLogs = {};
    const ids = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);
    for (const id of ids) {
      if (dtrLogs?.[id]?.[dateKey]) {
        dayLogs = dtrLogs[id][dateKey];
        break;
      }
    }

    const training = getTrainingOnDay(trainings, dateKey);
    const holiday = allHolidays.find((h) => {
      try {
        const hStart = h.date ? dayjs.tz(h.date, LOCAL_TZ).format("YYYY-MM-DD") : null;
        if (!hStart) return false;
        if (h.endDate) {
          const hEnd = dayjs.tz(h.endDate, LOCAL_TZ).format("YYYY-MM-DD");
          return (
            dayjs.tz(dateKey, LOCAL_TZ).isSameOrAfter(hStart, "day") &&
            dayjs.tz(dateKey, LOCAL_TZ).isSameOrBefore(hEnd, "day")
          );
        }
        return hStart === dateKey;
      } catch {
        return false;
      }
    });

    let status = "";
    if (training) {
      status = `${training.name}${training.iisTransaction ? ` (${training.iisTransaction})` : ""}`;
    } else if (holiday) {
      status =
        holiday.type === "Suspension"
          ? suspensionLabel(holiday, dateKey)
          : holiday.name || "Holiday";
    } else if (dayOfWeek === 0) {
      status = "Sunday";
    } else if (dayOfWeek === 6) {
      status = "Saturday";
    } else if (wfhDays.has(dateKey)) {
      status = "WFH (see attch.)";
    }

    // A suspension carrying a start time did NOT account for the whole day —
    // the office worked the morning and was released at that hour. Such a day
    // must not print as a full-width band across the row, because that claims
    // the morning too and leaves nowhere for the AM record to appear.
    // `suspensionStartsOn` limits this to the FIRST day of a multi-day
    // suspension; the days after it were suspended in full.
    const suspensionFrom =
      holiday?.type === "Suspension" && suspensionStartsOn(holiday, dateKey)
        ? formatSuspensionTime(holiday.startTime)
        : "";
    // "12:00 PM" -> "12:00PM": the wording HR asked for, and two characters
    // shorter in a cell that is only two narrow columns wide.
    const pmSuspensionLabel = suspensionFrom
      ? `WFH (${suspensionFrom.replace(/\s+/g, "")} onwards)`
      : "";

    const isInCutOff =
      currentDate.isSameOrAfter(cutOffStart, "day") &&
      currentDate.isSameOrBefore(cutOffEnd, "day");

    // The day's four times, from the logs with any saved resolution (manual
    // edit / Flash Fill / blank override) applied so the printed form matches
    // View Daily Time Record exactly. Built twice from the same sources: "h:mm"
    // for printing, and 24-hour "HH:mm" for the undertime arithmetic, because
    // the printed form carries no AM/PM.
    const dayClock = (fmt) => {
      const tIn = formatTimeForPdf(getDayLogValue(dayLogs, "Time In"), dateKey, fmt) || "";
      const tOut = formatTimeForPdf(getDayLogValue(dayLogs, "Time Out"), dateKey, fmt) || "";
      const bOut =
        formatTimeForPdf(getDayLogValue(dayLogs, "Break Out"), dateKey, fmt) ||
        (isInCutOff && tIn ? "12:00" : "");
      const bIn =
        formatTimeForPdf(getDayLogValue(dayLogs, "Break In"), dateKey, fmt) ||
        (isInCutOff && tOut ? (fmt === "h:mm" ? "1:00" : "13:00") : "");
      return applyResolutionToDay(
        resolutions[dateKey],
        { amIn: tIn, amOut: bOut, pmIn: bIn, pmOut: tOut, workStatus: "" },
        fmt
      );
    };
    const resolved = dayClock("h:mm");
    const clock24 = dayClock("HH:mm");
    const { amIn, amOut, pmIn, pmOut } = resolved;

    // A filed leave / offset (CTO) names the day when nothing more specific
    // does. A holiday, a training, or an explicit per-day resolution outrank it.
    const leaveMarker =
      !training && !holiday && dayOfWeek !== 0 && dayOfWeek !== 6
        ? leaveDays[dateKey]
        : null;
    if (leaveMarker && !status) status = leaveMarker.label;
    if (resolved.workStatus && !training && !holiday) status = resolved.workStatus;

    const hasLogs = !!(amIn || amOut || pmIn || pmOut);

    // Undertime is only meaningful on a working day inside the cut-off that the
    // employee actually attended. A leave, holiday or training day is accounted
    // for elsewhere and must not be printed as a shortfall, and neither is a
    // rest day (the Friday of a Compressed Work Week).
    const countsForUndertime =
      isInCutOff &&
      hasLogs &&
      !training &&
      !holiday &&
      !leaveMarker &&
      workingDays.has(dayOfWeek);
    const utMins = countsForUndertime
      ? computeUndertimeMinutes(clock24, requiredMinutes, lunch, creditWindow)
      : 0;

    const rowHasLogs = isInCutOff && hasLogs;

    rows.push({
      day: dayNum,
      amIn: isInCutOff ? amIn : "",
      amOut: isInCutOff ? amOut : "",
      pmIn: isInCutOff ? pmIn : "",
      pmOut: isInCutOff ? pmOut : "",
      utHours: utMins ? String(Math.floor(utMins / 60)) : "",
      utMinutes: utMins ? String(utMins % 60) : "",
      utMins,
      status,
      isTraining: !!training,
      isHoliday: !!holiday,
      // Kept true above so the day is still shaded and still excluded from the
      // undertime tally — being sent home early is not the employee's
      // shortfall. Only the full-row band is suppressed.
      isPartialSuspension: !!pmSuspensionLabel,
      pmSuspensionLabel,
      isLeave: !!leaveMarker,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
      hasLogs: rowHasLogs,
      isInCutOff,
    });

    currentDate = currentDate.add(1, "day");
  }

  // Consecutive training days that name the SAME training merge into one block,
  // as they do on the screen. Two different trainings on adjacent days must
  // never collapse, or the later day's training would be silently replaced.
  const trainingBlocks = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i]?.isTraining) {
      let j = i;
      while (
        j + 1 < rows.length &&
        rows[j + 1]?.isTraining &&
        rows[j + 1].status === rows[i].status
      )
        j++;
      trainingBlocks.push({ start: i, end: j, length: j - i + 1, text: rows[i].status });
      i = j + 1;
    } else {
      i++;
    }
  }

  const totalUtMins = rows.reduce((s, r) => s + (r.utMins || 0), 0);

  return { start, end, cutOffText, rows, trainingBlocks, totalUtMins };
}

/**
 * Draws one complete CS Form 48 into a single column of the page.
 *
 * @param {jsPDF} doc
 * @param {number} x  left edge of the column (FORM48.columnOrigins[0|1])
 */
function renderForm48Column(
  doc,
  x,
  { employee, data, supervisorName, supervisorLabel, undertimeDisplay = "both" }
) {
  const { cutOffText, rows, trainingBlocks, totalUtMins = 0 } = data;
  // Settings > DTR Generation decides which undertime figures are printed. A
  // hidden figure only blanks its cells — the grid and the Total row stay, as
  // they are part of the official form.
  const showDailyUt = undertimeDisplay === "both" || undertimeDisplay === "daily";
  const showTotalUt = undertimeDisplay === "both" || undertimeDisplay === "total";
  const isUtKey = (key) => key === "utHours" || key === "utMinutes";
  const W = FORM48.tableWidth;
  const centerX = x + W / 2;
  const right = x + W;

  const hLine = (x1, x2, y, width = 0.25) => {
    doc.setLineWidth(width);
    doc.line(x1, y, x2, y);
  };

  // ── Masthead ────────────────────────────────────────────────────────────
  let y = FORM48.marginY + 3;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(FS.formNo);
  doc.text("Civil Service Form No. 48", x, y);

  y += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(FS.title);
  doc.text("DAILY TIME RECORD", centerX, y, { align: "center" });

  y += 4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(FS.ornament);

  // Name, typed on the line the form leaves blank.
  y += 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(FS.name);
  fitText(doc, reformatName(employee.name) || "", centerX, y, W - 4, { align: "center" });
  hLine(x, right, y + 1.2);

  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(FS.caption);
  doc.text("(Name)", centerX, y, { align: "center" });

  // ── "For the month of" / official hours block (document table 1) ─────────
  // Cell edges, in mm from the column's left edge, taken from the document's
  // 4608-twip grid: 1548 | 1908 | 3168 | 4608.
  const c1 = 1548 * TWIP_MM; // 27.31
  const c2 = 1908 * TWIP_MM; // 33.66
  const c3 = 3168 * TWIP_MM; // 55.89

  y += 6;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(FS.label);
  doc.text("For the month of", x, y);
  doc.setFont("helvetica", "bold");
  fitText(doc, cutOffText, x + c1 + 2, y, W - c1 - 4);
  hLine(x + c1, right, y + 1);

  y += 6;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(FS.label);
  doc.text("Official hours for arrival", x + c2 / 2, y - 1.5, { align: "center" });
  doc.text("and departure", x + c2 / 2, y + 2, { align: "center" });
  doc.text("Regular days", x + c3, y, { align: "right" });
  hLine(x + c3 + 1, right, y + 1);

  y += 5;
  doc.text("Saturdays", x + c3, y, { align: "right" });
  hLine(x + c3 + 1, right, y + 1);

  // ── The day grid (document table 2) ─────────────────────────────────────
  const startY = y + 3;
  // The certification / signature block is a fixed height, so the row height is
  // chosen to guarantee the whole form lands in ONE column of ONE page — a
  // spill to page two would break the two-forms-per-sheet arrangement.
  const footerAllowance = 46;
  const footerTop = FORM48.pageHeight - FORM48.marginY - footerAllowance;
  const totalRows = rows.length + 3; // + 2 header rows + Total
  const rowHeight = Math.max(3.4, Math.min(5, (footerTop - startY) / totalRows));

  const columnStyles = {};
  FORM48.colWidths.forEach((w, idx) => {
    columnStyles[idx] = { cellWidth: w };
  });

  autoTable(doc, {
    startY,
    head: [
      [
        { content: "Day", rowSpan: 2 },
        { content: "A.M.", colSpan: 2 },
        { content: "P.M.", colSpan: 2 },
        { content: "Undertime", colSpan: 2 },
      ],
      FORM48_COLUMNS.slice(1).map((c) => c.header),
    ],
    // Undertime (late + undertime) per day and for the period, in hours and
    // minutes. Each day's figure is the same clamped shortfall the payroll
    // engine deducts (see computeUndertimeMinutes), so the form reconciles with
    // the payroll register. Days without a shortfall stay blank; when shown,
    // the period total always prints, so "0 / 0" certifies no undertime.
    body: [
      ...rows.map((row) =>
        FORM48_COLUMNS.map((col) =>
          !showDailyUt && isUtKey(col.dataKey) ? "" : row[col.dataKey]
        )
      ),
      [
        { content: "Total", colSpan: 5 },
        showTotalUt ? String(Math.floor(totalUtMins / 60)) : "",
        showTotalUt ? String(totalUtMins % 60) : "",
      ],
    ],
    styles: {
      font: "helvetica",
      fontSize: FS.cell,
      cellPadding: { top: 0.4, right: 0.6, bottom: 0.4, left: 0.6 },
      minCellHeight: rowHeight,
      textColor: 0,
      lineColor: 0,
      lineWidth: RULE_THIN,
      halign: "center",
      valign: "middle",
      // The document's grid has no shading anywhere.
      fillColor: false,
    },
    headStyles: {
      fillColor: false,
      textColor: 0,
      fontStyle: "bold",
      fontSize: FS.headCol,
      halign: "center",
      valign: "middle",
      overflow: "linebreak",
    },
    margin: {
      left: x,
      right: FORM48.pageWidth - right,
      top: FORM48.marginY,
      bottom: FORM48.marginY,
    },
    theme: "grid",
    tableWidth: W,
    columnStyles,
    pageBreak: "avoid",
    rowPageBreak: "avoid",
    didParseCell: (data) => {
      const startCol = data.column.index;
      const span = data.cell.colSpan || 1;

      if (data.section === "head") {
        // The thick rule runs under the second header row. "Day" spans both
        // header rows, so it carries that rule from the first.
        const isSecondHeadRow = data.row.index === 1;
        data.cell.styles.lineWidth = ruleWidths({
          startCol,
          span,
          thickBottom: isSecondHeadRow || (data.row.index === 0 && startCol === 0),
        });
        if (data.row.index === 0) {
          if (startCol === 0) data.cell.styles.fontSize = FS.headDay;
          else if (startCol === 5) data.cell.styles.fontSize = FS.headUndertime;
          else data.cell.styles.fontSize = FS.headGroup;
        }
        return;
      }

      if (data.section !== "body") return;

      const isFirstBodyRow = data.row.index === 0;
      const row = rows[data.row.index];

      // The Total row is appended past the end of `rows`, so it has no source
      // record. It gets the document's own treatment: "Total" right-aligned
      // across the first five columns, then the two undertime cells.
      if (!row) {
        if (startCol === 0) {
          data.cell.colSpan = 5;
          data.cell.styles.halign = "right";
          data.cell.styles.lineWidth = ruleWidths({ startCol: 0, span: 5 });
        } else {
          data.cell.styles.lineWidth = ruleWidths({ startCol, span });
        }
        return;
      }

      data.cell.styles.lineWidth = ruleWidths({
        startCol,
        span,
        thickTop: isFirstBodyRow,
      });

      // Times and the day number read as record entries, so they are set in
      // bold — on a printed form the ruled grid is heavy and regular-weight
      // figures disappear into it.
      //
      // Weekends and holidays are the exception. They are not entries but the
      // absence of one, and printing them bold gave a "Saturday" or a
      // "Regular Holiday: …" band the same weight as the punched times around
      // it, so the eye stopped on every non-working day while scanning the
      // column. They print in regular weight; the row shading below is what
      // marks them out. Leave and offset rows stay bold — those ARE filings.
      const isUnworkedDay = row.isWeekend || row.isHoliday;
      data.cell.styles.fontStyle = isUnworkedDay ? "normal" : "bold";

      // Days nobody was required to work are shaded so they can be picked out
      // at a glance while the form is being checked.
      const shade = rowShade(row);
      if (shade) data.cell.styles.fillColor = shade;

      // A training that runs over consecutive days is one merged block, exactly
      // as it reads on screen.
      const block = trainingBlocks.find(
        (b) => data.row.index >= b.start && data.row.index <= b.end
      );
      if (block) {
        if (startCol === 1) {
          if (data.row.index === block.start) {
            data.cell.rowSpan = block.length;
            data.cell.colSpan = 6;
            data.cell.text = [block.text.replace(/\s+/g, " ")];
            data.cell.styles.halign = "center";
            data.cell.styles.overflow = "linebreak";
            data.cell.styles.fontStyle = "bold";
            // The training name is the whole content of these rows and had been
            // shrinking to fit; a merged block spans several rows, so there is
            // vertical room to set it larger and let it wrap.
            data.cell.styles.fontSize = spanFontSize(block.text, block.length);
            data.cell.styles.lineWidth = ruleWidths({
              startCol: 1,
              span: 6,
              thickTop: isFirstBodyRow,
            });
          } else {
            data.cell.text = "";
          }
        } else if (startCol > 1) {
          data.cell.text = "";
        }
        return;
      }

      // ── A suspension that began part-way through the day ──
      // Columns are 0=Day, 1=AM In, 2=AM Out, 3=PM In, 4=PM Out, 5/6=undertime.
      // Only the PM pair is labelled; the AM pair is left as ordinary cells so
      // it shows the punches when there are any and stays blank for HR to write
      // in when there are not.
      if (row.isPartialSuspension && row.pmSuspensionLabel) {
        if (startCol === 3) {
          data.cell.colSpan = 2;
          data.cell.text = [row.pmSuspensionLabel];
          data.cell.styles.halign = "center";
          data.cell.styles.overflow = "linebreak";
          data.cell.styles.fontStyle = "normal";
          data.cell.styles.fontSize = 7;
          data.cell.styles.lineWidth = ruleWidths({
            startCol: 3,
            span: 2,
            thickTop: isFirstBodyRow,
          });
          return;
        }
        if (startCol === 4) {
          data.cell.text = "";
          return;
        }
      }

      // A weekend, holiday, suspension, leave or offset with no punches is
      // named across the six time columns — how the paper form is filled in.
      // A partial suspension is excluded: it accounts for the afternoon only,
      // and is labelled in the PM columns above instead.
      const isAccountedFor =
        (row.isWeekend || row.isHoliday || row.isLeave) &&
        !row.isPartialSuspension &&
        !row.hasLogs &&
        row.status;
      if (isAccountedFor) {
        if (startCol === 1) {
          data.cell.colSpan = 6;
          data.cell.text = [row.status.replace(/\s+/g, " ")];
          data.cell.styles.halign = "center";
          data.cell.styles.overflow = "linebreak";
          // Same rule as above: a weekend or holiday band is set in regular
          // weight, a leave or offset filing stays bold.
          data.cell.styles.fontStyle = isUnworkedDay ? "normal" : "bold";
          data.cell.styles.fontSize = spanFontSize(row.status);
          data.cell.styles.lineWidth = ruleWidths({
            startCol: 1,
            span: 6,
            thickTop: isFirstBodyRow,
          });
        } else if (startCol > 1) {
          data.cell.text = "";
        }
      }
    },
  });

  // ── Certification and signatures (document tables 3 & 4) ────────────────
  let cy = doc.lastAutoTable.finalY + 4;

  doc.setFont("helvetica", "italic");
  doc.setFontSize(FS.cert);
  const certLines = doc.splitTextToSize(
    "I certify on my honor that the above is a true and correct report of the hours of work performed, record of which was made daily at the time of arrival and departure from office.",
    W
  );
  doc.text(certLines, x, cy);
  cy += certLines.length * 2.8 + 8;

  // Employee signature line — the form's single-cell table with a bottom rule.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(FS.caption);
  fitText(doc, reformatName(employee.name) || "", centerX, cy, W - 4, { align: "center" });
  hLine(x, right, cy + 1.2, 0.35);

  cy += 8;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(FS.cert);
  doc.text("VERIFIED as to the prescribed office hours:", x, cy);

  cy += 10;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(FS.caption);
  fitText(doc, reformatName(supervisorName) || "", centerX, cy, W - 4, { align: "center" });
  hLine(x, right, cy + 1.2, 0.35);

  cy += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(FS.caption);
  doc.text(supervisorLabel || "In Charge", x, cy);

  // Provenance footer — outside the official form, deliberately small.
  doc.setFont("helvetica", "normal");
  doc.setFontSize(FS.footer);
  doc.text("EMBR3 DTR Management System", x, FORM48.pageHeight - 5);
  doc.text(dayjs().format("MM/DD/YYYY"), right, FORM48.pageHeight - 5, { align: "right" });
}

/**
 * Size for a label written across the six time columns.
 *
 * A block that spans several rows has that many rows of vertical space, so a
 * three-day training can hold a larger name over two or three wrapped lines
 * instead of being shrunk to fit one. Single-row labels (a weekend, a holiday,
 * a CTO) still step down as they get longer, but from a larger base than
 * before — the printed names were coming out smaller than the day numbers
 * beside them.
 */
function spanFontSize(text, rowSpan = 1) {
  const len = String(text || "").length;
  // Roughly the characters that fit on one line of the 73 mm span at 9 pt,
  // multiplied by the lines the block can afford.
  const budget = 34 * Math.max(1, rowSpan);
  if (len <= budget) return 9.5;
  if (len <= budget * 1.4) return 8.5;
  if (len <= budget * 1.9) return 7.5;
  return 6.5;
}

/**
 * Row fill for a day nobody was required to work.
 *
 * Weekends, holidays and suspensions are shaded so they can be told apart from
 * a working day that simply has no entry yet. Kept pale: this prints on a
 * mono laser printer and a mid grey would swallow the handwriting that goes on
 * top of it.
 */
function rowShade(row) {
  if (!row) return null;
  if (row.isWeekend) return [242, 242, 242];
  // A suspension is an instruction not to report and is worth standing out a
  // shade more than an ordinary holiday.
  if (row.isHoliday) {
    return /^suspension/i.test(row.status || "") ? [228, 228, 228] : [237, 237, 237];
  }
  return null;
}

/**
 * ONE employee's DTR, on an A4 sheet laid out exactly as CS Form 48.
 *
 * A lone form is CENTRED on the sheet. The two-column arrangement exists so two
 * forms can be cut apart from one sheet; printing a single form in the left
 * column just left it stranded against one edge with a hand's width of blank
 * paper beside it. The renderer is the same one a batch run uses — only the
 * horizontal origin differs.
 */
export async function generateDTRPdf({
  employee,
  _dtrDays, // dtrDays is no longer used directly here
  dtrLogs,
  selectedRecord,
  download = false,
}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const [dtrFormSettings, signatories] = await Promise.all([
    fetchDtrFormSettings(),
    fetchSignatories(),
  ]);

  const data = await buildForm48Data({
    employee,
    dtrLogs,
    selectedRecord,
    dtrFormSettings,
  });

  renderForm48Column(doc, FORM48.centeredOrigin, {
    employee,
    data,
    supervisorName: resolveSupervisorName(signatories, employee),
    supervisorLabel: dtrFormSettings.supervisorLabel || "Section Incharge/Supervisor",
    undertimeDisplay: dtrFormSettings.undertimeDisplay,
  });

  const pdfBlob = doc.output("blob");
  if (download) return pdfBlob;
  window.open(URL.createObjectURL(pdfBlob), "_blank");
}

/**
 * MANY employees, two per A4 sheet — the same two-column arrangement the
 * reference document uses. Each form is rendered by the same
 * `renderForm48Column`, from data built by the same `buildForm48Data`, so a
 * batch page cannot drift from a single print, and one employee's figures can
 * never appear in another's column.
 */
export async function generateBatchDTRPdf(printerTray) {
  if (!printerTray.length) return;

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const [dtrFormSettings, signatories] = await Promise.all([
    fetchDtrFormSettings(),
    fetchSignatories(),
  ]);
  const supervisorLabel =
    dtrFormSettings.supervisorLabel || "Section Incharge/Supervisor";

  // Filter out tray items with missing selectedRecord
  const validTray = printerTray.filter(
    (item) => item.selectedRecord && item.selectedRecord.DTR_Cut_Off
  );
  if (!validTray.length) return;

  let earliestStart = parseCutoff(validTray[0].selectedRecord.DTR_Cut_Off.start);
  let latestEnd = parseCutoff(validTray[0].selectedRecord.DTR_Cut_Off.end);
  for (const item of validTray) {
    const s = parseCutoff(item.selectedRecord.DTR_Cut_Off.start);
    const e = parseCutoff(item.selectedRecord.DTR_Cut_Off.end);
    if (s.isBefore(earliestStart)) earliestStart = s;
    if (e.isAfter(latestEnd)) latestEnd = e;
  }
  const filename = `Batch_DTRs_${earliestStart.format("MMMDDYYYY")}-${latestEnd.format(
    "MMMDDYYYY"
  )}.pdf`;

  // Every form's data is built up front and kept beside its own employee, so a
  // slow lookup for one person can never land in the next person's column.
  const prepared = [];
  for (const item of validTray) {
    prepared.push({
      employee: item.employee,
      data: await buildForm48Data({
        employee: item.employee,
        dtrLogs: item.dtrLogs,
        selectedRecord: item.selectedRecord,
        dtrFormSettings,
      }),
      supervisorName: resolveSupervisorName(signatories, item.employee),
      supervisorLabel,
      undertimeDisplay: dtrFormSettings.undertimeDisplay,
    });
  }

  // The document's own gutter, drawn as a cutting guide.
  const drawCutLine = () => {
    const cx = FORM48.pageWidth / 2;
    doc.setDrawColor(150, 150, 150);
    doc.setLineDashPattern([2, 2], 0);
    doc.setLineWidth(0.3);
    doc.line(cx, 5, cx, FORM48.pageHeight - 5);
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(0, 0, 0);
  };

  // A tray holding one employee is a single form, not half a sheet, so it is
  // centred and gets no cutting guide — the same page a one-off print produces.
  if (prepared.length === 1) {
    doc.lastAutoTable = null;
    renderForm48Column(doc, FORM48.centeredOrigin, prepared[0]);
    doc.save(filename);
    return;
  }

  for (let i = 0; i < prepared.length; i += 2) {
    if (i > 0) doc.addPage("a4", "portrait");
    const page = doc.getNumberOfPages();

    doc.setPage(page);
    doc.lastAutoTable = null;
    renderForm48Column(doc, FORM48.columnOrigins[0], prepared[i]);

    if (i + 1 < prepared.length) {
      doc.setPage(page);
      doc.lastAutoTable = null;
      renderForm48Column(doc, FORM48.columnOrigins[1], prepared[i + 1]);
    }

    doc.setPage(page);
    drawCutLine();
  }

  doc.save(filename);
}
