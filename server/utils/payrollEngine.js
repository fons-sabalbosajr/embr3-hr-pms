import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import {
  DEFAULT_PAYROLL,
  resolvePayrollSettings,
  normalizeDayStatus,
  OVERRIDABLE_FIELDS,
} from "./payrollSettings.js";
import { isAttendanceExemptOn, attendanceExemptionLabel } from "./attendanceExemption.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

/**
 * THE ONE AUTHORITATIVE PAYROLL COMPUTATION PATH
 * ==============================================
 *   DTR punches + DTR day markers
 *        -> computeDay()            (per-day rendered / deduction minutes)
 *        -> computeEmployeePayroll()(salary, attendance, deductions, tax, premium)
 *        -> applyPayrollOverrides() (HR overrides layered on the system result)
 *        -> PayrollResult           (consumed by the API, the UI and every report)
 *
 * Nothing else in the system may compute payroll money. The React pages, the
 * PDF/DOCX reports and the Excel export all render the result produced here.
 *
 * Every rule implemented below is derived from `feature/payroll
 * computation.xlsx`; see `payrollSettings.js` for the full workbook -> rule map.
 */

/**
 * Default timekeeping standards. Mirrors the defaults declared on the
 * Settings.timekeeping schema so the engine is safe even when a settings
 * document has not been fully populated.
 */
export const DEFAULT_TIMEKEEPING = Object.freeze({
  requiredHoursPerDay: 10,
  standardStart: "08:00",
  standardEnd: "17:00",
  flexiEnabled: true,
  flexiWindowStart: "07:00",
  flexiWindowEnd: "19:00",
  lunchStart: "12:00",
  lunchEnd: "13:00",
  gracePeriodMinutes: 0,
  workingDays: [1, 2, 3, 4, 5],
  workingDaysPerMonth: 22,
  cutoffType: "semi-monthly",
  cutoffsPerMonth: 2,
  taxRatePercent: 3,
  incompletePunchAsAbsent: true,
  attendanceExemptionsEnabled: false,
  holidayHandling: "excused",
  trainingHandling: "excused",
  suspensionHandling: "excused",
  wfhHandling: "rendered",
});

/** Compressed Work Week defaults: Mon-Thu, 7:00 AM-6:00 PM, Friday off. */
export const DEFAULT_COMPRESSED_WORK_WEEK = Object.freeze({
  enabled: false,
  workDays: [1, 2, 3, 4],
  start: "07:00",
  end: "18:00",
});

/** Map a cut-off scheme to the number of cut-offs per month. */
export function resolveCutoffsPerMonth(tk) {
  const byType = { "semi-monthly": 2, monthly: 1, weekly: 4 };
  if (tk?.cutoffType && byType[tk.cutoffType]) return byType[tk.cutoffType];
  const n = Number(tk?.cutoffsPerMonth);
  return Number.isFinite(n) && n > 0 ? n : 2;
}

/** Merge stored settings with defaults, guarding against missing keys. */
export function resolveTimekeepingSettings(settings) {
  const tk = (settings && settings.timekeeping) || {};
  const merged = { ...DEFAULT_TIMEKEEPING };
  for (const key of Object.keys(DEFAULT_TIMEKEEPING)) {
    if (tk[key] !== undefined && tk[key] !== null && tk[key] !== "") merged[key] = tk[key];
  }
  if (!Array.isArray(merged.workingDays) || merged.workingDays.length === 0) {
    merged.workingDays = [...DEFAULT_TIMEKEEPING.workingDays];
  }
  // The exemption master switch lives outside `timekeeping` (developer-only,
  // see Settings.attendanceExemptions), so a stored timekeeping value is ignored.
  merged.attendanceExemptionsEnabled = settings?.attendanceExemptions?.enabled === true;
  return applyCompressedWorkWeek(merged, tk.compressedWorkWeek);
}

/**
 * Compressed Work Week: replace the flexi rules with the fixed schedule.
 *
 * Under the flexi window (workbook DTR!F: 7:00-19:00) a 7:36 arrival is made
 * up by staying until 6:36 PM. Under CWW the day is fixed at start-end, so the
 * same day is 36 minutes late: nothing before `start` or after `end` is
 * credited, and late arrival, early departure and an overlong break are all
 * measured against that schedule. Days outside `workDays` (Friday) are rest
 * days. Required hours follow from the schedule (7-18 less a 12-13 break = 10)
 * so a stale "required hours" value can never invent a daily shortfall.
 */
export function applyCompressedWorkWeek(tk, cwwInput) {
  const cww = resolveCompressedWorkWeek(cwwInput);
  const out = { ...tk, compressedWorkWeek: cww };
  if (!cww.enabled) return out;

  const start = hmToMinutes(cww.start);
  const end = hmToMinutes(cww.end);
  const lunchStart = hmToMinutes(tk.lunchStart) ?? 720;
  const lunchEnd = hmToMinutes(tk.lunchEnd) ?? 780;
  const breakInside = Math.max(0, Math.min(end, lunchEnd) - Math.max(start, lunchStart));

  out.flexiEnabled = false;
  out.flexiWindowStart = cww.start;
  out.flexiWindowEnd = cww.end;
  out.standardStart = cww.start;
  out.standardEnd = cww.end;
  out.workingDays = [...cww.workDays];
  out.requiredHoursPerDay = (end - start - breakInside) / 60;
  return out;
}

