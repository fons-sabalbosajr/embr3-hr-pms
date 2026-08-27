import DTRLog from "../models/DTRLog.js";
import Employee from "../models/Employee.js";
import Settings from "../models/Settings.js";
import DTRData from "../models/DTRData.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import {
  computeDay,
  resolveTimekeepingSettings,
} from "../utils/payrollEngine.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

/**
 * ATTENDANCE SUMMARY — GET /api/attendance/summary
 * ===============================================
 * One request returns a day-by-day attendance picture for a whole cut-off, plus
 * the per-employee grid the heatmap needs.
 *
 * WHY THIS IS SERVER-SIDE
 * -----------------------
 * The dashboard used to build this in the browser: for each day it paged through
 * `/dtrlogs/merged` (up to 25 pages of 500), and that endpoint runs
 * `Employee.find()` on every page. Two days of data already cost dozens of
 * round-trips; a fifteen-day cut-off would have been hundreds. Aggregating here
 * is one query over the range plus one employee read.
 *
 * WHY IT USES THE PAYROLL ENGINE
 * ------------------------------
 * "Late" and "Absent" are payroll judgements — they depend on the flexi window,
 * the grace period, the lunch break and the required hours, all configurable.
 * Re-deriving them from punch times in the dashboard would produce a second
 * definition that drifts from the payroll register. So each day goes through the
 * same `computeDay()` the payroll engine uses, and the dashboard reports what
 * payroll would say.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It reports what was SCANNED. It does not apply holidays, suspensions, leave,
 * CTO or Flash Fill — those belong to payroll, which is the authority on what is
 * paid. A day with no punch is therefore reported as "no record", and the
 * response says as much in `basis`.
 */

/** Digits-only employee key, so "2019-045", "2019045" and "045" agree. */
const normalizeDigits = (v) =>
  v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";

/** Resolve the four punches from a day's logs by chronological position. */
function resolvePunches(times) {
  const sorted = [...times].sort((a, b) => a - b);
  if (!sorted.length) return {};
  if (sorted.length === 1) return { timeIn: sorted[0] };
  if (sorted.length === 2) return { timeIn: sorted[0], timeOut: sorted[1] };
  if (sorted.length === 3) {
    return { timeIn: sorted[0], breakOut: sorted[1], timeOut: sorted[2] };
  }
  // Four or more: first and last bracket the day, the two nearest noon are the
  // break. More than four scans in a day is common (people scan twice), so the
  // middle pair is chosen by proximity to midday rather than by position.
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const middle = sorted.slice(1, -1);
  const noon = 12 * 60;
  const minutesOf = (d) => dayjs(d).tz(LOCAL_TZ).hour() * 60 + dayjs(d).tz(LOCAL_TZ).minute();
  const byNoon = [...middle].sort(
    (a, b) => Math.abs(minutesOf(a) - noon) - Math.abs(minutesOf(b) - noon)
  );
  const pair = byNoon.slice(0, 2).sort((a, b) => a - b);
  return { timeIn: first, breakOut: pair[0], breakIn: pair[1], timeOut: last };
}

/**
 * The cut-off the dashboard should display.
 *
 * The developer override in Settings › DTR is authoritative when enabled — it is
 * what "preview this cut-off" means, and every dashboard figure has to describe
 * the same period the rest of the app is previewing. Otherwise the most recent
 * imported biometric record's own cut-off is used, which is the period HR is
 * actually working on.
 */
