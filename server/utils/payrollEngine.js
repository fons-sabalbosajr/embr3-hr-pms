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
 * @param {object|null} salary  EmployeeSalary doc
 * @param {object} tk           resolved timekeeping settings
 * @returns {{monthlyRate:number, grossCutOffPay:number, dailyRate:number,
 *            hourlyRate:number, cutoffsPerMonth:number, workingDaysPerMonth:number,
 *            source:string}|null}
 */
export function resolveCutoffBasis(salary, tk) {
  const info = resolveMonthlyRate(salary);
  if (!info) return null;

  const monthlyRate = info.rate; // stored basis is MONTHLY (see contract above)
  const cutoffsPerMonth = resolveCutoffsPerMonth(tk); // e.g. 2 for semi-monthly
  const workingDaysPerMonth = Number(tk.workingDaysPerMonth) || 22;
  const requiredHoursPerDay = Number(tk.requiredHoursPerDay) || 1;

  // Per-cut-off gross = monthly / cut-offs-per-month. ONE division only.
  const grossCutOffPay = monthlyRate / cutoffsPerMonth;
  const dailyRate = monthlyRate / workingDaysPerMonth;
  const hourlyRate = dailyRate / requiredHoursPerDay;

  return {
    monthlyRate,
    grossCutOffPay,
    dailyRate,
    hourlyRate,
    cutoffsPerMonth,
    workingDaysPerMonth,
    source: info.source,
  };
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
  // Working days the employee is paid for WITHOUT an attendance requirement
  // (excused holidays/training/suspension that fall on a working day). These are
  // paid in full and are NOT subject to the attendance factor.
  let paidExcusedDays = 0;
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
      // Rest days are never creditable or deductible, even if stray biometric
      // punches exist that day — zero them so the per-day export/breakdown
      // stays consistent with "Rest day" being excluded from rendered-time
      // computation (matches the `absent` branch's `rendered = 0` pattern below).
      rendered = 0;
      deduction = 0;
      remarks = "Rest day";
    } else if (day.presentPunches === 0) {
      type = "absent";
      rendered = 0; // no attendance → no creditable rendered minutes
      remarks = "No biometric record";
    } else if (day.incomplete) {
      type = "incomplete";
      // When incomplete punches count as a full-day absence, nothing is credited.
      if (tk.incompletePunchAsAbsent) rendered = 0;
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
    } else if (excused && isWorkingDay) {
      // Excused day on a working day (holiday/training/suspension) — full pay,
      // no attendance requirement.
      paidExcusedDays += 1;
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
      deductionAmount: 0, // peso value, filled once the daily rate is known
      presentPunches: day.presentPunches,
      incomplete: day.incomplete,
      // Match the aggregate's gating (line ~351): late minutes only count on
      // days that are actually counted toward pay, so a rest day never shows
      // a stray "late" figure in the per-day breakdown/export.
      lateMinutes: counted ? day.lateMinutes : 0,
    });
  }

  // Resolve all pay rates from the single source of truth. `basis` is null when
  // no usable monthly rate is encoded, which disables money computation below.
  const basis = resolveCutoffBasis(salary, tk);
  const salaryInfo = basis ? { rate: basis.monthlyRate, source: basis.source } : null;
  const cutoffsPerMonth = resolveCutoffsPerMonth(tk);
  const workingDaysPerMonth = Number(tk.workingDaysPerMonth) || 22;
  const taxRatePercent = Number(tk.taxRatePercent) || 0;

  const base = {
    employeeId: employee._id,
    empId: employee.empId,
    empNo: employee.empNo,
    name: employee.name,
    position: employee.position || "",
    designation: employee.designation || "",
    empType: employee.empType || "",
    division: employee.division || "",
    sectionOrUnit: employee.sectionOrUnit || "",
    // Payroll identifiers for the worksheet "Payroll IDs" column.
    tin: employee.tin || "",
    sss: employee.sss || "",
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

  // ── Money model (range-agnostic, daily-proportional + attendance factor) ──
  // Rates come from `resolveCutoffBasis` (stored salary is MONTHLY). Gross pay is
  // proportional to the actual working days in the SELECTED range, so the result
  // is correct whether the range is one cut-off, a full month, or a custom span:
  //   • one semi-monthly cut-off (~11 working days) ≈ monthlyRate / 2
  //   • a full month (~22 working days)             = monthlyRate
  // This replaces the previous fixed monthlyRate / cutoffsPerMonth, which
  // under-paid full-month ranges (paid only half) and mis-scaled custom ranges.
  const monthlyRate = basis.monthlyRate;
  const dailyRate = basis.dailyRate;
  const hourlyRate = basis.hourlyRate;

  // Days the employee is due pay for = attendance days + excused-but-paid days.
  const paidWorkingDays = countedDays + paidExcusedDays;
  const grossForRange = dailyRate * paidWorkingDays;

  const totalRequired = requiredMinutes * countedDays;
  // Attendance factor applies ONLY to the counted (attendance-required) days.
  const factor = totalRequired > 0 ? (totalRequired - totalDeductionMinutes) / totalRequired : 1;
  const safeFactor = Math.max(0, factor);

  // Per-day peso deduction = dailyRate × (dayDeductionMinutes / requiredMinutes).
  // Summed across counted days this equals the total attendanceDeduction, so the
  // daily column stays consistent with the Net Pay Breakdown and payroll totals.
  let absencePesoRaw = 0; // peso lost to full-day absences/incomplete days
  if (requiredMinutes > 0) {
    for (const dd of days) {
      dd.deductionAmount = dd.counted
        ? money(dailyRate * (dd.deductionMinutes / requiredMinutes))
        : 0;
      if (dd.counted && (dd.type === "absent" || dd.type === "incomplete")) {
        absencePesoRaw += dailyRate * (dd.deductionMinutes / requiredMinutes);
      }
    }
  }
  // ── Single payroll pipeline ──────────────────────────────────────────────
  // Every surface (Payroll Summary, Daily Breakdown, Net Pay Breakdown and the
  // Excel export) consumes this exact result. Business-critical formulas:
  //   grossPay            = full pay due for the working days in the range
  //   attendanceDeduction = peso lost to absence / late / undertime
  //   taxAmount           = grossPay × taxRate   (tax on the PERIOD GROSS)
  //   configured          = SSS / PhilHealth / other configured deductions
  //   totalDeductions     = attendanceDeduction + taxAmount + configured
  //   netPay              = grossPay − totalDeductions   (tax NOT subtracted twice)
  // Example: gross ₱20,000, no late/absent, 3% tax → tax ₱600, net ₱19,400.
  const grossPay = grossForRange;
  // Excused working days are paid in full; counted days are scaled by attendance.
  const earnedGross = dailyRate * (paidExcusedDays + countedDays * safeFactor);
  const attendanceDeduction = money(grossPay - earnedGross);
  const taxAmount = money(grossPay * (taxRatePercent / 100));

  // Split the attendance deduction into absence vs late/undertime peso so the
  // Payroll worksheet can show "Absents" and "Late" columns that still sum back
  // to the single attendanceDeduction figure (no double counting).
  const absenceDeduction = money(absencePesoRaw);
  const lateUndertimeDeduction = money(attendanceDeduction - absenceDeduction);

  // Configured deductions (SSS, PhilHealth, etc.) applied against the period gross.
  const deductions = deductionRules.map((r) => {
    const method = r.method === "percentage" ? "percentage" : "fixed";
    const applied =
      method === "percentage"
        ? grossPay * ((Number(r.percentage) || 0) / 100)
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
  const totalConfiguredDeductions = money(deductions.reduce((s, x) => s + x.appliedAmount, 0));
  const totalDeductions = money(attendanceDeduction + taxAmount + totalConfiguredDeductions);
  const netPay = money(grossPay - totalDeductions);

  // "Ready" whenever the employee is due any pay in the range (attendance days
  // OR excused-but-paid days like a whole-cut-off holiday).
  const noPay = paidWorkingDays === 0;

  return {
    ...base,
    paidWorkingDays,
    disabled: false,
    status: noPay ? "no-attendance" : "ready",
    reason: null,
    monthlyRate: money(monthlyRate),
    monthlyRateSource: salaryInfo.source,
    dailyRate: money(dailyRate),
    hourlyRate: money(hourlyRate),
    grossCutOffPay: money(grossForRange),
    // Backward-compatible aliases used by existing UI
    cutoffBaseSalary: money(grossForRange),
    factor: Math.round(safeFactor * 100000) / 100000,
    earnedGross: money(earnedGross),
    grossCutoffSalary: money(earnedGross),
    // Total pay for the period after absence/late/undertime (before tax & configured).
    totalRateForPeriod: money(earnedGross),
    attendanceDeduction: money(attendanceDeduction),
    absenceDeduction,
    lateUndertimeDeduction,
    taxAmount: money(taxAmount),
    deductions,
    totalConfiguredDeductions: money(totalConfiguredDeductions),
    totalDeductions: money(totalDeductions),
    netPay: money(netPay),
    netCutoffSalary: money(netPay),
    remarks: noPay
      ? "No paid working days in the selected range (all rest days)."
      : "",
  };
}
