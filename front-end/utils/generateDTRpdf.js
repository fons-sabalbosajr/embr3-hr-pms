import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { fetchPhilippineHolidays } from "../src/api/holidayPH";
import axios from "axios";
import axiosInstance from "../src/api/axiosInstance";
import { secureRetrieve, secureSessionGet } from "./secureStorage";
import { getSignatoryEmployees } from "../src/api/employeeAPI.js";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(customParseFormat);
const LOCAL_TZ = "Asia/Manila";

function stripAmPm(timeStr) {
  if (!timeStr || typeof timeStr !== "string") return timeStr;
  // remove trailing AM/PM (case-insensitive) and any surrounding whitespace
  return timeStr.replace(/\s*(AM|PM)\s*$/i, "").trim();
}

function formatTimeForPdf(val, dateKey) {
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
      return formatTimeForPdf(sorted[0], dateKey);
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
    if (dt) return dt.format("h:mm");

    // 2) Try parsing time-only with AM/PM (e.g., '1:00 PM' or '01:00PM')
    if (/[AP]M$/i.test(str)) {
      dt = tryTz(str, "h:mm A");
      if (dt) return dt.format("h:mm");
    }

    // 3) Try parsing 24-hour time-only combined with dateKey (e.g., '13:00')
    if (/^\d{1,2}:\d{2}$/.test(str) && dateKey) {
      const combined = `${dateKey} ${str}`;
      dt = tryTz(combined, "YYYY-MM-DD HH:mm");
      if (dt) return dt.format("h:mm");
    }

    // 4) Try loose parse (without tz)
    try {
      const fallback = dayjs(str);
      if (fallback && fallback.isValid()) return fallback.format("h:mm");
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
async function fetchDtrResolutions(empId, recordId) {
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    if (!hasToken || !empId || !recordId) return {};
    const res = await axiosInstance.get(`/dtr-resolutions`, {
      params: { empId, recordId },
    });
    return res.data?.data || {};
  } catch {
    return {};
  }
}

/**
 * Apply a saved resolution to the four resolved time strings for a day. Manual
 * edits override biometric; a blank override clears the day so the employee can
 * hand-write it. Returns the possibly-updated times plus any manual work status.
 */
function applyResolutionToDay(resolution, times) {
  if (!resolution) return times;
  if (resolution.blank) {
    return { amIn: "", amOut: "", pmIn: "", pmOut: "", workStatus: resolution.workStatus || "", blank: true };
  }
  return {
    amIn: resolution.timeIn ? formatResolutionTime(resolution.timeIn) : times.amIn,
    amOut: resolution.breakOut ? formatResolutionTime(resolution.breakOut) : times.amOut,
    pmIn: resolution.breakIn ? formatResolutionTime(resolution.breakIn) : times.pmIn,
    pmOut: resolution.timeOut ? formatResolutionTime(resolution.timeOut) : times.pmOut,
    workStatus: resolution.workStatus || times.workStatus || "",
    blank: false,
  };
}

/** Normalize a resolution time (stored "h:mm A") to the form's "h:mm" display. */
function formatResolutionTime(v) {
  const d = dayjs(String(v), ["h:mm A", "hh:mm A", "HH:mm", "H:mm"]);
  return d.isValid() ? d.format("h:mm") : String(v);
}

/**
 * Fetch the configurable DTR-form signatory settings (immediate supervisor
 * label + optional higher-level / Regional Director signatory). Public endpoint
 * so it also works in the unauthenticated employee preview.
 */
async function fetchDtrFormSettings() {
  try {
    const res = await axiosInstance.get(`/public/dtr-form-settings`);
    return res.data || {};
  } catch {
    return {
      showRegionalDirector: false,
      regionalDirectorName: "",
      regionalDirectorTitle: "Regional Director",
      supervisorLabel: "Section Incharge/Supervisor",
    };
  }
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

function getTrainingOnDay(trainings, dateKey) {
  const day = parseInLocalTz(dateKey);
  return trainings.find((t) => {
    // Prefer the employee's exact attendance dates so a multi-day training only
    // marks the days they actually attended. Fall back to the full training
    // date range only when no attendanceDates are recorded (legacy records).
    if (Array.isArray(t.attendanceDates) && t.attendanceDates.length) {
      return t.attendanceDates.some((ad) => parseInLocalTz(ad).isSame(day, "day"));
    }
    if (!t.trainingDate || t.trainingDate.length < 2) return false;
    const start = parseInLocalTz(t.trainingDate[0]);
    const end = parseInLocalTz(t.trainingDate[1]);
    if (!start.isValid() || !end.isValid()) return false;
    return day.isSameOrAfter(start, "day") && day.isSameOrBefore(end, "day");
  });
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

export async function generateDTRPdf({
  employee,
  _dtrDays, // dtrDays is no longer used directly here
  dtrLogs, // This is now the full dtrLogs object from state
  selectedRecord,
  download = false,
}) {
  // Helper: parse cut-off dates safely as local dates without shifting days
  const parseCutoff = (val) => {
    try {
      if (!val) return dayjs().tz(LOCAL_TZ);
      if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
        return dayjs.tz(val + ' 00:00', 'YYYY-MM-DD HH:mm', LOCAL_TZ);
      }
      // If ISO string already includes a timezone (Z or ±HH:mm), parse the instant then convert.
      if (typeof val === 'string') {
        const s = String(val);
        const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
        if (hasZone) {
          const parsed = dayjs(s).tz(LOCAL_TZ);
          if (parsed && parsed.isValid()) return parsed;
        }
        const tzParsed = dayjs.tz(s, LOCAL_TZ);
        if (tzParsed && tzParsed.isValid()) return tzParsed;
      }
      if (val instanceof Date || typeof val === 'number') {
        const parsed = dayjs(val).tz(LOCAL_TZ);
        if (parsed && parsed.isValid()) return parsed;
      }
      const basic = dayjs(val);
      return basic.isValid() ? basic.tz(LOCAL_TZ) : dayjs().tz(LOCAL_TZ);
    } catch {
      return dayjs().tz(LOCAL_TZ);
    }
  };
  const docWidth = 100;
  const docHeight = 297;
  const leftMargin = 5;
  const rightMargin = 5;
  const centerX = docWidth / 2;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [docWidth, docHeight],
  });

  doc.setFont("Times", "normal");
  doc.setFontSize(11);

  doc.text("CSC Form 48", 5, 6);
  doc.setFontSize(12);
  doc.text("DAILY TIME RECORD", centerX, 10, { align: "center" });
  doc.setFontSize(10);
  doc.text("(Environmental Management Bureau Region 3)", centerX, 15, {
    align: "center",
  });

  doc.setFont("Times", "normal");
  doc.setFontSize(9);
  doc.text("Name:", 5, 25);
  doc.setFont("Times", "bold");
  fitText(
    doc,
    `${reformatName(employee.name) || "___________________________"}`,
    20,
    25,
    73
  );

  // Guard selectedRecord and its cut-off fields (date-only to avoid drift)
  const sc = selectedRecord && selectedRecord.DTR_Cut_Off ? selectedRecord.DTR_Cut_Off : null;
  const start = parseCutoff(sc && sc.start);
  const end = parseCutoff(sc && sc.end);

  let cutOffText;
  if (start.isSame(end, "month")) {
    cutOffText = `${start.format(
      "MMMM"
    )} ${start.date()}-${end.date()}, ${start.year()}`;
  } else {
    cutOffText = `${start.format("MMMM DD, YYYY")} - ${end.format(
      "MMMM DD, YYYY"
    )}`;
  }

  doc.setFont("Times", "normal");
  doc.setFontSize(9);
  doc.text("For the month of:", 5, 29);
  doc.setFont("Times", "bold");
  doc.text(cutOffText, 35, 29);

  doc.setFont("Times", "normal");
  doc.text(`Office Hours (regular days): _____________________`, 5, 33);
  doc.text(`Arrival and Departure: ___________________________`, 5, 37);
  doc.text(`Saturdays: _______________________________________`, 5, 41);

  // ---------- Table ----------
  const columns = [
    { header: "Day", dataKey: "day" },
    { header: "AM In", dataKey: "amIn" },
    { header: "AM Out", dataKey: "amOut" },
    { header: "PM In", dataKey: "pmIn" },
    { header: "PM Out", dataKey: "pmOut" },
    { header: "Work Status", dataKey: "status", width: 35 },
  ];

  // ---------- Fetch Holidays (PH + Local) & Suspensions & Trainings ----------
  const year = start.year();
  const holidaysPH = await fetchPhilippineHolidays(year);
  const trainings = await fetchEmployeeTrainings(employee.empId);
  // Saved resolutions (manual edits / Flash Fill / blank overrides) so the
  // generated form matches "View Daily Time Record" exactly.
  const resolutions = await fetchDtrResolutions(employee.empId, selectedRecord?._id);
  const dtrFormSettings = await fetchDtrFormSettings();
  const signatoriesRes = await getSignatoryEmployees();
  const signatories = signatoriesRes.data;

  // Local holidays and suspensions within cut-off (only fetch if authenticated)
  let localHolidays = [];
  let suspensions = [];
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    if (hasToken && selectedRecord && selectedRecord.DTR_Cut_Off) {
      const start = parseCutoff(selectedRecord.DTR_Cut_Off.start).format("YYYY-MM-DD");
      const end = parseCutoff(selectedRecord.DTR_Cut_Off.end).format("YYYY-MM-DD");
      const [lhRes, sRes] = await Promise.all([
        axiosInstance.get(`/local-holidays`, { params: { start, end } }),
        axiosInstance.get(`/suspensions`, { params: { start, end } }),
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
      }));
    }
  } catch {}

  const allHolidays = [
    ...holidaysPH.map((h) => ({
      date: h.date,
      name: h.localName,
      type: h.type,
    })),
    ...localHolidays,
    ...suspensions,
  ];

  // ---------- Fetch WFH records for the cut-off period ----------
  const wfhDays = new Set();
  try {
    const hasToken = !!(secureSessionGet("token") || secureRetrieve("token"));
    if (hasToken && selectedRecord && selectedRecord.DTR_Cut_Off) {
      const wfhStart = parseCutoff(selectedRecord.DTR_Cut_Off.start).format("YYYY-MM-DD");
      const wfhEnd = parseCutoff(selectedRecord.DTR_Cut_Off.end).format("YYYY-MM-DD");
      const empIds = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);

      // Fetch individual WFH records AND WFH Group records in parallel
      const [wfhRes, groupRes] = await Promise.all([
        axiosInstance.get("/work-from-home/public", {
          params: { start: wfhStart, end: wfhEnd },
        }),
        axiosInstance.get("/wfh-groups/public", {
          params: { start: wfhStart, end: wfhEnd },
        }).catch(() => ({ data: { data: [] } })),
      ]);

      (wfhRes.data?.data || []).forEach((w) => {
        if (w.empId && !empIds.includes(w.empId)) return;
        const ws = dayjs(w.date).startOf("day");
        const we = w.endDate ? dayjs(w.endDate).startOf("day") : ws;
        let d = ws;
        while (d.isSameOrBefore(we, "day")) {
          wfhDays.add(d.format("YYYY-MM-DD"));
          d = d.add(1, "day");
        }
      });

      // WFH Group records — check if employee is a member
      (groupRes.data?.data || []).forEach((g) => {
        const memberIds = (g.members || []).map((m) => m.empId);
        const isMember = empIds.some((id) => memberIds.includes(id));
        if (!isMember) return;
        const gs = dayjs(g.startDate).startOf("day");
        const ge = dayjs(g.endDate).startOf("day");
        let d = gs;
        while (d.isSameOrBefore(ge, "day")) {
          wfhDays.add(d.format("YYYY-MM-DD"));
          d = d.add(1, "day");
        }
      });
    }
  } catch (_) { /* WFH lookup optional */ }

  // ---------- Build Rows for the entire calendar month ----------
  const rows = [];
  const referenceDate = start;
  const startOfMonth = referenceDate.startOf("month");
  const endOfMonth = referenceDate.endOf("month");

  const cutOffStart = start.startOf('day');
  const cutOffEnd = end.startOf('day');

  let currentDate = startOfMonth.clone();

  while (currentDate.isSameOrBefore(endOfMonth, "day")) {
    const dateKey = currentDate.tz(LOCAL_TZ).format("YYYY-MM-DD");
    const dayNum = currentDate.date();
    const dayOfWeek = currentDate.tz(LOCAL_TZ).day();

    let dayLogs = {};
    const ids = [employee.empId, ...(employee.alternateEmpIds || [])].filter(
      Boolean
    );
    for (const id of ids) {
      if (dtrLogs[id] && dtrLogs[id][dateKey]) {
        dayLogs = dtrLogs[id][dateKey];
        break;
      }
    }

    let status = "";
    const training = getTrainingOnDay(trainings, dateKey);
    const holiday = allHolidays.find((h) => {
      try {
        const start = h.date
          ? dayjs.tz(h.date, LOCAL_TZ).format("YYYY-MM-DD")
          : null;
        if (h.endDate) {
          const end = h.endDate
            ? dayjs.tz(h.endDate, LOCAL_TZ).format("YYYY-MM-DD")
            : null;
          if (start && end) {
            return (
              dayjs.tz(dateKey, LOCAL_TZ).isSameOrAfter(start, "day") &&
              dayjs.tz(dateKey, LOCAL_TZ).isSameOrBefore(end, "day")
            );
          }
        }
        return start === dateKey;
      } catch (e) {
        return false;
      }
    });

    if (training) {
      status = `${training.name} (${training.iisTransaction})`;
    } else if (holiday) {
      status =
        holiday.type === "Suspension"
          ? `Suspension: ${holiday.name}`
          : holiday.name || "Holiday";
    } else if (dayOfWeek === 0) {
      status = "Sunday";
    } else if (dayOfWeek === 6) {
      status = "Saturday";
    } else if (wfhDays.has(dateKey)) {
      status = "WFH (see attch.)";
    }

    const isInCutOff =
      currentDate.isSameOrAfter(cutOffStart, "day") &&
      currentDate.isSameOrBefore(cutOffEnd, "day");

    const rawAmIn = getDayLogValue(dayLogs, "Time In");
    const rawPmOut = getDayLogValue(dayLogs, "Time Out");
    const rawAmOut = getDayLogValue(dayLogs, "Break Out");
    const rawPmIn = getDayLogValue(dayLogs, "Break In");

    let amIn = formatTimeForPdf(rawAmIn, dateKey) || "";
    let pmOut = formatTimeForPdf(rawPmOut, dateKey) || "";
    let amOut = formatTimeForPdf(rawAmOut, dateKey) || (isInCutOff && amIn ? "12:00" : "");
    let pmIn = formatTimeForPdf(rawPmIn, dateKey) || (isInCutOff && pmOut ? "1:00" : "");

    // Apply saved resolution (manual edit / Flash Fill / blank override) so the
    // printed form matches View Daily Time Record exactly.
    const resolved = applyResolutionToDay(resolutions[dateKey], { amIn, amOut, pmIn, pmOut, workStatus: "" });
    amIn = resolved.amIn; amOut = resolved.amOut; pmIn = resolved.pmIn; pmOut = resolved.pmOut;
    if (resolved.workStatus && !training && !holiday) status = resolved.workStatus;

    const hasLogs = !!(amIn || amOut || pmIn || pmOut);

    rows.push({
      day: dayNum,
      amIn: isInCutOff ? amIn : "",
      amOut: isInCutOff ? amOut : "",
      pmIn: isInCutOff ? pmIn : "",
      pmOut: isInCutOff ? pmOut : "",
      status: status,
      isTraining: !!training,
      isHoliday: !!holiday,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
      hasLogs: isInCutOff && hasLogs, // Logs only count if within cut-off
      isInCutOff: isInCutOff,
    });

    currentDate = currentDate.add(1, "day");
  }

  // Compute consecutive training day blocks for vertical merging (rowSpan).
  // Only merge rows that share the exact same training/status text — two
  // different trainings landing on adjacent days must never collapse into
  // one block, or the later day's text (and its distinct training) would be
  // silently replaced by the earlier day's text.
  const trainingBlocks = [];
  {
    let i = 0;
    while (i < rows.length) {
      if (rows[i] && rows[i].isTraining) {
        let j = i;
        while (
          j + 1 < rows.length &&
          rows[j + 1] &&
          rows[j + 1].isTraining &&
          rows[j + 1].status === rows[i].status
        ) j++;
        trainingBlocks.push({ start: i, end: j, length: j - i + 1, text: rows[i].status });
        i = j + 1;
      } else {
        i++;
      }
    }
  }

  autoTable(doc, {
    startY: 45,
    head: [columns.map((col) => col.header)],
    body: rows.map((row) => columns.map((col) => row[col.dataKey])),
    styles: {
      font: "times",
      // Larger, black table text for readability on the printed slip. Time
      // values are short ("h:mm") so the 6 columns still fit the 90mm width.
      fontSize: 10,
      cellPadding: 1.3,
      minCellHeight: 6,
      textColor: 0,
      lineColor: 0,
      lineWidth: 0.3,
      halign: "center",
      valign: "middle",
    },
    headStyles: {
      fillColor: [220, 220, 220],
      textColor: 0,
      fontStyle: "bold",
      fontSize: 8.5,
      halign: "center",
      valign: "middle",
      overflow: "linebreak",
    },
    margin: { left: leftMargin, right: rightMargin },
    theme: "grid",
    tableWidth: docWidth - leftMargin - rightMargin,
    columnStyles: {
      0: { cellWidth: 10 }, // Day
      1: { cellWidth: 15 }, // AM In
      2: { cellWidth: 15 }, // AM Out
      3: { cellWidth: 15 }, // PM In
      4: { cellWidth: 15 }, // PM Out
      5: { cellWidth: 20 }, // Work Status
    },
    pageBreak: "avoid",
    didParseCell: function (data) {
      if (data.section === "body") {
        const row = rows[data.row.index];
        const SPECIAL_FONT_SIZE = 9; // emphasize weekends/holidays/suspensions
        const statusColIndex = columns.findIndex((c) => c.dataKey === "status");

        // Work-status text wraps, so keep it a touch smaller than the time cells.
        if (data.column.index === statusColIndex) {
          data.cell.styles.fontSize = 8;
        }

        // Vertical merge for training blocks: keep Day unmerged, merge time/status
        const block = trainingBlocks.find(
          (b) => data.row.index >= b.start && data.row.index <= b.end
        );
        if (block) {
          if (data.column.index === 1) {
            if (data.row.index === block.start) {
              data.cell.rowSpan = block.length;
              data.cell.colSpan = columns.length - 1;
              data.cell.styles.halign = "center";
              data.cell.styles.valign = "middle";
              data.cell.styles.fontSize = 9;
              data.cell.styles.cellPadding = 1.3;
              data.cell.styles.overflow = "linebreak";
              data.cell.styles.minCellHeight = 8;
              data.cell.text = [block.text.replace(/\s+/g, " ")];
              data.cell.styles.fillColor = [230, 230, 230];
            } else {
              data.cell.text = "";
            }
          } else if (data.column.index > 1) {
            data.cell.text = "";
          }
          if (data.column.index === 0) {
            data.cell.styles.fillColor = [230, 230, 230];
          }
          return;
        }
        const mergeRowText = (text, fontSize = 9) => {
          const normalizedText = text.replace(/\s+/g, " "); // remove extra spaces
          if (data.column.index === 1) {
            data.cell.colSpan = columns.length - 1; // span all remaining columns
            data.cell.styles.halign = "center";
            data.cell.styles.valign = "middle";
            data.cell.styles.fontSize = fontSize; // size according to row type
            data.cell.styles.cellPadding = 1.3; // minimal padding
            data.cell.styles.overflow = "linebreak"; // wrap text
            data.cell.styles.minCellHeight = 8; // adjust row height slightly taller
            data.cell.text = [normalizedText]; // wrap text properly
          } else if (data.column.index > 1) {
            data.cell.text = "";
          }
          data.cell.styles.fillColor = [230, 230, 230];
        };

        // Training rows handled by vertical block merge above

        // Merge holiday/weekend rows
        if ((row.isHoliday || row.isWeekend) && !row.hasLogs) {
          mergeRowText(row.status, SPECIAL_FONT_SIZE); // larger for emphasis
        }

        // Shade special days (weekend/holiday/suspension/training) across the row
        const isSpecialDay =
          row.isWeekend ||
          row.isHoliday ||
          row.isTraining ||
          (row.status || "").startsWith("Suspension");
        if (isSpecialDay) {
          data.cell.styles.fillColor = [230, 230, 230];
        }

        // Non-merged rows: bump font size of status cell for special days
        if (
          row &&
          row.hasLogs &&
          data.column.index === statusColIndex &&
          (row.isHoliday ||
            row.isWeekend ||
            (row.status || "").startsWith("Suspension"))
        ) {
          data.cell.styles.fontSize = SPECIAL_FONT_SIZE;
        }
      }
    },
  });

  // ---------- Dynamic Certification & Signatures ----------
  let certY = doc.lastAutoTable.finalY + 9;

  // Guard against the signature block clipping off the bottom of the page
  // when a long table (e.g. many merged holiday/training rows) pushes
  // finalY close to the page edge — start a fresh page instead.
  // RD signs only the DTR of a designated signatory (their own form has no
  // higher-level supervisor to sign it); normal employees show their
  // assigned supervisor/signatory only, never the RD.
  const showRD =
    Boolean(employee?.isSignatory) &&
    dtrFormSettings.showRegionalDirector &&
    dtrFormSettings.regionalDirectorName;
  const neededSignatureHeight = showRD ? 46 : 31;
  if (certY + neededSignatureHeight > docHeight - 8) {
    doc.addPage([docWidth, docHeight]);
    certY = 20;
  }

  doc.setFontSize(8);
  doc.text(
    "I hereby certify on my honor that the above is a true and correct report of work\nperformed,record of which was made daily at the time and\ndeparture from office.",
    centerX,
    certY,
    { align: "center" }
  );
  certY += 2;

  doc.text("_______________________________", centerX, certY + 12, {
    align: "center",
  });
  doc.setFont("Times", "bold");
  fitText(doc, reformatName(employee.name) || "", centerX, certY + 12, 80, {
    align: "center",
  });
  doc.setFont("Times", "normal");
  doc.text("Name of the Employee", centerX, certY + 16, { align: "center" });

  const supervisorY = certY + 23;
  const signatory = signatories.find(
    (sig) =>
      sig.signatoryDesignation &&
      sig.signatoryDesignation.includes(employee.sectionOrUnit)
  );

  const supervisorName = signatory ? signatory.name : "";
  const supervisorLabel = dtrFormSettings.supervisorLabel || "Section Incharge/Supervisor";

  doc.text("_______________________________", centerX, supervisorY, {
    align: "center",
  });

  doc.setFont("Times", "bold");
  fitText(doc, reformatName(supervisorName) || "", centerX, supervisorY, 80, {
    align: "center",
  });
  doc.setFont("Times", "normal");

  doc.text(supervisorLabel, centerX, supervisorY + 4, {
    align: "center",
  });

  // ── Optional higher-level signatory (Regional Director), configurable ──
  if (showRD) {
    const rdY = supervisorY + 15;
    doc.text("_______________________________", centerX, rdY, { align: "center" });
    doc.setFont("Times", "bold");
    fitText(doc, reformatName(dtrFormSettings.regionalDirectorName) || "", centerX, rdY, 80, {
      align: "center",
    });
    doc.setFont("Times", "normal");
    doc.text(dtrFormSettings.regionalDirectorTitle || "Regional Director", centerX, rdY + 4, {
      align: "center",
    });
  }

  doc.setFontSize(7);
  doc.text("EMBR3 DTR Management System", 3, 295);
  doc.text(`${dayjs().format("MM/DD/YYYY")}`, 97, 295, { align: "right" });

  const pdfBlob = doc.output("blob");
  if (download) return pdfBlob;
  window.open(URL.createObjectURL(pdfBlob), "_blank");
}

