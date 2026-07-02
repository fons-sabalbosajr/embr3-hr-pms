import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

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
  holidayHandling: "excused",
  trainingHandling: "excused",
  suspensionHandling: "excused",
  wfhHandling: "rendered",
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
  return merged;
}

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

/**
 * Compute rendered / deduction minutes for a single day given resolved punches.
 * Replicates the workbook logic (feature/PAYROLL.xlsx, Sheet1) generalized to
 * configurable flexi-window / lunch / required-hours settings.
 *
 * @param {{timeIn:Date|null, breakOut:Date|null, breakIn:Date|null, timeOut:Date|null}} punches
 * @param {object} tk - resolved timekeeping settings
 * @returns {{renderedMinutes:number, deductionMinutes:number, presentPunches:number,
 *            incomplete:boolean, lateMinutes:number, undertimeMinutes:number,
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

  // Best-effort rendered minutes (used for display + when the day is complete).
  // Morning session: from window/arrival start up to lunch start.
  const morningStart = Math.max(timeInMin ?? windowStart, windowStart);
  const morningEnd = Math.min(breakOutMin ?? lunchStart, lunchStart);
  const morning = Math.max(0, morningEnd - morningStart);
  // Afternoon session: from lunch end up to window/departure end.
  const afternoonStart = Math.max(breakInMin ?? lunchEnd, lunchEnd);
  const afternoonEnd = Math.min(timeOutMin ?? windowEnd, windowEnd);
  const afternoon = Math.max(0, afternoonEnd - afternoonStart);
  const renderedMinutes = morning + afternoon;

  const incomplete = presentPunches < 4;

  let deductionMinutes;
  if (presentPunches === 0) {
    deductionMinutes = requiredMinutes; // absent
  } else if (incomplete && tk.incompletePunchAsAbsent) {
    deductionMinutes = requiredMinutes; // incomplete counted as full-day deduction
  } else {
    deductionMinutes = Math.max(0, requiredMinutes - renderedMinutes);
  }

  // Diagnostic breakdown
  const lateMinutes =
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
    lateMinutes,
    undertimeMinutes,
    overtimeMinutes,
    timeInMin,
    timeOutMin,
  };
}

/**
 * Resolve the applicable monthly salary rate for an employee's salary record.
 * @returns {{rate:number, source:string}|null} null when no usable rate exists.
 */
export function resolveMonthlyRate(salary) {
  if (!salary) return null;
  const type = salary.salaryType;
  const basic = Number(salary.basicSalary) || 0;
  const perMonth = Number(salary.ratePerMonth) || 0;

  if (type === "Regular" && basic > 0) return { rate: basic, source: "basicSalary" };
  if (type === "Contract of Service" && perMonth > 0)
    return { rate: perMonth, source: "ratePerMonth" };

  // Fallbacks when salaryType is missing but a figure exists
  if (basic > 0) return { rate: basic, source: "basicSalary" };
  if (perMonth > 0) return { rate: perMonth, source: "ratePerMonth" };
  return null;
}

/** Round to 2 decimals. */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmtTime = (date) =>
  date ? dayjs(date).tz(LOCAL_TZ).format("h:mm A") : "";

/**
 * Compute a full payroll result for one employee across a cut-off range.
 *
 * @param {object} params
 * @param {object} params.employee - employee doc (empId, name, position, division, sectionOrUnit)
 * @param {Map<string, object>} params.punchesByDate - dateKey(YYYY-MM-DD) -> resolved punches
 * @param {object|null} params.salary - EmployeeSalary doc
 * @param {Set<string>} params.holidayDates - YYYY-MM-DD strings that are holidays
 * @param {Set<string>} params.trainingDates - YYYY-MM-DD strings the employee was in training
 * @param {object} params.tk - resolved timekeeping settings
 * @param {{start:Date|string, end:Date|string}} params.cutoff
 */