async function resolveDisplayCutoff(query) {
  // An explicit range wins, so a caller can ask for a specific period.
  if (query?.startDate && query?.endDate) {
    const s = dayjs.tz(String(query.startDate), LOCAL_TZ);
    const e = dayjs.tz(String(query.endDate), LOCAL_TZ);
    if (s.isValid() && e.isValid() && !e.isBefore(s)) {
      return { start: s.startOf("day"), end: e.endOf("day"), label: "", source: "explicit" };
    }
  }

  const settings = await Settings.getSingleton();
  const override = settings?.dtr?.overrideCutoff;
  if (override?.enabled && override.startDate && override.endDate) {
    return {
      start: dayjs(override.startDate).tz(LOCAL_TZ).startOf("day"),
      end: dayjs(override.endDate).tz(LOCAL_TZ).endOf("day"),
      label: "Preview cut-off (Settings override)",
      source: "override",
      settings,
    };
  }

  const latest = await DTRData.findOne({})
    .sort({ "DTR_Cut_Off.end": -1 })
    .select("DTR_Record_Name DTR_Cut_Off")
    .lean();
  if (latest?.DTR_Cut_Off?.start && latest?.DTR_Cut_Off?.end) {
    return {
      start: dayjs(latest.DTR_Cut_Off.start).tz(LOCAL_TZ).startOf("day"),
      end: dayjs(latest.DTR_Cut_Off.end).tz(LOCAL_TZ).endOf("day"),
      label: latest.DTR_Record_Name || "",
      source: "latest-record",
      settings,
    };
  }
  return { start: null, end: null, label: "", source: "none", settings };
}