export async function generateBatchDTRPdf(printerTray) {
  if (!printerTray.length) return;

  // A4 page: 210mm × 297mm — two DTRs side by side (left half + right half)
  const pageWidth = 210;
  const pageHeight = 297;
  const halfWidth = 105; // each DTR gets 105mm
  const dtrMargin = 5;   // margin within each DTR half

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const signatoriesRes = await getSignatoryEmployees();
  const signatories = signatoriesRes.data;
  const dtrFormSettings = await fetchDtrFormSettings();

  // Filter out tray items with missing selectedRecord
  const validTray = printerTray.filter(
    (item) => item.selectedRecord && item.selectedRecord.DTR_Cut_Off
  );
  if (!validTray.length) return;

  // Determine overall cut-off range for filename
  let earliestStart = dayjs(validTray[0].selectedRecord.DTR_Cut_Off.start);
  let latestEnd = dayjs(validTray[0].selectedRecord.DTR_Cut_Off.end);
  for (const item of validTray) {
    const start = dayjs(item.selectedRecord.DTR_Cut_Off.start);
    const end = dayjs(item.selectedRecord.DTR_Cut_Off.end);
    if (start.isBefore(earliestStart)) earliestStart = start;
    if (end.isAfter(latestEnd)) latestEnd = end;
  }

  const filename = `Batch_DTRs_${earliestStart.format(
    "MMMDDYYYY"
  )}-${latestEnd.format("MMMDDYYYY")}.pdf`;

  // Helper for batch: parse date-only or ISO as local Manila date
  const parseCutoffBatch = (val) => {
    try {
      if (!val) return dayjs().tz(LOCAL_TZ);
      if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
        return dayjs.tz(val + ' 00:00', 'YYYY-MM-DD HH:mm', LOCAL_TZ);
      }
      if (typeof val === 'string') {
        const s = String(val);
        const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(s);
        if (hasZone) {
          const parsed = dayjs(s).tz(LOCAL_TZ);
          if (parsed && parsed.isValid()) return parsed;
        }
        const tzParsed = dayjs.tz(s, LOCAL_TZ);
        if (tzParsed && tzParsed.isValid()) return tzParsed;
      }
      if (val instanceof Date || typeof val === 'number') {
        const parsed = dayjs(val).tz(LOCAL_TZ);
        if (parsed && parsed.isValid()) return parsed;
      }
      const basic = dayjs(val);
      return basic && basic.isValid() ? basic.tz(LOCAL_TZ) : dayjs().tz(LOCAL_TZ);
    } catch {
      return dayjs().tz(LOCAL_TZ);
    }
  };

  // Render one DTR into a given horizontal offset (xOffset)
  const renderDTR = async (item, xOffset) => {
    const { employee, dtrLogs, selectedRecord } = item;
    const leftMargin = xOffset + dtrMargin;
    const rightMargin = xOffset + halfWidth - dtrMargin;
    const contentWidth = halfWidth - dtrMargin * 2;
    const centerX = xOffset + halfWidth / 2;

    doc.setFont("Times", "normal");
    doc.setFontSize(10);
    doc.text("CSC Form 48", leftMargin, 6);
    doc.setFontSize(11);
    doc.text("DAILY TIME RECORD", centerX, 10, { align: "center" });
    doc.setFontSize(9);
    doc.text("(Environmental Management Bureau Region 3)", centerX, 14, {
      align: "center",
    });

    doc.setFont("Times", "normal");
    doc.setFontSize(8);
    doc.text("Name:", leftMargin, 22);
    doc.setFont("Times", "bold");
    fitText(
      doc,
      `${reformatName(employee.name) || "___________________________"}`,
      leftMargin + 13,
      22,
      halfWidth - dtrMargin * 2 - 13
    );

    const start = parseCutoffBatch(selectedRecord.DTR_Cut_Off.start);
    const end = parseCutoffBatch(selectedRecord.DTR_Cut_Off.end);

    let cutOffText;
    if (start.isSame(end, "month")) {
      cutOffText = `${start.format(
        "MMMM"
      )} ${start.date()}-${end.date()}, ${start.year()}`;
    } else {
      cutOffText = `${start.format("MMMM DD, YYYY")} - ${end.format(
        "MMMM DD, YYYY"
      )}`;
    }

    doc.setFont("Times", "normal");
    doc.setFontSize(8);
    doc.text("For the month of:", leftMargin, 26);
    doc.setFont("Times", "bold");
    doc.text(cutOffText, leftMargin + 28, 26);

    doc.setFont("Times", "normal");
    doc.setFontSize(7);
    doc.text("Office Hours (regular days): _______________", leftMargin, 30);
    doc.text("Arrival and Departure: _____________________", leftMargin, 33);
    doc.text("Saturdays: ________________________________", leftMargin, 36);

    const columns = [
      { header: "Day", dataKey: "day" },
      { header: "AM In", dataKey: "amIn" },
      { header: "AM Out", dataKey: "amOut" },
      { header: "PM In", dataKey: "pmIn" },
      { header: "PM Out", dataKey: "pmOut" },
      { header: "Work Status", dataKey: "status" },
    ];

    const year = start.year();
    const holidaysPH = await fetchPhilippineHolidays(year);
    const trainings = await fetchEmployeeTrainings(employee.empId);
    const resolutions = await fetchDtrResolutions(employee.empId, selectedRecord?._id);

    const rows = [];
    const referenceDate = parseCutoffBatch(selectedRecord.DTR_Cut_Off.start);
    const startOfMonth = referenceDate.startOf("month");
    const endOfMonth = referenceDate.endOf("month");

    const cutOffStart = start.startOf('day');
    const cutOffEnd = end.endOf('day');

    // Local holidays and suspensions within cut-off
    let localHolidays = [];
    let suspensions = [];
    try {
      const startStr = cutOffStart.format("YYYY-MM-DD");
      const endStr = cutOffEnd.format("YYYY-MM-DD");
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
      }));
    } catch {}

    const allHolidays = [
      ...holidaysPH.map((h) => ({
        date: h.date,
        name: h.localName,
        type: h.type,
      })),
      ...localHolidays,
      ...suspensions,
    ];

    // Fetch WFH records for the cut-off period
    const wfhDaysBatch = new Set();
    try {
      const empIds = [employee.empId, ...(employee.alternateEmpIds || [])].filter(Boolean);
      const wfhStart = cutOffStart.format("YYYY-MM-DD");
      const wfhEnd = cutOffEnd.format("YYYY-MM-DD");

      const [wfhRes, groupRes] = await Promise.all([
        axiosInstance.get("/work-from-home/public", {
          params: { start: wfhStart, end: wfhEnd },
        }),
        axiosInstance.get("/wfh-groups/public", {
          params: { start: wfhStart, end: wfhEnd },
        }).catch(() => ({ data: { data: [] } })),
      ]);

      (wfhRes.data?.data || []).forEach((w) => {
        if (w.empId && !empIds.includes(w.empId)) return;
        const ws = dayjs(w.date).startOf("day");
        const we = w.endDate ? dayjs(w.endDate).startOf("day") : ws;
        let d = ws;
        while (d.isSameOrBefore(we, "day")) {
          wfhDaysBatch.add(d.format("YYYY-MM-DD"));
          d = d.add(1, "day");
        }
      });

      (groupRes.data?.data || []).forEach((g) => {
        const memberIds = (g.members || []).map((m) => m.empId);
        const isMember = empIds.some((id) => memberIds.includes(id));
        if (!isMember) return;
        const gs = dayjs(g.startDate).startOf("day");
        const ge = dayjs(g.endDate).startOf("day");
        let d = gs;
        while (d.isSameOrBefore(ge, "day")) {
          wfhDaysBatch.add(d.format("YYYY-MM-DD"));
          d = d.add(1, "day");
        }
      });
    } catch (_) { /* WFH lookup optional */ }

    let currentDate = startOfMonth.clone();

    while (currentDate.isSameOrBefore(endOfMonth, "day")) {
      const dateKey = currentDate.tz(LOCAL_TZ).format("YYYY-MM-DD");
      const dayNum = currentDate.tz(LOCAL_TZ).date();
      const dayOfWeek = currentDate.tz(LOCAL_TZ).day();
      let dayLogs = {};
      let status = "";

      const training = getTrainingOnDay(trainings, dateKey);
      const holiday = allHolidays.find((h) => {
        const hStart = dayjs(h.date).format("YYYY-MM-DD");
        if (h.endDate) {
          const hEnd = dayjs(h.endDate).format("YYYY-MM-DD");
          return (
            dayjs(dateKey).isSameOrAfter(hStart, "day") &&
            dayjs(dateKey).isSameOrBefore(hEnd, "day")
          );
        }
        return hStart === dateKey;
      });

      if (training) {
        status = `${training.name} (${training.iisTransaction})`;
      } else if (holiday) {
        status =
          holiday.type === "Suspension"
            ? `Suspension: ${holiday.name}`
            : holiday.name || "Holiday";
      } else if (dayOfWeek === 0) {
        status = "Sunday";
      } else if (dayOfWeek === 6) {
        status = "Saturday";
      } else if (wfhDaysBatch.has(dateKey)) {
        status = "WFH (see attch.)";
      }

      const ids = [employee.empId, ...(employee.alternateEmpIds || [])].filter(
        Boolean
      );
      for (const id of ids) {
        if (dtrLogs[id] && dtrLogs[id][dateKey]) {
          dayLogs = dtrLogs[id][dateKey];
          break;
        }
      }

      const isInCutOff =
        currentDate.isSameOrAfter(cutOffStart, "day") &&
        currentDate.isSameOrBefore(cutOffEnd, "day");

      const rawAmIn = getDayLogValue(dayLogs, "Time In");
      const rawPmOut = getDayLogValue(dayLogs, "Time Out");
      const rawAmOut = getDayLogValue(dayLogs, "Break Out");
      const rawPmIn = getDayLogValue(dayLogs, "Break In");

      let amIn = formatTimeForPdf(rawAmIn, dateKey) || "";
      let pmOut = formatTimeForPdf(rawPmOut, dateKey) || "";
      let amOut = formatTimeForPdf(rawAmOut, dateKey) || (isInCutOff && amIn ? "12:00" : "");
      let pmIn = formatTimeForPdf(rawPmIn, dateKey) || (isInCutOff && pmOut ? "1:00" : "");

      // Apply saved resolution (manual edit / Flash Fill / blank override) so the
      // batch-generated form matches View Daily Time Record exactly.
      const resolved = applyResolutionToDay(resolutions[dateKey], { amIn, amOut, pmIn, pmOut, workStatus: "" });
      amIn = resolved.amIn; amOut = resolved.amOut; pmIn = resolved.pmIn; pmOut = resolved.pmOut;
      if (resolved.workStatus && !training && !holiday) status = resolved.workStatus;

      const hasLogs = !!(amIn || amOut || pmIn || pmOut);

      rows.push({
        day: dayNum,
        amIn: isInCutOff ? amIn : "",
        amOut: isInCutOff ? amOut : "",
        pmIn: isInCutOff ? pmIn : "",
        pmOut: isInCutOff ? pmOut : "",
        status: status,
        isTraining: !!training,
        isHoliday: !!holiday,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        hasLogs: isInCutOff && hasLogs,
        isInCutOff: isInCutOff,
      });

      currentDate = currentDate.add(1, "day");
    }

    // Compute consecutive training day blocks for vertical merging. Only
    // merge rows sharing the exact same training/status text so a different
    // training on an adjacent day is never hidden behind the earlier one's text.
    const trainingBlocks = [];
    {
      let ii = 0;
      while (ii < rows.length) {
        if (rows[ii] && rows[ii].isTraining) {
          let jj = ii;
          while (
            jj + 1 < rows.length &&
            rows[jj + 1] &&
            rows[jj + 1].isTraining &&
            rows[jj + 1].status === rows[ii].status
          ) jj++;
          trainingBlocks.push({ start: ii, end: jj, length: jj - ii + 1, text: rows[ii].status });
          ii = jj + 1;
        } else {
          ii++;
        }
      }
    }

    autoTable(doc, {
      startY: 39,
      head: [columns.map((col) => col.header)],
      body: rows.map((row) => columns.map((col) => row[col.dataKey])),
      styles: {
        font: "times",
        // Larger, black text — each batch DTR spans ~95mm so the columns still
        // fit comfortably while being far more readable when printed.
        fontSize: 8.5,
        cellPadding: 1.1,
        minCellHeight: 6,
        textColor: 0,
        lineColor: 0,
        lineWidth: 0.2,
        halign: "center",
        valign: "middle",
      },
      headStyles: {
        fillColor: [220, 220, 220],
        textColor: 0,
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "center",
        valign: "middle",
        overflow: "linebreak",
      },
      margin: { left: leftMargin, right: pageWidth - rightMargin, top: 0, bottom: 0 },
      theme: "grid",
      tableWidth: contentWidth,
      columnStyles: {
        0: { cellWidth: 10 }, // Day
        1: { cellWidth: 16 }, // AM In
        2: { cellWidth: 16 }, // AM Out
        3: { cellWidth: 16 }, // PM In
        4: { cellWidth: 16 }, // PM Out
        5: { cellWidth: 21 }, // Work Status
      },
      pageBreak: "auto",
      didParseCell: function (data) {
        if (data.section === "body") {
          const row = rows[data.row.index];
          if (!row) return;
          const SPECIAL_FONT_SIZE = 8;
          const statusColIndex = columns.findIndex(
            (c) => c.dataKey === "status"
          );
          if (data.column.index === statusColIndex) {
            data.cell.styles.fontSize = 7;
          }

          // Vertical merge for training blocks
          const block = trainingBlocks.find(
            (b) => data.row.index >= b.start && data.row.index <= b.end
          );
          if (block) {
            if (data.column.index === 1) {
              if (data.row.index === block.start) {
                data.cell.rowSpan = block.length;
                data.cell.colSpan = columns.length - 1;
                data.cell.styles.halign = "center";
                data.cell.styles.valign = "middle";
                data.cell.styles.fontSize = 7;
                data.cell.styles.cellPadding = 1.1;
                data.cell.styles.overflow = "linebreak";
                data.cell.styles.minCellHeight = 6;
                data.cell.text = [block.text.replace(/\s+/g, " ")];
                data.cell.styles.fillColor = [230, 230, 230];
              } else {
                data.cell.text = "";
              }
            } else if (data.column.index > 1) {
              data.cell.text = "";
            }
            if (data.column.index === 0) {
              data.cell.styles.fillColor = [230, 230, 230];
            }
            return;
          }

          const mergeRowText = (text, fontSize = 7) => {
            const normalizedText = text.replace(/\s+/g, " ");
            if (data.column.index === 1) {
              data.cell.colSpan = columns.length - 1;
              data.cell.styles.halign = "center";
              data.cell.styles.valign = "middle";
              data.cell.styles.fontSize = fontSize;
              data.cell.styles.cellPadding = 1.1;
              data.cell.styles.overflow = "linebreak";
              data.cell.styles.minCellHeight = 6;
              data.cell.text = [normalizedText];
            } else if (data.column.index > 1) {
              data.cell.text = "";
            }
            data.cell.styles.fillColor = [230, 230, 230];
          };

          if ((row.isHoliday || row.isWeekend) && !row.hasLogs) {
            mergeRowText(row.status, SPECIAL_FONT_SIZE);
          }

          const isSpecialDay =
            row.isWeekend ||
            row.isHoliday ||
            row.isTraining ||
            (row.status || "").startsWith("Suspension");
          if (isSpecialDay) {
            data.cell.styles.fillColor = [230, 230, 230];
          }

          if (
            row.hasLogs &&
            data.column.index === statusColIndex &&
            (row.isHoliday ||
              row.isWeekend ||
              (row.status || "").startsWith("Suspension"))
          ) {
            data.cell.styles.fontSize = SPECIAL_FONT_SIZE;
          }
        }
      },
    });

    let tableBottom = doc.lastAutoTable.finalY;
    let certY = tableBottom + 4;

    doc.setFontSize(6.5);
    doc.text(
      "I hereby certify on my honor that the above is a true and correct\nreport of work performed, record of which was made daily at\nthe time and departure from office.",
      centerX,
      certY,
      { align: "center" }
    );
    certY += 2;

    doc.text("_______________________________", centerX, certY + 10, {
      align: "center",
    });
    doc.setFont("Times", "bold");
    doc.setFontSize(7);
    fitText(doc, reformatName(employee.name) || "", centerX, certY + 10, halfWidth - dtrMargin * 2 - 6, {
      align: "center",
    });
    doc.setFont("Times", "normal");
    doc.setFontSize(6.5);
    doc.text("Name of the Employee", centerX, certY + 13, { align: "center" });

    const supervisorY = certY + 19;
    const signatory = signatories.find(
      (sig) =>
        sig.signatoryDesignation &&
        sig.signatoryDesignation.includes(employee.sectionOrUnit)
    );

    const supervisorName = signatory ? signatory.name : "";

    doc.text("_______________________________", centerX, supervisorY, {
      align: "center",
    });

    doc.setFont("Times", "bold");
    doc.setFontSize(7);
    fitText(doc, reformatName(supervisorName) || "", centerX, supervisorY, halfWidth - dtrMargin * 2 - 6, {
      align: "center",
    });
    doc.setFont("Times", "normal");
    doc.setFontSize(6.5);

    doc.text(dtrFormSettings.supervisorLabel || "Section Incharge/Supervisor", centerX, supervisorY + 3, {
      align: "center",
    });

    // RD signs only a designated signatory's own DTR; normal employees show
    // their assigned supervisor/signatory only, never the RD.
    if (
      employee?.isSignatory &&
      dtrFormSettings.showRegionalDirector &&
      dtrFormSettings.regionalDirectorName
    ) {
      const rdY = supervisorY + 11;
      doc.text("_______________________________", centerX, rdY, { align: "center" });
      doc.setFont("Times", "bold");
      doc.setFontSize(7);
      fitText(doc, reformatName(dtrFormSettings.regionalDirectorName) || "", centerX, rdY, halfWidth - dtrMargin * 2 - 6, { align: "center" });
      doc.setFont("Times", "normal");
      doc.setFontSize(6.5);
      doc.text(dtrFormSettings.regionalDirectorTitle || "Regional Director", centerX, rdY + 3, { align: "center" });
    }

    doc.setFontSize(5.5);
    doc.text("EMBR3 DTR Management System", leftMargin, 295);
    doc.text(`${dayjs().format("MM/DD/YYYY")}`, rightMargin, 295, { align: "right" });
  };

  // Draw dashed cutting line down the center of the page
  const drawCutLine = () => {
    doc.setDrawColor(150, 150, 150);
    doc.setLineDashPattern([2, 2], 0);
    doc.setLineWidth(0.3);
    doc.line(halfWidth, 3, halfWidth, pageHeight - 3);
    // Reset dash pattern
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(0, 0, 0);
  };

  // Render DTRs two at a time on A4 pages
  for (let i = 0; i < validTray.length; i += 2) {
    if (i > 0) doc.addPage("a4", "portrait");

    const currentPage = doc.getNumberOfPages();

    // Left DTR (first half)
    doc.setPage(currentPage);
    doc.lastAutoTable = null;
    await renderDTR(validTray[i], 0);

    // Right DTR (second half, if exists)
    if (i + 1 < validTray.length) {
      doc.setPage(currentPage);
      doc.lastAutoTable = null;
      await renderDTR(validTray[i + 1], halfWidth);
    }

    // Draw the cutting line
    doc.setPage(currentPage);
    drawCutLine();
  }

  doc.save(filename);
}
