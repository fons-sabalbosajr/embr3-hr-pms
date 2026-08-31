import dayjs from "dayjs";
import axiosInstance from "../src/api/axiosInstance";

/**
 * LEAVE / OFFSET DAY MARKERS
 * =========================
 * Approved leave and offset (CTO) filings, expanded from their stored date
 * RANGES into one marker per calendar day.
 *
 * WHY THIS EXISTS
 * ---------------
 * A filing is stored once as `{ date, endDate }`. The DTR screen and the printed
 * Form 48 both need the opposite shape — "what, if anything, explains this one
 * day" — and both were reading only `dtr-resolutions`, so a leave or offset filed
 * in Leaves & Offsets never reached either of them. The day it covered printed as
 * an ordinary blank, which reads as an unexplained absence.
 *
 * Only APPROVED, active filings produce a marker, matching the payroll engine:
 * a pending filing changes no figure, so it must not change the form either.
 */

/** `referenceNo` often carries the slip number, e.g. "RSO No. 204". */
const withReference = (label, referenceNo) =>
  referenceNo ? `${label} (${referenceNo})` : label;

/**
 * Short label for a filing, for the narrow Work Status column.
 * "Compensatory Time Off (CTO)" becomes "CTO"; a leave keeps its own name.
 */
export const shortLeaveLabel = (row) => {
  const type = String(row?.leaveType || "").trim();
  if (row?.kind === "offset") {
    return /cto|compensatory/i.test(type) ? "CTO" : "Offset";
  }
  // "Vacation Leave" -> "VL", "Sick Leave" -> "SL"; anything unusual keeps its
  // full name rather than being abbreviated into something unrecognisable.
  const known = {
    "Vacation Leave": "VL",
    "Sick Leave": "SL",
    "Mandatory/Forced Leave": "FL",
    "Maternity Leave": "ML",
    "Paternity Leave": "PL",
    "Special Privilege Leave": "SPL",
    "Solo Parent Leave": "SOLO",
    "Study Leave": "Study Leave",
    "Rehabilitation Leave": "Rehab Leave",
    "Special Emergency Leave": "SEL",
    "Wellness Leave": "Wellness",
  };
  return known[type] || type || "Leave";
};

/** The per-day marker a filing produces. */
const toMarker = (row) => {
  const short = shortLeaveLabel(row);
  return {
    kind: row.kind,
    leaveType: row.leaveType || "",
    short,
    label: withReference(row.leaveType || short, row.referenceNo),
    referenceNo: row.referenceNo || "",
    halfDay: !!row.halfDay,
    withPay: row.withPay !== false,
    attachmentUrl: row.attachmentUrl || "",
  };
};

/**
 * Expands one filing's `{ date, endDate }` range into `target`, one key per day.
 * First filing wins for a day, so an overlapping pair cannot flip the label
 * depending on which order the server happened to return them.
 */
const expandInto = (target, row) => {
  const first = dayjs(row.date);
  if (!first.isValid()) return;
  const last = row.endDate && dayjs(row.endDate).isValid() ? dayjs(row.endDate) : first;
  const marker = toMarker(row);

  // Walk the inclusive range. The 400-step ceiling is a guard against a
  // malformed endDate, not an expected limit.
  let cursor = first.startOf("day");
  const end = last.startOf("day");
  for (let i = 0; i <= 400 && !cursor.isAfter(end); i++) {
    const key = cursor.format("YYYY-MM-DD");
    if (!target[key]) target[key] = marker;
    cursor = cursor.add(1, "day");
  }
};

/**
 * Fetch approved leave / offset filings for one employee and expand them into
 * a `{ "YYYY-MM-DD": marker }` map.
 *
 * Each marker: `{ kind, leaveType, label, short, referenceNo, halfDay, withPay, attachmentUrl }`
 *
 * Never throws — the DTR must still render if this lookup fails, so a failure
 * returns an empty map and the day simply carries no explanation.
 */
export async function fetchLeaveOffsetDays(empId, startDate, endDate) {
  if (!empId || !startDate || !endDate) return {};
  try {
    const res = await axiosInstance.get("/leave-offsets", {
      params: {
        empId,
        start: dayjs(startDate).format("YYYY-MM-DD"),
        end: dayjs(endDate).format("YYYY-MM-DD"),
        status: "Approved",
      },
    });
    const rows = res?.data?.data || [];
    const map = {};
    rows.forEach((row) => expandInto(map, row));
    return map;
  } catch {
    return {};
  }
}

/**
 * The same expansion for EVERY employee in a period, in ONE request.
 *
 * The Generate DTR screen draws a tile grid for the whole cut-off, so asking
 * per employee would mean one round trip per row. Returns
 * `{ [empId]: { "YYYY-MM-DD": marker } }`.
 */
export async function fetchLeaveOffsetDaysBulk(startDate, endDate) {
  if (!startDate || !endDate) return {};
  try {
    const res = await axiosInstance.get("/leave-offsets", {
      params: {
        start: dayjs(startDate).format("YYYY-MM-DD"),
        end: dayjs(endDate).format("YYYY-MM-DD"),
        status: "Approved",
      },
    });
    const rows = res?.data?.data || [];
    const byEmp = {};
    for (const row of rows) {
      const id = row?.empId ? String(row.empId) : "";
      if (!id) continue;
      if (!byEmp[id]) byEmp[id] = {};
      expandInto(byEmp[id], row);
    }
    return byEmp;
  } catch {
    return {};
  }
}

export default fetchLeaveOffsetDays;