export const getAttendanceSummary = async (req, res) => {
  try {
    const cutoff = await resolveDisplayCutoff(req.query);
    if (!cutoff.start || !cutoff.end) {
      return res.json({
        success: true,
        data: {
          cutoff: null,
          days: [],
          employees: [],
          totals: null,
          basis: "No biometric records have been imported yet.",
        },
      });
    }

    const settings = cutoff.settings || (await Settings.getSingleton());
    const tk = resolveTimekeepingSettings(settings);
    const workingDays = new Set(tk.workingDays || [1, 2, 3, 4, 5]);

    // A very wide range would build a grid too large to send; 62 days covers any
    // real cut-off (monthly at the longest) with room to spare.
    const spanDays = cutoff.end.diff(cutoff.start, "day") + 1;
    if (spanDays > 62) {
      return res.status(400).json({
        success: false,
        message: "The requested period is longer than 62 days.",
      });
    }

    const employees = await Employee.find({ isResigned: { $ne: true } })
      .select("empId empNo name empType division sectionOrUnit alternateEmpIds acNo")
      .sort({ name: 1 })
      .lean();

    // digits -> employee, covering every id an import might carry.
    const byDigits = new Map();
    for (const e of employees) {
      for (const cand of [e.empId, e.empNo, e.acNo, ...(e.alternateEmpIds || [])]) {
        const d = normalizeDigits(cand);
        if (d && !byDigits.has(d)) byDigits.set(d, e);
      }
    }

    const logs = await DTRLog.find({
      Time: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() },
      hidden: { $ne: true },
    })
      .select("AC-No normalizedAcNo Time")
      .lean();

    // employeeKey -> dateKey -> [Date]
    const punches = new Map();
    for (const log of logs) {
      const digits = normalizeDigits(log.normalizedAcNo || log["AC-No"]);
      const emp = digits ? byDigits.get(digits) : null;
      if (!emp) continue; // a scan with no matching employee is not attendance
      const key = String(emp._id);
      const dateKey = dayjs(log.Time).tz(LOCAL_TZ).format("YYYY-MM-DD");
      if (!punches.has(key)) punches.set(key, new Map());
      const perDay = punches.get(key);
      if (!perDay.has(dateKey)) perDay.set(dateKey, []);
      perDay.get(dateKey).push(new Date(log.Time));
    }

    // ── Walk the range day by day ─────────────────────────────────────────────
    const dayKeys = [];
    for (let i = 0; i < spanDays; i++) {
      dayKeys.push(cutoff.start.add(i, "day").format("YYYY-MM-DD"));
    }

    const days = [];
    const grid = new Map(); // employeeId -> { [dateKey]: status }

    for (const dateKey of dayKeys) {
      const dow = dayjs.tz(dateKey, LOCAL_TZ).day();
      const isWorkingDay = workingDays.has(dow);
      const bucket = {
        date: dateKey,
        isWorkingDay,
        present: 0,
        complete: 0,
        incomplete: 0,
        late: 0,
        absent: 0,
        totalLateMinutes: 0,
        totalRenderedMinutes: 0,
      };

      for (const emp of employees) {
        const key = String(emp._id);
        const times = punches.get(key)?.get(dateKey) || [];
        if (!grid.has(key)) grid.set(key, {});

        if (!isWorkingDay) {
          // A rest day is not an absence and must not be counted as one.
          grid.get(key)[dateKey] = times.length ? "restDayWorked" : "restDay";
          if (times.length) bucket.present += 1;
          continue;
        }

        if (!times.length) {
          bucket.absent += 1;
          grid.get(key)[dateKey] = "absent";
          continue;
        }

        // Same computation the payroll engine performs, so "late" here and
        // "late" on the payroll register are the same judgement.
        const day = computeDay(resolvePunches(times), tk);
        bucket.present += 1;
        bucket.totalRenderedMinutes += day.renderedMinutes;

        const isLate = day.tardinessMinutes > 0;
        if (isLate) {
          bucket.late += 1;
          bucket.totalLateMinutes += day.tardinessMinutes;
        }
        if (day.incomplete) bucket.incomplete += 1;
        else bucket.complete += 1;

        // The heatmap shows the single most important thing about the day, so
        // an incomplete record outranks lateness — it is the one that blocks
        // payroll until somebody fixes it.
        grid.get(key)[dateKey] = day.incomplete
          ? "incomplete"
          : isLate
            ? "late"
            : "present";
      }

      days.push(bucket);
    }

    const workingDayCount = days.filter((d) => d.isWorkingDay).length;
    const daysWithData = days.filter((d) => d.present > 0).length;

    // Period totals, counted per employee-day across working days only.
    const totals = days.reduce(
      (acc, d) => {
        if (!d.isWorkingDay) return acc;
        acc.present += d.present;
        acc.late += d.late;
        acc.absent += d.absent;
        acc.incomplete += d.incomplete;
        acc.complete += d.complete;
        return acc;
      },
      { present: 0, late: 0, absent: 0, incomplete: 0, complete: 0 }
    );
    const expected = employees.length * workingDayCount;
    totals.expected = expected;
    totals.presentRate = expected
      ? Number(((totals.present / expected) * 100).toFixed(1))
      : 0;

    // The latest working day that actually has scans — what an "as of" figure
    // should describe. A cut-off usually extends past the last import.
    const latestWithData = [...days].reverse().find((d) => d.isWorkingDay && d.present > 0);

    return res.json({
      success: true,
      data: {
        cutoff: {
          start: cutoff.start.toISOString(),
          end: cutoff.end.toISOString(),
          label: cutoff.label,
          source: cutoff.source,
          isOverride: cutoff.source === "override",
        },
        days,
        latestDate: latestWithData?.date || null,
        latest: latestWithData || null,
        employees: employees.map((e) => ({
          employeeId: String(e._id),
          empId: e.empId || e.empNo || "",
          name: e.name || "",
          empType: e.empType || "",
          division: e.division || "",
          sectionOrUnit: e.sectionOrUnit || "",
          statuses: grid.get(String(e._id)) || {},
        })),
        totals,
        workingDayCount,
        daysWithData,
        totalEmployees: employees.length,
        rules: {
          standardStart: tk.standardStart,
          gracePeriodMinutes: tk.gracePeriodMinutes,
          requiredHoursPerDay: tk.requiredHoursPerDay,
          workingDays: [...workingDays],
        },
        basis:
          "Derived from biometric scans using the configured timekeeping rules. " +
          "Holidays, suspensions, leave, CTO and Flash Fill are NOT applied here — " +
          "payroll is the authority on what is paid, so a day with no scan is reported " +
          "as having no record rather than as an unpaid absence.",
      },
    });
  } catch (error) {
    console.error("getAttendanceSummary error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to build the attendance summary" });
  }
};

export default { getAttendanceSummary };