export function computeEmployeePayroll({
  employee,
  punchesByDate,
  salary,
  specialByDate,
  tk,
  cutoff,
  deductionRules = [],
}) {
  const requiredMinutes = Math.round((Number(tk.requiredHoursPerDay) || 0) * 60);
  const workingDaySet = new Set(tk.workingDays);
  const special = specialByDate instanceof Map ? specialByDate : new Map();

  const start = dayjs(cutoff.start).tz(LOCAL_TZ).startOf("day");
  const end = dayjs(cutoff.end).tz(LOCAL_TZ).endOf("day");

  const days = [];
  let countedDays = 0;
  let totalRenderedMinutes = 0;
  let totalDeductionMinutes = 0;
  let lateMinutes = 0;
  let undertimeMinutes = 0;
  let overtimeMinutes = 0;
  let absentDays = 0;
  let incompleteDays = 0;
  let holidayDays = 0;
  let trainingDays = 0;
  let suspensionDays = 0;
  let wfhDays = 0;
  let restDays = 0;

  for (let d = start; d.isBefore(end) || d.isSame(end, "day"); d = d.add(1, "day")) {
    const dateKey = d.format("YYYY-MM-DD");
    const isWorkingDay = workingDaySet.has(d.day());
    const sp = special.get(dateKey) || null;

    const punches = punchesByDate.get(dateKey) || {
      timeIn: null,
      breakOut: null,
      breakIn: null,
      timeOut: null,
    };
    const day = computeDay(punches, tk);

    // ── Classify the day type + payroll treatment ──
    let type;
    let excused = false;
    let counted = isWorkingDay;
    let deduction = day.deductionMinutes;
    let rendered = day.renderedMinutes;
    let label = sp?.label || "";
    let detail = sp?.detail || "";
    let remarks = "";

    if (sp?.type === "suspension") {
      type = "suspension";
      suspensionDays += 1;
      if (tk.suspensionHandling === "excused") {
        excused = true; counted = false; deduction = 0;
        remarks = "Suspension of work — excused";
      } else remarks = "Suspension day — deducted per settings";
    } else if (sp?.type === "nationalHoliday" || sp?.type === "localHoliday") {
      type = sp.type;
      holidayDays += 1;
      if (tk.holidayHandling === "excused") {
        excused = true; counted = false; deduction = 0;
        remarks = `${sp.type === "nationalHoliday" ? "National" : "Local"} holiday — excused`;
      } else remarks = "Holiday — deducted per settings";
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
      remarks = "Rest day";
    } else if (day.presentPunches === 0) {
      type = "absent";
      remarks = "No biometric record";
    } else if (day.incomplete) {
      type = "incomplete";
      remarks = "Incomplete DTR punches";
    } else {
      type = "regular";
    }

    if (counted) {
      countedDays += 1;
      totalDeductionMinutes += deduction;
      totalRenderedMinutes += rendered;
      lateMinutes += day.lateMinutes;
      undertimeMinutes += day.undertimeMinutes;
      overtimeMinutes += day.overtimeMinutes;
      if (type === "absent") absentDays += 1;
      else if (type === "incomplete") incompleteDays += 1;
    }

    days.push({
      date: dateKey,
      weekday: d.format("dddd"),
      weekdayShort: d.format("ddd"),
      type,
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
      presentPunches: day.presentPunches,
      incomplete: day.incomplete,
      lateMinutes: day.lateMinutes,
    });
  }

  const salaryInfo = resolveMonthlyRate(salary);
  const cutoffsPerMonth = resolveCutoffsPerMonth(tk);
  const workingDaysPerMonth = Number(tk.workingDaysPerMonth) || 22;
  const taxRatePercent = Number(tk.taxRatePercent) || 0;

  const base = {
    employeeId: employee._id,
    empId: employee.empId,
    empNo: employee.empNo,
    name: employee.name,
    position: employee.position || "",
    division: employee.division || "",
    sectionOrUnit: employee.sectionOrUnit || "",
    salaryType: salary?.salaryType || null,
    numWorkingDays: countedDays,
    workingDaysPerMonth,
    cutoffsPerMonth,
    requiredMinutesPerDay: requiredMinutes,
    requiredMinutesTotal: requiredMinutes * countedDays,
    totalRenderedMinutes,
    totalDeductionMinutes,
    lateMinutes,
    undertimeMinutes,
    overtimeMinutes,
    absentDays,
    incompleteDays,
    holidayDays,
    trainingDays,
    suspensionDays,
    wfhDays,
    restDays,
    taxRatePercent,
    days,
  };

  // When no monthly rate is encoded, computation is disabled.
  if (!salaryInfo) {
    return {
      ...base,
      disabled: true,
      status: "disabled",
      reason: "Monthly rate is not encoded. Payroll computation is disabled.",
      monthlyRate: null,
      dailyRate: null,
      hourlyRate: null,
      grossCutOffPay: null,
      cutoffBaseSalary: null,
      factor: null,
      earnedGross: null,
      grossCutoffSalary: null,
      attendanceDeduction: null,
      taxAmount: null,
      deductions: [],
      totalConfiguredDeductions: 0,
      totalDeductions: null,
      netPay: null,
      netCutoffSalary: null,
      remarks: "Encode the employee's monthly rate in the Salary module to enable payroll.",
    };
  }

  // ── Money model (Excel-consistent attendance factor + configurable deductions) ──
  const monthlyRate = salaryInfo.rate;
  const dailyRate = monthlyRate / workingDaysPerMonth;
  const hourlyRate = dailyRate / (Number(tk.requiredHoursPerDay) || 1);
  const grossCutOffPay = monthlyRate / cutoffsPerMonth;

  const totalRequired = requiredMinutes * countedDays;
  // When every day in the cut-off is excused (e.g., whole-cutoff holiday), pay in full.
  const factor = totalRequired > 0 ? (totalRequired - totalDeductionMinutes) / totalRequired : 1;
  const safeFactor = Math.max(0, factor);
  const earnedGross = safeFactor * grossCutOffPay;
  const attendanceDeduction = grossCutOffPay - earnedGross; // peso lost to late/undertime/absence
  const taxAmount = earnedGross * (taxRatePercent / 100);

  // Configured deductions (SSS, PhilHealth, etc.) applied against the gross cut-off pay.
  const deductions = deductionRules.map((r) => {
    const method = r.method === "percentage" ? "percentage" : "fixed";
    const applied =
      method === "percentage"
        ? grossCutOffPay * ((Number(r.percentage) || 0) / 100)
        : Number(r.amount) || 0;
    return {
      name: r.name,
      category: r.category || "Other",
      method,
      rate: method === "percentage" ? Number(r.percentage) || 0 : Number(r.amount) || 0,
      appliedAmount: money(applied),
      source: r.source || "system",
    };
  });
  const totalConfiguredDeductions = deductions.reduce((s, x) => s + x.appliedAmount, 0);
  const totalDeductions = attendanceDeduction + taxAmount + totalConfiguredDeductions;
  const netPay = earnedGross - taxAmount - totalConfiguredDeductions;

  return {
    ...base,
    disabled: false,
    status: countedDays === 0 ? "no-attendance" : "ready",
    reason: null,
    monthlyRate: money(monthlyRate),
    monthlyRateSource: salaryInfo.source,
    dailyRate: money(dailyRate),
    hourlyRate: money(hourlyRate),
    grossCutOffPay: money(grossCutOffPay),
    // Backward-compatible aliases used by existing UI
    cutoffBaseSalary: money(grossCutOffPay),
    factor: Math.round(safeFactor * 100000) / 100000,
    earnedGross: money(earnedGross),
    grossCutoffSalary: money(earnedGross),
    attendanceDeduction: money(attendanceDeduction),
    taxAmount: money(taxAmount),
    deductions,
    totalConfiguredDeductions: money(totalConfiguredDeductions),
    totalDeductions: money(totalDeductions),
    netPay: money(netPay),
    netCutoffSalary: money(netPay),
    remarks:
      countedDays === 0
        ? "No counted working days in this cut-off (all excused or rest days)."
        : "",
  };
}