/** Stored CWW block merged over the defaults; invalid times disable it. */
export function resolveCompressedWorkWeek(input) {
  const src = input && typeof input.toObject === "function" ? input.toObject() : input || {};
  const days = Array.isArray(src.workDays)
    ? [...new Set(src.workDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [];
  const cww = {
    enabled: src.enabled === true,
    workDays: days.length ? days.sort((a, b) => a - b) : [...DEFAULT_COMPRESSED_WORK_WEEK.workDays],
    start: hmToMinutes(src.start) !== null ? src.start.trim() : DEFAULT_COMPRESSED_WORK_WEEK.start,
    end: hmToMinutes(src.end) !== null ? src.end.trim() : DEFAULT_COMPRESSED_WORK_WEEK.end,
  };
  if (hmToMinutes(cww.start) >= hmToMinutes(cww.end)) cww.enabled = false;
  return cww;
}

export { resolvePayrollSettings, DEFAULT_PAYROLL, normalizeDayStatus, OVERRIDABLE_FIELDS };

/** Convert an "HH:mm" string to minutes since midnight. Returns null on failure. */
export function hmToMinutes(str) {
  if (typeof str !== "string") return null;
  const m = str.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Convert a Date/dayjs punch to minutes-since-midnight in the local timezone. */
function dateToLocalMinutes(date) {
  if (!date) return null;
  const d = dayjs(date).tz(LOCAL_TZ);
  if (!d.isValid()) return null;
  return d.hour() * 60 + d.minute();
}

/** Round to 2 decimals. */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmtTime = (date) => (date ? dayjs(date).tz(LOCAL_TZ).format("h:mm A") : "");
const safeNum = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Compute rendered / deduction minutes for a single day given resolved punches.
 *
 * Workbook rule (DTR!F, DTR!G), generalised to configurable settings:
 *   rendered  = MAX(0, MIN(out, windowEnd)   - MAX(breakIn,  lunchEnd))
 *             + MAX(0, MIN(breakOut, lunchStart) - MAX(in,   windowStart))
 *   deduction = MAX(0, requiredMinutes - rendered)
 *   an incomplete day (fewer than 4 punches) is a full-day deduction
 *
 * @param {{timeIn:Date|null, breakOut:Date|null, breakIn:Date|null, timeOut:Date|null}} punches
 * @param {object} tk - resolved timekeeping settings
 * @returns {{renderedMinutes:number, deductionMinutes:number, presentPunches:number,
 *            incomplete:boolean, tardinessMinutes:number, undertimeMinutes:number,
 *            overtimeMinutes:number, timeInMin:number|null, timeOutMin:number|null}}
 */
export function computeDay(punches, tk) {
  const windowStart = hmToMinutes(tk.flexiWindowStart) ?? 420;
  const windowEnd = hmToMinutes(tk.flexiWindowEnd) ?? 1140;
  const lunchStart = hmToMinutes(tk.lunchStart) ?? 720;
  const lunchEnd = hmToMinutes(tk.lunchEnd) ?? 780;
  const standardStart = hmToMinutes(tk.standardStart) ?? 480;
  const grace = Number(tk.gracePeriodMinutes) || 0;
  const requiredMinutes = Math.round((Number(tk.requiredHoursPerDay) || 0) * 60);

  const timeInMin = dateToLocalMinutes(punches.timeIn);
  const breakOutMin = dateToLocalMinutes(punches.breakOut);
  const breakInMin = dateToLocalMinutes(punches.breakIn);
  const timeOutMin = dateToLocalMinutes(punches.timeOut);

  const presentPunches = [timeInMin, breakOutMin, breakInMin, timeOutMin].filter(
    (v) => v !== null
  ).length;

  // Morning session: from window/arrival start up to lunch start.
  const morningStart = Math.max(timeInMin ?? windowStart, windowStart);
  const morningEnd = Math.min(breakOutMin ?? lunchStart, lunchStart);
  const morning = Math.max(0, morningEnd - morningStart);
  // Afternoon session: from lunch end up to window/departure end.
  const afternoonStart = Math.max(breakInMin ?? lunchEnd, lunchEnd);
  const afternoonEnd = Math.min(timeOutMin ?? windowEnd, windowEnd);
  const afternoon = Math.max(0, afternoonEnd - afternoonStart);
  // With no punches at all the clamped session arithmetic would credit the whole
  // window (a day with zero attendance must never read as rendered time), so
  // short-circuit to zero — matching DTR!F, which yields 0 for an empty row.
  const renderedMinutes = presentPunches === 0 ? 0 : morning + afternoon;

  const incomplete = presentPunches < 4;

  let deductionMinutes;
  if (presentPunches === 0) {
    deductionMinutes = requiredMinutes; // absent
  } else if (incomplete && tk.incompletePunchAsAbsent) {
    deductionMinutes = requiredMinutes; // incomplete counted as full-day deduction
  } else {
    deductionMinutes = Math.max(0, requiredMinutes - renderedMinutes);
  }

  // Diagnostics. `tardinessMinutes` is arrival after the fixed standard start;
  // it is NOT what the workbook calls "Late in minutes" (that is the rendered
  // shortfall, tracked as `deductionMinutes` / `undertimeMinutes`).
  const tardinessMinutes =
    timeInMin !== null ? Math.max(0, timeInMin - (standardStart + grace)) : 0;
  const undertimeMinutes =
    presentPunches > 0 && !(incomplete && tk.incompletePunchAsAbsent)
      ? Math.max(0, requiredMinutes - renderedMinutes)
      : 0;
  const overtimeMinutes = Math.max(0, renderedMinutes - requiredMinutes);

  return {
    renderedMinutes,
    deductionMinutes,
    presentPunches,
    incomplete,
    tardinessMinutes,
    // Retained for backward compatibility with older callers that read
    // `lateMinutes` off the per-day result.
    lateMinutes: tardinessMinutes,
    undertimeMinutes,
    overtimeMinutes,
    timeInMin,
    timeOutMin,
  };
}

/**
 * Resolve the applicable **monthly** salary rate for an employee's salary record.
 *
 * SALARY BASIS CONTRACT
 * ---------------------
 * Across this system the salary value stored on an EmployeeSalary document is
 * ALWAYS a full monthly rate:
 *   • Regular            -> `basicSalary`   (entered in the "Rate per Month" field)
 *   • Contract of Service-> `ratePerMonth`
 * The "Cut off Rate" shown in the salary form is a *derived* preview
 * (monthlyRate / 2) and is intentionally NOT persisted to the schema, so it can
 * never be mistaken for the stored basis. Because the stored figure is monthly,
 * the per-cut-off equivalent is obtained by dividing by the number of cut-offs
 * per month EXACTLY ONCE (see `resolveCutoffBasis`). Never divide a value that
 * is already per-cut-off.
 *
 * @returns {{rate:number, source:string}|null} null when no usable rate exists.
 */
export function resolveMonthlyRate(salary) {
  if (!salary) return null;
  const type = salary.salaryType;
  const basic = Number(salary.basicSalary) || 0;
  const perMonth = Number(salary.ratePerMonth) || 0;

  // Guard against negative / non-finite figures that would corrupt payroll.
  const safe = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

  if (type === "Regular" && safe(basic)) return { rate: basic, source: "basicSalary" };
  if (type === "Contract of Service" && safe(perMonth))
    return { rate: perMonth, source: "ratePerMonth" };

  // Fallbacks when salaryType is missing but a figure exists
  if (safe(basic)) return { rate: basic, source: "basicSalary" };
  if (safe(perMonth)) return { rate: perMonth, source: "ratePerMonth" };
  return null;
}

/**
 * Derive the canonical set of pay rates for a cut-off from the stored (monthly)
 * salary. This is the SINGLE place the monthly -> per-cut-off conversion lives,
 * guaranteeing the division by `cutoffsPerMonth` happens exactly once and cannot
 * be applied twice elsewhere in the module.
 *
 * Rates follow SUMMARY!G / SUMMARY!H:
 *   dailyRate  = monthly / workingDaysPerMonth                   (absence unit)
 *   minuteRate = monthly / (requiredHours * 60) / workingDaysPerMonth  (late unit)
 *
 * @param {object|null} salary  EmployeeSalary doc
 * @param {object} tk           resolved timekeeping settings
 * @param {{workingDaysPerMonth?:number}} [opts] per-run overrides
 */
export function resolveCutoffBasis(salary, tk, opts = {}) {
  const info = resolveMonthlyRate(salary);
  if (!info) return null;

  const monthlyRate = opts.monthlyRate ?? info.rate; // stored basis is MONTHLY
  const cutoffsPerMonth = resolveCutoffsPerMonth(tk);
  const workingDaysPerMonth =
    Number(opts.workingDaysPerMonth) || Number(tk.workingDaysPerMonth) || 22;
  const requiredHoursPerDay = Number(tk.requiredHoursPerDay) || 1;

  const grossCutOffPay = monthlyRate / cutoffsPerMonth;
  const dailyRate = monthlyRate / workingDaysPerMonth;
  const hourlyRate = dailyRate / requiredHoursPerDay;
  const minuteRate = hourlyRate / 60;

  return {
    monthlyRate,
    grossCutOffPay,
    dailyRate,
    hourlyRate,
    minuteRate,
    cutoffsPerMonth,
    workingDaysPerMonth,
    source: info.source,
  };
}

/** Count weekday working days inside a calendar range. */
function countWorkingDays(start, end, workingDaySet) {
  let n = 0;
  for (let d = start; d.isBefore(end) || d.isSame(end, "day"); d = d.add(1, "day")) {
    if (workingDaySet.has(d.day())) n += 1;
  }
  return n;
}

/**
 * Working days per month used for the daily / minute rate.
 * "configured"     -> the Settings value (default 22)
 * "calendar-month" -> actual working weekdays of the month the range starts in
 */
function resolveWorkingDaysPerMonth({ pr, tk, start, workingDaySet }) {
  if (pr.workingDaysBasis === "calendar-month") {
    const n = countWorkingDays(start.startOf("month"), start.endOf("month"), workingDaySet);
    if (n > 0) return n;
  }
  return Number(tk.workingDaysPerMonth) || 22;
}

/**
 * How many whole cut-offs the selected range represents. Used by the
 * "fixed-cutoff" salary method (SUMMARY!D: cut-off salary = monthly / 2), so a
 * one-cut-off range pays half a month and a full-month range pays a full month.
 */
function resolveCutoffUnits({ start, end, cutoffsPerMonth }) {
  const AVG_DAYS_PER_MONTH = 30.436875;
  const calendarDays = end.startOf("day").diff(start.startOf("day"), "day") + 1;
  const daysPerCutoff = AVG_DAYS_PER_MONTH / cutoffsPerMonth;
  const ratio = calendarDays / daysPerCutoff;
  const units = Math.max(1, Math.round(ratio));
  return { units, ratio, calendarDays, aligned: Math.abs(ratio - units) <= 0.2 };
}

/**
 * Compute a full payroll result for one employee across a cut-off range.
 *
 * @param {object} params
 * @param {object} params.employee - employee doc (empId, name, position, division, sectionOrUnit)
 * @param {Map<string, object>} params.punchesByDate - dateKey(YYYY-MM-DD) -> resolved punches
 * @param {object|null} params.salary - EmployeeSalary doc
 * @param {Map<string, object>} [params.specialByDate] - office-wide special days
 * @param {Map<string, string>} [params.statusByDate] - dateKey -> free-text DTR marker
 *        (DTRResolution.workStatus): ABSENT / HOLIDAY / RSO / CTO / ...
 * @param {object} params.tk - resolved timekeeping settings
 * @param {object} [params.pr] - resolved payroll rule settings
 * @param {{start:Date|string, end:Date|string}} params.cutoff
 * @param {Array} [params.deductionRules]
 * @param {number} [params.premiumAmount] - system premium earning for this cut-off
 * @param {Array} [params.overrides] - HR overrides to layer on the system result
 */
export function computeEmployeePayroll({
  employee,
  punchesByDate,
  salary,
  specialByDate,
  statusByDate,
  sourceByDate,
  tk,
  pr,
  cutoff,
  deductionRules = [],
  premiumAmount = 0,
  overrides = [],
}) {
  const rules = pr || resolvePayrollSettings(null);
  const requiredMinutes = Math.round((Number(tk.requiredHoursPerDay) || 0) * 60);
  const workingDaySet = new Set(tk.workingDays);
  const special = specialByDate instanceof Map ? specialByDate : new Map();
  const statuses = statusByDate instanceof Map ? statusByDate : new Map();
  // dateKey -> "biometric" | "flashFill" | "manual" | "blank"
  const sources = sourceByDate instanceof Map ? sourceByDate : new Map();

  const start = dayjs(cutoff.start).tz(LOCAL_TZ).startOf("day");
  const end = dayjs(cutoff.end).tz(LOCAL_TZ).endOf("day");

  const exceptions = [];
  const days = [];
  let countedDays = 0;
  // Working days the employee is paid for WITHOUT an attendance requirement
  // (excused holidays/training/suspension/RSO/CTO on a working day).
  let paidExcusedDays = 0;
  let daysPresent = 0;
  let totalRenderedMinutes = 0;
  let totalDeductionMinutes = 0;
  let shortfallMinutes = 0; // workbook "Late in minutes" (non-absent days only)
  let tardinessMinutes = 0;
  let undertimeMinutes = 0;
  let overtimeMinutes = 0;
  let absentDays = 0;
  let incompleteDays = 0;
  let holidayDays = 0;
  let trainingDays = 0;
  let suspensionDays = 0;
  let wfhDays = 0;
  let restDays = 0;
  let ctoDays = 0;
  let rsoDays = 0;
  let leaveDays = 0;
  // Provenance of the time records this payroll was computed from. Surfaced so
  // HR can tell a raw biometric scan from a day completed by Flash Fill or by a
  // manual correction before approving the payroll.
  let biometricDays = 0;
  let flashFilledDays = 0;
  let manualDays = 0;
  let blankDays = 0;
  // Late / undertime waived under an HR-approved attendance exemption.
  let exemptDays = 0;
  let exemptWaivedMinutes = 0;

  for (let d = start; d.isBefore(end) || d.isSame(end, "day"); d = d.add(1, "day")) {
    const dateKey = d.format("YYYY-MM-DD");
    const isWorkingDay = workingDaySet.has(d.day());
    const sp = special.get(dateKey) || null;
    const rawStatus = statuses.get(dateKey) || "";
    const statusToken = normalizeDayStatus(rawStatus);
    const dataSource = sources.get(dateKey) || "";

    const punches = punchesByDate.get(dateKey) || {
      timeIn: null,
      breakOut: null,
      breakIn: null,
      timeOut: null,
    };
    const day = computeDay(punches, tk);

    // ── Classify the day type + payroll treatment ──
    // Priority: office-wide facts (suspension, holiday) > HR-entered DTR marker
    // (RSO / CTO / ABSENT / leave) > training > WFH > punch-derived.
    let type;
    let excused = false;
    let counted = isWorkingDay;
    let deduction = day.deductionMinutes;
    let rendered = day.renderedMinutes;
    let label = sp?.label || "";
    let detail = sp?.detail || "";
    let remarks = "";
    // A "paid, no-attendance-required" status: full daily credit, zero deduction.
    const applyPaidStatus = (tName, tLabel, tRemark) => {
      type = tName;
      excused = true;
      counted = false;
      deduction = 0;
      rendered = requiredMinutes;
      if (!label && tLabel) label = tLabel;
      remarks = tRemark;
    };

    // Office-wide calendar facts: a declared holiday or a suspension of work.
    // Unlike training (a per-employee event that genuinely happens on the day it
    // is scheduled), these only mean something when they displace a working day.
    const isOfficeWideClosure =
      sp?.type === "suspension" ||
      sp?.type === "nationalHoliday" ||
      sp?.type === "localHoliday";

    if (isOfficeWideClosure && !isWorkingDay) {
      // A holiday or suspension landing on a rest day displaces no work: it is
      // neither creditable nor deductible, and it must not inflate the holiday /
      // suspension counts HR reconciles the payroll against. The label is kept
      // so the day still reads correctly in the breakdown.
      type = "restDay";
      restDays += 1;
      rendered = 0;
      deduction = 0;
      remarks = sp.label ? `Rest day — ${sp.label}` : "Rest day";
    } else if (sp?.type === "suspension") {
      suspensionDays += 1;
      if (tk.suspensionHandling === "excused") {
        // Workbook SUMMARY!A26:B26 — "Suspensions: with pay". DTR!F credits a
        // full day (TIME(10,0,0)) for a paid non-working status, so the day is
        // routed through the same helper as CTO / RSO / training rather than
        // being left with zero rendered minutes.
        applyPaidStatus("suspension", sp.label, "Suspension of work — with pay");
      } else {
        type = "suspension";
        remarks = "Suspension day — deducted per settings";
      }
    } else if (sp?.type === "nationalHoliday" || sp?.type === "localHoliday") {
      holidayDays += 1;
      if (tk.holidayHandling === "excused") {
        // Workbook SUMMARY!A22:B22 — "Holiday: with pay", credited as a full
        // rendered day (DTR!F11 = 10:00 for a row marked HOLIDAY).
        applyPaidStatus(
          sp.type,
          sp.label,
          `${sp.type === "nationalHoliday" ? "National" : "Local"} holiday — with pay`
        );
      } else {
        type = sp.type;
        remarks = "Holiday — deducted per settings";
      }
    } else if (statusToken && isWorkingDay) {
      // HR marked this day on the DTR (workbook DTR!B: ABSENT / HOLIDAY / RSO / CTO).
      const handling = rules.dayStatusHandling?.[statusToken] || "paid";
      if (statusToken === "absent" || handling === "unpaid") {
        type = "absent";
        rendered = 0;
        deduction = requiredMinutes;
        counted = isWorkingDay;
        label = label || rawStatus;
        remarks = `Marked "${rawStatus}" — without pay`;
      } else if (statusToken === "cto") {
        applyPaidStatus("cto", rawStatus, "Offset / CTO — with pay");
        ctoDays += 1;
      } else if (statusToken === "rso") {
        applyPaidStatus("rso", rawStatus, "RSO / official business — with pay");
        rsoDays += 1;
      } else if (statusToken === "holiday") {
        applyPaidStatus("localHoliday", rawStatus, "Holiday — with pay");
        holidayDays += 1;
      } else if (statusToken === "suspension") {
        applyPaidStatus("suspension", rawStatus, "Suspension of work — with pay");
        suspensionDays += 1;
      } else if (statusToken === "leave") {
        applyPaidStatus("leave", rawStatus, "Approved leave — with pay");
        leaveDays += 1;
      } else {
        applyPaidStatus("paidStatus", rawStatus, `Marked "${rawStatus}" — with pay`);
      }
    } else if (sp?.type === "training") {
      type = "training";
      trainingDays += 1;
      if (tk.trainingHandling === "excused") {
        excused = true; counted = false; deduction = 0; rendered = requiredMinutes;
        remarks = "Official training — counted as rendered day";
      } else remarks = "Training day — deducted per settings";
    } else if (sp?.type === "wfh") {
      type = "wfh";
      wfhDays += 1;
      if (tk.wfhHandling === "rendered") {
        counted = isWorkingDay; deduction = 0; rendered = requiredMinutes;
        remarks = "Work-from-home — counted as rendered day";
      } else remarks = "WFH day — deducted per settings";
    } else if (!isWorkingDay) {
      type = "restDay";
      restDays += 1;
      // Rest days are never creditable or deductible, even if stray biometric
      // punches exist that day.
      rendered = 0;
      deduction = 0;
      remarks = "Rest day";
    } else if (day.presentPunches === 0) {
      type = "absent";
      rendered = 0; // no attendance → no creditable rendered minutes
      remarks = "No biometric record";
    } else if (day.incomplete) {
      type = "incomplete";
      // Workbook DTR!G3 (COUNTA<4 -> 600): an incomplete day is a full-day
      // deduction and credits nothing.
      if (tk.incompletePunchAsAbsent) rendered = 0;
      remarks = "Incomplete DTR punches";
    } else {
      type = "regular";
    }

    // HR-approved attendance exemption: a day the employee reported for keeps
    // its actual punches and rendered minutes, but the shortfall is waived.
    // Absent / incomplete days are untouched — the exemption covers lateness,
    // not days with no time record. Settings > Timekeeping holds the master switch.
    let exempted = false;
    if (
      tk.attendanceExemptionsEnabled === true &&
      type === "regular" &&
      counted &&
      deduction > 0 &&
      isAttendanceExemptOn(employee, dateKey)
    ) {
      exempted = true;
      exemptDays += 1;
      exemptWaivedMinutes += deduction;
      deduction = 0;
      remarks = attendanceExemptionLabel(employee);
    }

    const isAbsentLike = type === "absent" || type === "incomplete";

    if (counted) {
      countedDays += 1;
      totalDeductionMinutes += deduction;
      totalRenderedMinutes += rendered;
      tardinessMinutes += day.tardinessMinutes;
      if (!exempted) undertimeMinutes += day.undertimeMinutes;
      overtimeMinutes += day.overtimeMinutes;
      if (isAbsentLike) {
        if (type === "absent") absentDays += 1;
        else incompleteDays += 1;
      } else {
        // Workbook SUMMARY!F — "Late in minutes" is the rendered shortfall on
        // days the employee actually reported for.
        shortfallMinutes += deduction;
        daysPresent += 1;
      }
    } else if (excused && isWorkingDay) {
      // Excused day on a working day — full pay, no attendance requirement.
      paidExcusedDays += 1;
      totalRenderedMinutes += rendered;
    }

    // Count provenance only on days that actually bear on pay, so a stray
    // resolution on a rest day never reads as a Flash-Filled working day.
    if (counted || (excused && isWorkingDay)) {
      if (dataSource === "flashFill") flashFilledDays += 1;
      else if (dataSource === "manual") manualDays += 1;
      else if (dataSource === "biometric") biometricDays += 1;
      else if (dataSource === "blank" && isAbsentLike) {
        // A blank day only matters when it actually costs the employee a day. A
        // day HR blanked but also marked (CTO / RSO / holiday) is paid by the
        // marker, so counting it here would raise a warning about nothing.
        blankDays += 1;
      }
    }

    days.push({
      date: dateKey,
      weekday: d.format("dddd"),
      weekdayShort: d.format("ddd"),
      type,
      status: statusToken || "",
      statusRaw: rawStatus || "",
      dataSource,
      label,
      detail,
      excused,
      isWorkingDay,
      counted,
      remarks,
      timeIn: fmtTime(punches.timeIn),
      breakOut: fmtTime(punches.breakOut),
      breakIn: fmtTime(punches.breakIn),
      timeOut: fmtTime(punches.timeOut),
      requiredMinutes: counted ? requiredMinutes : 0,
      renderedMinutes: rendered,
      deductionMinutes: deduction,
      deductionAmount: 0, // peso value, filled once the daily rate is known
      presentPunches: day.presentPunches,
      incomplete: day.incomplete,
      lateMinutes: counted && !isAbsentLike ? deduction : 0,
      tardinessMinutes: counted ? day.tardinessMinutes : 0,
      exempted,
    });
  }

  // ── Rates ────────────────────────────────────────────────────────────────
  const cutoffsPerMonth = resolveCutoffsPerMonth(tk);
  const workingDaysPerMonth = resolveWorkingDaysPerMonth({
    pr: rules,
    tk,
    start,
    workingDaySet,
  });
  const basis = resolveCutoffBasis(salary, tk, { workingDaysPerMonth });
  const cutoffUnits = resolveCutoffUnits({ start, end, cutoffsPerMonth });

  const identity = {
    employeeId: employee._id,
    empId: employee.empId,
    empNo: employee.empNo,
    name: employee.name,
    position: employee.position || "",
    designation: employee.designation || "",
    empType: employee.empType || "",
    division: employee.division || "",
    sectionOrUnit: employee.sectionOrUnit || "",
    // Fund / assignment carried by the workbook's Fund 101 / ERF sheets.
    fund: employee.fund || salary?.fund || "",
    assignment: employee.assignment || employee.sectionOrUnit || "",
    tin: employee.tin || salary?.tin || "",
    sss: employee.sss || salary?.sss || "",
    salaryType: salary?.salaryType || null,
  };

  const attendance = {
    numWorkingDays: countedDays,
    paidExcusedDays,
    daysPresent,
    workingDaysPerMonth,
    cutoffsPerMonth,
    cutoffUnits: cutoffUnits.units,
    requiredMinutesPerDay: requiredMinutes,
    requiredMinutesTotal: requiredMinutes * countedDays,
    totalRenderedMinutes,
    totalDeductionMinutes,
    lateMinutes: shortfallMinutes,
    tardinessMinutes,
    undertimeMinutes,
    overtimeMinutes,
    absentDays,
    incompleteDays,
    holidayDays,
    trainingDays,
    suspensionDays,
    wfhDays,
    restDays,
    ctoDays,
    rsoDays,
    leaveDays,
    // Time-record provenance
    biometricDays,
    flashFilledDays,
    manualDays,
    blankDays,
    exemptDays,
    exemptWaivedMinutes,
  };

  const base = {
    ...identity,
    ...attendance,
    taxRatePercent: rules.taxEnabled ? Number(rules.taxRatePercent) || 0 : 0,
    salaryComputationMethod: rules.salaryComputationMethod,
    days,
  };

  // Stated on every payroll run so a waived shortfall is never invisible to
  // whoever approves the register.
  if (exemptDays > 0) {
    const ref = employee?.attendanceExemption?.reference?.trim();
    exceptions.push({
      code: "ATTENDANCE_EXEMPTION_APPLIED",
      severity: "info",
      message:
        `${employee.name || employee.empId}: ${exemptWaivedMinutes} minute(s) of late/undertime ` +
        `on ${exemptDays} day(s) waived under an HR-approved attendance exemption` +
        `${ref ? ` (${ref})` : ""}. Recorded times are unchanged.`,
    });
  }

  if (!cutoffUnits.aligned) {
    exceptions.push({
      code: "CUTOFF_RANGE_NOT_ALIGNED",
      severity: "warning",
      message:
        `The selected range spans ${cutoffUnits.calendarDays} day(s), which is not a whole ` +
        `number of ${cutoffsPerMonth === 2 ? "semi-monthly" : "configured"} cut-offs. ` +
        `Cut-off salary was billed as ${cutoffUnits.units} cut-off(s).`,
    });
  }

  // ── No salary encoded: computation is explicitly disabled, never zeroed ──
  if (!basis) {
    exceptions.push({
      code: "MISSING_SALARY_RATE",
      severity: "error",
      message:
        `Payroll calculation could not be completed. Employee: ${employee.name || employee.empId}. ` +
        `Problem: Missing payroll salary configuration (monthly rate is not encoded).`,
    });
    return {
      ...base,
      disabled: true,
      status: "disabled",
      computationStatus: "disabled",
      reason: "Monthly rate is not encoded. Payroll computation is disabled.",
      exceptions,
      monthlyRate: null,
      annualRate: null,
      dailyRate: null,
      hourlyRate: null,
      minuteRate: null,
      grossCutOffPay: null,
      cutoffBaseSalary: null,
      baseSalary: null,
      factor: null,
      earnedGross: null,
      grossCutoffSalary: null,
      premium: 0,
      grossPay: null,
      attendanceDeduction: null,
      absenceDeduction: null,
      lateDeduction: null,
      lateUndertimeDeduction: null,
      otherDeductions: 0,
      taxableIncome: null,
      taxAmount: null,
      deductions: [],
      totalConfiguredDeductions: 0,
      totalDeductions: null,
      netPay: null,
      netCutoffSalary: null,
      overrides: [],
      hasOverrides: false,
      remarks: "Encode the employee's monthly rate in the Salary module to enable payroll.",
    };
  }

  // ── Per-day peso deductions, split into absence vs late/undertime ─────────
  // Workbook: absence unit = monthly / workingDays (SUMMARY!H); late unit =
  // monthly / hours / 60 / workingDays (SUMMARY!G). Both fall out of
  // dailyRate x (dayDeductionMinutes / requiredMinutes), so the per-day column
  // always sums back to the aggregate with no double counting.
  let absencePeso = 0;
  let latePeso = 0;
  if (requiredMinutes > 0) {
    for (const dd of days) {
      if (!dd.counted) {
        dd.deductionAmount = 0;
        continue;
      }
      const amt = basis.dailyRate * (dd.deductionMinutes / requiredMinutes);
      dd.deductionAmount = money(amt);
      if (dd.type === "absent" || dd.type === "incomplete") absencePeso += amt;
      else latePeso += amt;
    }
  }

  // ── Salary basis ─────────────────────────────────────────────────────────
  // "fixed-cutoff" (workbook SUMMARY!D): cut-off salary = monthly / cut-offs,
  // independent of how many working days the cut-off happens to contain.
  // "proportional-days": cut-off salary = dailyRate x paid working days.
  const paidWorkingDays = countedDays + paidExcusedDays;
  const systemBaseSalary =
    rules.salaryComputationMethod === "proportional-days"
      ? basis.dailyRate * paidWorkingDays
      : basis.grossCutOffPay * cutoffUnits.units;

  if (paidWorkingDays === 0) {
    exceptions.push({
      code: "NO_PAID_WORKING_DAYS",
      severity: "warning",
      message: `${employee.name || employee.empId}: no paid working days fall inside the selected range.`,
    });
  }
  if (countedDays > 0 && daysPresent === 0 && absentDays + incompleteDays === countedDays) {
    exceptions.push({
      code: "NO_ATTENDANCE_RECORD",
      severity: "warning",
      message: `${employee.name || employee.empId}: no DTR record found for any working day in the range — the whole cut-off is deducted as absence.`,
    });
  }
  // Days HR intentionally blanked (for the employee to hand-write on the printed
  // form) carry no times, so payroll deducts them. That is correct but easy to
  // miss, so it is stated rather than left to be discovered in the net pay.
  if (blankDays > 0) {
    exceptions.push({
      code: "BLANK_DTR_DAYS",
      severity: "warning",
      message: `${employee.name || employee.empId}: ${blankDays} day(s) were intentionally left blank on the DTR and have no time records, so they are deducted as absences. Encode the times or mark the day if they should be paid.`,
    });
  }

  const systemValues = {
    monthlyRate: basis.monthlyRate,
    workingDaysPerMonth,
    baseSalary: systemBaseSalary,
    lateMinutes: shortfallMinutes,
    lateDeduction: latePeso,
    absentDays,
    absenceDeduction: absencePeso,
    premium: rules.premiumEnabled ? safeNum(premiumAmount) : 0,
    otherDeductions: null, // filled from configured deduction rules below
    taxAmount: null, // derived
  };

  const result = finalizePayroll({
    base,
    basis,
    rules,
    tk,
    salary,
    deductionRules,
    systemValues,
    cutoffUnits,
    paidWorkingDays,
    countedDays,
    requiredMinutes,
    totalDeductionMinutes,
    exceptions,
    days,
  });

  return overrides && overrides.length
    ? applyPayrollOverrides(result, overrides, {
        basis,
        rules,
        tk,
        salary,
        deductionRules,
        base,
        cutoffUnits,
        paidWorkingDays,
        countedDays,
        requiredMinutes,
        totalDeductionMinutes,
        days,
      })
    : result;
}

/**
 * Turn a set of (system or overridden) input values into the final payroll
 * money model. This is the only place the money pipeline is expressed.
 *
 *   baseSalary                                             (SUMMARY!D)
 * + premium                                                (PREMIUM!N)
 * = grossPay
 * − lateDeduction        = minuteRate x lateMinutes         (SUMMARY!G)
 * − absenceDeduction     = dailyRate  x absentDays          (SUMMARY!H)
 * = netBeforeStatutory                                      (SUMMARY!J)
 * − tax                  = netBeforeStatutory x rate        (SUMMARY!K)
 * − otherDeductions      (configured / HR-entered)          (SUMMARY!L constants)
 * = netPay
 */
function finalizePayroll({
  base,
  basis,
  rules,
  tk,
  salary,
  deductionRules,
  systemValues,
  cutoffUnits,
  paidWorkingDays,
  countedDays,
  requiredMinutes,
  totalDeductionMinutes,
  exceptions,
  days,
  overrideMap = null,
}) {
  const has = (k) => overrideMap && overrideMap[k] !== undefined && overrideMap[k] !== null;
  const val = (k) => (has(k) ? Number(overrideMap[k]) : systemValues[k]);

  const monthlyRate = safeNum(val("monthlyRate"));
  const workingDaysPerMonth = Math.max(1, safeNum(val("workingDaysPerMonth")));
  const requiredHoursPerDay = Number(tk.requiredHoursPerDay) || 1;

  // Recompute the rate ladder whenever the monthly rate or the working-day
  // divisor is overridden, so all dependent figures stay internally consistent.
  const dailyRate = monthlyRate / workingDaysPerMonth;
  const hourlyRate = dailyRate / requiredHoursPerDay;
  const minuteRate = hourlyRate / 60;

  const rateChanged =
    has("monthlyRate") || has("workingDaysPerMonth");

  // Cut-off salary
  let baseSalary;
  if (has("baseSalary")) {
    baseSalary = safeNum(overrideMap.baseSalary);
  } else if (rateChanged) {
    baseSalary =
      rules.salaryComputationMethod === "proportional-days"
        ? dailyRate * paidWorkingDays
        : (monthlyRate / basis.cutoffsPerMonth) * cutoffUnits.units;
  } else {
    baseSalary = safeNum(systemValues.baseSalary);
  }

  // Late / undertime
  const lateMinutes = Math.max(0, safeNum(val("lateMinutes")));
  let lateDeduction;
  if (has("lateDeduction")) lateDeduction = safeNum(overrideMap.lateDeduction);
  else if (has("lateMinutes") || rateChanged) lateDeduction = minuteRate * lateMinutes;
  else lateDeduction = safeNum(systemValues.lateDeduction);

  // Absence
  const absentDays = Math.max(0, safeNum(val("absentDays")));
  let absenceDeduction;
  if (has("absenceDeduction")) absenceDeduction = safeNum(overrideMap.absenceDeduction);
  else if (has("absentDays") || rateChanged) absenceDeduction = dailyRate * absentDays;
  else absenceDeduction = safeNum(systemValues.absenceDeduction);

  const attendanceDeduction = lateDeduction + absenceDeduction;

  // Premium (PREMIUM!N — a separate earning, taxed at the same rate when taxable)
  const premium = Math.max(0, safeNum(val("premium")));

  // Configured deductions (SSS / Pag-IBIG / PhilHealth / employee-specific).
  // Percentage rules apply to the cut-off salary, matching how HR quotes them.
  const deductions = (deductionRules || []).map((r) => {
    const method = r.method === "percentage" ? "percentage" : "fixed";
    const applied =
      method === "percentage"
        ? baseSalary * ((Number(r.percentage) || 0) / 100)
        : Number(r.amount) || 0;
    return {
      name: r.name,
      category: r.category || "Other",
      method,
      rate: method === "percentage" ? Number(r.percentage) || 0 : Number(r.amount) || 0,
      appliedAmount: money(applied),
      // Which cut-off this deduction is collected on. The controller has already
      // filtered out deductions that do not apply to this range; this is carried
      // through so the breakdown and the payslip can show WHY it appears.
      cutoffApplication: r.cutoffApplication || "every",
      source: r.source || "system",
    };
  });
  const configuredTotal = deductions.reduce((s, x) => s + x.appliedAmount, 0);
  const otherDeductions = has("otherDeductions")
    ? Math.max(0, safeNum(overrideMap.otherDeductions))
    : configuredTotal;

  // Gross + taxable base
  const grossPay = baseSalary + premium;
  const taxablePremium = rules.premiumTaxable ? premium : 0;
  const netBeforeStatutory = baseSalary - attendanceDeduction; // SUMMARY!J
  const taxableIncome =
    rules.taxBase === "gross"
      ? baseSalary + taxablePremium
      : netBeforeStatutory + taxablePremium;

  const annualRate = monthlyRate * (Number(rules.annualSalaryMultiplier) || 12);
  const thresholdExempt =
    Number(rules.taxExemptAnnualBelow) > 0 && annualRate < Number(rules.taxExemptAnnualBelow);
  const employeeExempt = Boolean(salary?.taxExempt);
  const taxExempt = !rules.taxEnabled || thresholdExempt || employeeExempt;
  const taxRatePercent = taxExempt ? 0 : Number(rules.taxRatePercent) || 0;

  let taxAmount;
  if (has("taxAmount")) taxAmount = Math.max(0, safeNum(overrideMap.taxAmount));
  else taxAmount = Math.max(0, taxableIncome) * (taxRatePercent / 100);

  const totalDeductions = attendanceDeduction + taxAmount + otherDeductions;
  const computedNetPay = grossPay - totalDeductions;

  // ── The final total ───────────────────────────────────────────────────────
  // Every override above is an INPUT: the pipeline re-runs and the arithmetic
  // still reconciles. This one replaces the ANSWER, so once it is used
  // `grossPay - totalDeductions` no longer equals `netPay`. Rather than leave
  // that gap for someone to trip over in a reconciliation, the difference is
  // carried out as `netPayAdjustment` and flagged as an exception, so the
  // breakdown, the payslip and the export can all say the total was set by hand
  // and by how much it moved.
  const netPay = has("netPay") ? safeNum(overrideMap.netPay) : computedNetPay;
  const netPayAdjustment = netPay - computedNetPay;

  if (has("netPay") && netPayAdjustment !== 0) {
    exceptions.push({
      code: "FINAL_TOTAL_OVERRIDDEN",
      severity: "warning",
      message: `${base.name || base.empId}: the final total was set by hand to ${money(netPay)}, ${netPayAdjustment > 0 ? "above" : "below"} the computed ${money(computedNetPay)} by ${money(Math.abs(netPayAdjustment))}. Gross less deductions no longer equals net for this row.`,
    });
  }

  if (netPay < 0) {
    exceptions.push({
      code: "NEGATIVE_NET_PAY",
      severity: "error",
      message: `${base.name || base.empId}: deductions (${money(totalDeductions)}) exceed gross pay (${money(grossPay)}). Review the deductions or overrides before releasing this payroll.`,
    });
  }

  const totalRequired = requiredMinutes * countedDays;
  const factor = totalRequired > 0 ? Math.max(0, (totalRequired - totalDeductionMinutes) / totalRequired) : 1;
  const earnedGross = baseSalary - attendanceDeduction;

  return {
    ...base,
    disabled: false,
    status: paidWorkingDays === 0 ? "no-attendance" : "ready",
    computationStatus: paidWorkingDays === 0 ? "no-attendance" : "ready",
    reason: null,
    exceptions,

    // Rates
    monthlyRate: money(monthlyRate),
    monthlyRateSource: basis.source,
    annualRate: money(annualRate),
    workingDaysPerMonth,
    dailyRate: money(dailyRate),
    hourlyRate: money(hourlyRate),
    minuteRate: Math.round(minuteRate * 10000) / 10000,

    // Earnings
    baseSalary: money(baseSalary),
    // Backward-compatible aliases consumed by the existing UI / export.
    grossCutOffPay: money(baseSalary),
    cutoffBaseSalary: money(baseSalary),
    premium: money(premium),
    grossPay: money(grossPay),

    // Attendance money
    lateMinutes: Math.round(lateMinutes),
    absentDays,
    lateDeduction: money(lateDeduction),
    lateUndertimeDeduction: money(lateDeduction), // legacy alias
    absenceDeduction: money(absenceDeduction),
    attendanceDeduction: money(attendanceDeduction),
    factor: Math.round(factor * 100000) / 100000,
    earnedGross: money(earnedGross),
    grossCutoffSalary: money(earnedGross),
    totalRateForPeriod: money(earnedGross),
    netBeforeStatutory: money(netBeforeStatutory),

    // Statutory / other
    taxExempt,
    taxExemptReason: employeeExempt
      ? "Employee holds a tax-exemption certificate"
      : thresholdExempt
      ? `Annual salary below the ${money(rules.taxExemptAnnualBelow)} exemption threshold`
      : !rules.taxEnabled
      ? "Tax is disabled in Payroll Settings"
      : null,
    taxRatePercent,
    taxableIncome: money(Math.max(0, taxableIncome)),
    taxAmount: money(taxAmount),
    deductions,
    totalConfiguredDeductions: money(configuredTotal),
    otherDeductions: money(otherDeductions),
    totalDeductions: money(totalDeductions),
    netPay: money(netPay),
    netCutoffSalary: money(netPay),
    // What the pipeline arrived at before any final-total override, and the gap
    // the override opened. `netPayAdjustment` is 0 on every ordinary row, so a
    // non-zero value is the single thing to look for when gross less deductions
    // does not tie out to net.
    computedNetPay: money(computedNetPay),
    netPayAdjustment: money(netPayAdjustment),
    // `has()` yields null (not false) when there is no override map at all, and
    // this one leaves the engine as API output, so it is coerced here.
    finalTotalOverridden: Boolean(has("netPay")),

    overrides: [],
    hasOverrides: false,
    remarks:
      paidWorkingDays === 0
        ? "No paid working days in the selected range (all rest days)."
        : "",
    days,
  };
}

/**
 * Layer HR overrides on top of a system-computed payroll result.
 *
 * Overrides never destroy the system figure: every touched field is reported as
 * { field, systemValue, overrideValue, finalValue, difference, reason, changedBy,
 *   changedAt } and the whole money pipeline is re-run from the overridden
 * inputs so downstream totals (tax, net pay) stay consistent.
 *
 * @param {object} systemResult - the result of `finalizePayroll`
 * @param {Array<{field:string, value:number, reason?:string, changedBy?:string,
 *                changedByName?:string, changedAt?:Date}>} overrides
 * @param {object} ctx - the same inputs `finalizePayroll` was called with
 */
export function applyPayrollOverrides(systemResult, overrides, ctx) {
  if (!Array.isArray(overrides) || !overrides.length) return systemResult;
  if (systemResult.disabled) return systemResult;

  const accepted = [];
  const overrideMap = {};
  for (const o of overrides) {
    const field = o?.field;
    if (!field || !OVERRIDABLE_FIELDS[field]) continue;
    const num = Number(o.value);
    if (!Number.isFinite(num)) continue;
    const spec = OVERRIDABLE_FIELDS[field];
    if (spec.min !== undefined && num < spec.min) continue;
    if (spec.max !== undefined && num > spec.max) continue;
    overrideMap[field] = num;
    accepted.push({ ...o, field, value: num });
  }
  if (!accepted.length) return systemResult;

  const systemValues = {
    monthlyRate: systemResult.monthlyRate,
    workingDaysPerMonth: systemResult.workingDaysPerMonth,
    baseSalary: systemResult.baseSalary,
    lateMinutes: systemResult.lateMinutes,
    lateDeduction: systemResult.lateDeduction,
    absentDays: systemResult.absentDays,
    absenceDeduction: systemResult.absenceDeduction,
    premium: systemResult.premium,
    otherDeductions: systemResult.otherDeductions,
    taxAmount: systemResult.taxAmount,
    // The machine's own final total, so the audit trail can show what the
    // override moved away from.
    netPay: systemResult.netPay,
  };

  const finalResult = finalizePayroll({
    base: ctx.base,
    basis: ctx.basis,
    rules: ctx.rules,
    tk: ctx.tk,
    salary: ctx.salary,
    deductionRules: ctx.deductionRules,
    systemValues,
    cutoffUnits: ctx.cutoffUnits,
    paidWorkingDays: ctx.paidWorkingDays,
    countedDays: ctx.countedDays,
    requiredMinutes: ctx.requiredMinutes,
    totalDeductionMinutes: ctx.totalDeductionMinutes,
    exceptions: [...(systemResult.exceptions || [])],
    days: ctx.days,
    overrideMap,
  });

  const trail = accepted.map((o) => {
    const systemValue = safeNum(systemValues[o.field]);
    const finalValue = safeNum(finalResult[o.field] ?? o.value);
    return {
      field: o.field,
      label: OVERRIDABLE_FIELDS[o.field].label,
      kind: OVERRIDABLE_FIELDS[o.field].kind,
      systemValue: money(systemValue),
      overrideValue: money(o.value),
      finalValue: money(finalValue),
      difference: money(finalValue - systemValue),
      reason: o.reason || "",
      changedBy: o.changedBy || null,
      changedByName: o.changedByName || "",
      changedAt: o.changedAt || new Date(),
    };
  });

  return {
    ...finalResult,
    overrides: trail,
    hasOverrides: true,
    // Keep the untouched machine result addressable so HR (and the override
    // report) can always show System vs Override vs Final.
    systemComputed: {
      baseSalary: systemResult.baseSalary,
      premium: systemResult.premium,
      grossPay: systemResult.grossPay,
      lateMinutes: systemResult.lateMinutes,
      lateDeduction: systemResult.lateDeduction,
      absentDays: systemResult.absentDays,
      absenceDeduction: systemResult.absenceDeduction,
      otherDeductions: systemResult.otherDeductions,
      taxAmount: systemResult.taxAmount,
      totalDeductions: systemResult.totalDeductions,
      netPay: systemResult.netPay,
    },
  };
}

/**
 * Salary-equivalence rules from the workbook's Fund 101 / ERF / PER SECTION
 * sheets. Kept in the engine so the salary-table report and the payroll module
 * share one implementation.
 *
 * @param {{currentSalary:number, proposedSalary:number}} input
 * @param {object} rules resolved payroll settings
 */
export function computeSalaryEquivalence({ currentSalary, proposedSalary }, rules) {
  const r = rules || DEFAULT_PAYROLL;
  const mult = Number(r.annualSalaryMultiplier) || 12;
  const cur = Number(currentSalary) || 0;
  const prop = Number(proposedSalary) || 0;

  const hasProposed = Number.isFinite(Number(proposedSalary)) && Number(proposedSalary) > 0;
  let equivalent;
  if (r.salaryEquivalenceRule === "current") equivalent = cur;
  else if (r.salaryEquivalenceRule === "proposed") equivalent = hasProposed ? prop : cur;
  else equivalent = Math.max(cur, prop); // Fund 101!L = MAX(current, proposed)

  return {
    currentSalary: money(cur),
    currentAnnualSalary: money(cur * mult),
    proposedSalary: hasProposed ? money(prop) : null,
    proposedAnnualSalary: hasProposed ? money(prop * mult) : null,
    // Fund 101!J = current annual − proposed annual
    annualDifference: money(cur * mult - prop * mult),
    // Fund 101!K = IF(current > proposed, "current", "proposed")
    higherValue: cur > prop ? "current" : "proposed",
    equivalentSalary: money(equivalent),
    equivalentAnnualSalary: money(equivalent * mult),
    // Rows 26/30 of the ERF sheet have no proposed salary, which silently turns
    // the annual difference into the full annual salary. Flag instead of hiding.
    dataGap: hasProposed ? null : "No salary-table (proposed) rate encoded — annual difference is not meaningful.",
  };
}

/**
 * Premium accrual (PREMIUM sheet): rate% of everything already paid out inside
 * the premium period.
 *
 * @param {number[]} paidCutoffAmounts amounts released in the premium period
 * @param {object} rules resolved payroll settings
 */
export function computePremiumAccrual(paidCutoffAmounts, rules) {
  const r = rules || DEFAULT_PAYROLL;
  const total = (paidCutoffAmounts || []).reduce((s, n) => s + (Number(n) || 0), 0);
  const premium = total * ((Number(r.premiumRatePercent) || 0) / 100);
  const rate = r.premiumTaxable ? (Number(r.taxRatePercent) || 0) / 100 : 0;
  const tax = premium * rate;
  return {
    accumulatedPay: money(total),
    ratePercent: Number(r.premiumRatePercent) || 0,
    premium: money(premium),
    tax: money(tax),
    premiumAfterTax: money(premium - tax),
    cutoffCount: (paidCutoffAmounts || []).length,
  };
}
