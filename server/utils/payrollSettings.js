/**
 * PAYROLL RULE CONFIGURATION
 * ==========================
 * Single source of truth for every *configurable* payroll rule extracted from
 * `feature/payroll computation.xlsx`. The workbook hard-codes values that HR
 * legitimately needs to change (7:00 / 12:00 / 13:00 / 19:00, the 10-hour day,
 * the 3% tax, the /2 cut-off split, the 20% premium); all of those live here as
 * settings instead of literals in the computation code.
 *
 * WORKBOOK -> RULE MAP (documented so the derivation is auditable)
 * ---------------------------------------------------------------
 * Sheet "DTR"
 *   Hours Rendered = MAX(0, MIN(out,19:00) - MAX(breakIn,13:00))
 *                  + MAX(0, MIN(breakOut,12:00) - MAX(in,7:00))
 *     -> timekeeping.flexiWindowStart / lunchStart / lunchEnd / flexiWindowEnd
 *   ABSENT                       -> 0 rendered, handled as a full-day absence
 *   RSO / CTO / HOLIDAY          -> TIME(10,0,0) rendered, no deduction
 *     -> timekeeping.requiredHoursPerDay + payroll.dayStatusHandling
 *   Deduction(min) = MAX(0, 600 - renderedMinutes); incomplete punches = 600
 *     -> timekeeping.incompletePunchAsAbsent
 *
 * Sheet "SUMMARY"
 *   D: Cutoff Salary  = C/2                    -> payroll.salaryComputationMethod
 *                                                 ("fixed-cutoff") + cutoffsPerMonth
 *   G: LATE           = C/10/60/E*F            -> monthly / (hours*60) / workingDays
 *                                                 * shortfallMinutes
 *   H: ABSENT         = C/E*absentDays         -> monthly / workingDays * absentDays
 *   I: DEDUCTION      = G+H
 *   J: Net Salary     = D-I
 *   K: Tax (3%)       = J*0.03                 -> payroll.taxRatePercent with
 *                                                 taxBase = "net-after-attendance"
 *   L: Net After Tax  = J-K
 *   Notes: "pag less than 250k per year ang salary - no tax (tax exemption
 *          certificate required)" -> payroll.taxExemptAnnualBelow (OFF by
 *          default: the certificate is a per-employee fact, see
 *          EmployeeSalary.taxExempt). The workbook itself still taxes every row
 *          at 3%, so the threshold is deliberately NOT auto-applied.
 *   Pay treatment table: Holiday/CTO/RSO/Suspension/Wellness = with pay,
 *          Absent = without pay -> payroll.dayStatusHandling
 *   Duty schedules: 7am-7pm = 10 hrs (compressed), 8am-5pm / 7am-4pm / 9am-6pm
 *          = 8 hrs (flexible) -> timekeeping.requiredHoursPerDay
 *
 * Sheet "PREMIUM"
 *   Premium  = SUM(cut-off amounts in the premium period) * 0.2
 *   With Tax = Premium - Premium*0.03
 *     -> payroll.premiumEnabled / premiumRatePercent / premiumTaxable
 *
 * Sheets "Fund 101" / "ERF" / "PER SECTION-101" / "FUND101 PER FUND SOURCE"
 *   Current Annual  = Current  * 12            -> payroll.annualSalaryMultiplier
 *   Proposed Annual = Proposed * 12
 *   Remarks         = IF(current > proposed, "2025", "2026")
 *   Equivalent      = MAX(current, proposed)   -> payroll.salaryEquivalenceRule
 *   2026 Salary     = Equivalent * 12
 *   Per-fund totals = SUMIFS by Fund
 *     -> salary-equivalence report (see payrollSalaryTable.js)
 *
 * KNOWN WORKBOOK INCONSISTENCIES (reproduced as rules, not as bugs)
 * ----------------------------------------------------------------
 * 1. SUMMARY!K mixes two meanings: row 3 stores the tax amount (J*0.03) while
 *    rows 4-8 store the net-after-tax (J-J*0.03). The rule implemented here is
 *    the row-3 form (K = tax amount), with net-after-tax derived.
 * 2. SUMMARY!L subtracts hand-typed constants (7050 / 750 / 1025) with no
 *    formula. Those are HR-entered "other deductions" (SSS / Pag-IBIG /
 *    PhilHealth are annotated "based on declared amount" / "no amount declared
 *    by HR"), so they are modelled as configured deductions + HR overrides, NOT
 *    as a computed rule.
 * 3. DTR!G3 tests COUNTA(B:E)<4 while DTR!G4:G11 test COUNTA(B:E)=0. The
 *    intended rule is the G3 form (an incomplete day is a full-day deduction);
 *    it is applied uniformly and gated by `incompletePunchAsAbsent`.
 * 4. Fund 101!K contains the literal text "charged to ERF" on some rows instead
 *    of the IF() formula, and rows 26/30 have a blank Proposed salary making
 *    Difference = full annual. Those rows are flagged as data gaps rather than
 *    reproduced.
 */

/** Configurable payroll rules. Stored under `Settings.payroll`. */
export const DEFAULT_PAYROLL = Object.freeze({
  // ── C. Salary ──────────────────────────────────────────────────────────────
  // "fixed-cutoff"      : SUMMARY!D — cut-off pay is monthlySalary / cutoffsPerMonth
  //                       regardless of how many working days the cut-off holds.
  // "proportional-days" : cut-off pay is dailyRate x working days in the range.
  salaryComputationMethod: "fixed-cutoff",
  // "configured"     : use timekeeping.workingDaysPerMonth for the daily rate.
  // "calendar-month" : count actual working weekdays in the covered month(s).
  workingDaysBasis: "configured",
  annualSalaryMultiplier: 12,
  // Fund 101!L / ERF — which salary wins when both a current and a proposed
  // (salary-table) rate exist.
  salaryEquivalenceRule: "higher", // "higher" | "current" | "proposed"

  // ── D. Attendance day statuses (SUMMARY "In consideration" table) ──────────
  // "paid"   : full daily credit, no deduction (Holiday / CTO / RSO / Suspension / Wellness)
  // "unpaid" : full-day deduction (Absent)
  dayStatusHandling: {
    absent: "unpaid",
    holiday: "paid",
    rso: "paid",
    cto: "paid",
    suspension: "paid",
    wellness: "paid",
    leave: "paid",
  },

  // ── E. Tax ────────────────────────────────────────────────────────────────
  taxEnabled: true,
  taxRatePercent: 3,
  // "net-after-attendance" : SUMMARY!K = (cut-off salary - attendance deductions) x rate
  // "gross"                : rate applied to the full period gross
  taxBase: "net-after-attendance",
  // Annual-salary ceiling below which tax is skipped automatically. 0 = OFF.
  // The workbook note requires a tax-exemption certificate, so the per-employee
  // EmployeeSalary.taxExempt flag is the intended mechanism.
  taxExemptAnnualBelow: 0,

  // ── F. Premium (PREMIUM sheet) ────────────────────────────────────────────
  premiumEnabled: false,
  premiumRatePercent: 20,
  premiumTaxable: true,
  // Which cut-off of the month the premium is released on.
  premiumCutoffAllocation: "second", // "first" | "second" | "any"

  // ── G. Overrides ──────────────────────────────────────────────────────────
  allowHrOverride: true,
  requireOverrideReason: true,
  requireOverrideApproval: false,
  // Whether HR may override the FINAL TOTAL (net pay) outright, rather than
  // only the inputs that produce it.
  //
  // Off by default, and deliberately separate from `allowHrOverride`. Every
  // other override feeds the pipeline and lets it recompute, so the arithmetic
  // still holds; this one replaces the answer, which means gross minus
  // deductions no longer equals net. That is sometimes exactly what a payroll
  // officer needs (a court-ordered figure, a correction carried from a prior
  // period), but it is not something to leave switched on by accident.
  allowFinalTotalOverride: false,

  // ── H. Report settings ────────────────────────────────────────────────────
  report: {
    organizationName: "Environmental Management Bureau",
    officeName: "Region III",
    headerNote: "",
    footerNote: "",
    preparedByLabel: "Prepared by",
    reviewedByLabel: "Reviewed by",
    approvedByLabel: "Approved by",
    preparedByName: "",
    reviewedByName: "",
    approvedByName: "",
    dateFormat: "MMMM D, YYYY",
    currencySymbol: "PHP ",
  },
});

/**
 * Free-text DTR day markers (DTRResolution.workStatus, DTR!B in the workbook)
 * mapped to canonical status tokens. Aliases are a data-normalisation concern
 * and stay in code; the *payroll treatment* of each token is configurable via
 * `dayStatusHandling`.
 */
export const DAY_STATUS_ALIASES = Object.freeze({
  absent: ["absent", "awol", "no record", "unauthorized absence"],
  holiday: ["holiday", "legal holiday", "special holiday", "special non-working"],
  rso: ["rso", "regional special order", "official business", "ob"],
  cto: ["cto", "offset", "compensatory time off", "offset - cto"],
  suspension: ["suspension", "work suspension", "suspension of work"],
  wellness: ["wellness", "wellness program", "wellness (cos)"],
  leave: ["leave", "vl", "sl", "vacation leave", "sick leave", "on leave"],
});

const ALIAS_LOOKUP = (() => {
  const m = new Map();
  for (const [token, aliases] of Object.entries(DAY_STATUS_ALIASES)) {
    for (const a of aliases) m.set(a, token);
  }
  return m;
})();

/**
 * Normalise a free-text DTR marker to a canonical status token.
 * @param {string} text
 * @returns {string|null} e.g. "absent" | "holiday" | "rso" | "cto" | null
 */
export function normalizeDayStatus(text) {
  if (!text) return null;
  const s = String(text).toLowerCase().replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (ALIAS_LOOKUP.has(s)) return ALIAS_LOOKUP.get(s);
  // Fall back to a contains-match so "RSO No. 123" / "Holiday - Independence"
  // still classify. Longest alias first so "vacation leave" beats "leave".
  const entries = [...ALIAS_LOOKUP.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [alias, token] of entries) {
    if (s.includes(alias)) return token;
  }
  return null;
}

/** Deep-merge stored payroll settings over the defaults. */
export function resolvePayrollSettings(settings) {
  const stored = (settings && settings.payroll) || {};
  const src = typeof stored.toObject === "function" ? stored.toObject() : stored;
  const out = {
    ...DEFAULT_PAYROLL,
    ...pickDefined(src, Object.keys(DEFAULT_PAYROLL)),
    dayStatusHandling: {
      ...DEFAULT_PAYROLL.dayStatusHandling,
      ...pickDefined(src.dayStatusHandling || {}, Object.keys(DEFAULT_PAYROLL.dayStatusHandling)),
    },
    report: {
      ...DEFAULT_PAYROLL.report,
      ...pickDefined(src.report || {}, Object.keys(DEFAULT_PAYROLL.report)),
    },
  };

  // Backward compatibility: the tax rate used to live on `timekeeping`. When a
  // payroll-level rate has not been stored yet, inherit the legacy value so
  // existing installations keep their configured rate.
  if (src.taxRatePercent === undefined || src.taxRatePercent === null) {
    const legacy = Number(settings?.timekeeping?.taxRatePercent);
    if (Number.isFinite(legacy)) out.taxRatePercent = legacy;
  }
  return out;
}

function pickDefined(src, keys) {
  const out = {};
  for (const k of keys) {
    const v = src?.[k];
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

/**
 * Payroll values HR is allowed to override, and how each override feeds the
 * recomputation. `derives` lists the fields whose *system* value is replaced
 * downstream when this field is overridden and they are not overridden too.
 */
export const OVERRIDABLE_FIELDS = Object.freeze({
  monthlyRate: { label: "Monthly Rate", kind: "money", min: 0 },
  workingDaysPerMonth: { label: "Working Days / Month", kind: "days", min: 1, max: 31 },
  baseSalary: { label: "Cut-off Salary", kind: "money", min: 0 },
  lateMinutes: { label: "Late / Undertime Minutes", kind: "minutes", min: 0 },
  lateDeduction: { label: "Late Deduction", kind: "money", min: 0 },
  absentDays: { label: "Absent Days", kind: "days", min: 0 },
  absenceDeduction: { label: "Absence Deduction", kind: "money", min: 0 },
  premium: { label: "Premium", kind: "money", min: 0 },
  otherDeductions: { label: "Other Deductions", kind: "money", min: 0 },
  taxAmount: { label: "Withholding Tax", kind: "money", min: 0 },
  // The final total. Unlike every field above — each of which is an INPUT the
  // pipeline recomputes from — this replaces the OUTPUT, so `grossPay -
  // totalDeductions` will no longer equal `netPay`. The gap is reported as
  // `netPayAdjustment` rather than left for someone to discover in a
  // reconciliation. `finalTotal` marks it for the extra settings gate in
  // `setPayrollOverride`; it is not accepted on `allowHrOverride` alone.
  netPay: {
    label: "Final Total (Net Pay)",
    kind: "money",
    min: 0,
    finalTotal: true,
  },
});

/** Payroll lifecycle. Values are ordered from earliest to final. */
export const PAYROLL_STATES = Object.freeze([
  "draft",
  "calculated",
  "under_review",
  "adjusted",
  "approved",
  "locked",
]);

/** Legacy status values that predate the lifecycle, kept readable. */
export const LEGACY_PAYROLL_STATES = Object.freeze(["finalized"]);

/** A locked record is immutable except by an explicit unlock. */
export const isLockedState = (s) => s === "locked";
/** Approved and locked records are protected from silent recalculation. */
export const isProtectedState = (s) => s === "approved" || s === "locked";

/**
 * Validate + coerce a `payroll` settings patch coming from the API.
 * @returns {{errors: string[], value: object}}
 */
export function validatePayrollSettings(input) {
  const errors = [];
  const out = {};
  const src = input || {};

  const num = (key, min, max) => {
    if (src[key] === undefined) return;
    const n = Number(src[key]);
    if (!Number.isFinite(n)) return errors.push(`payroll.${key} must be a number`);
    if (n < min || n > max) return errors.push(`payroll.${key} must be between ${min} and ${max}`);
    out[key] = n;
  };
  const bool = (key) => {
    if (src[key] === undefined) return;
    out[key] = Boolean(src[key]);
  };
  const oneOf = (key, allowed) => {
    if (src[key] === undefined) return;
    if (!allowed.includes(src[key])) {
      return errors.push(`payroll.${key} must be one of: ${allowed.join(", ")}`);
    }
    out[key] = src[key];
  };

  oneOf("salaryComputationMethod", ["fixed-cutoff", "proportional-days"]);
  oneOf("workingDaysBasis", ["configured", "calendar-month"]);
  num("annualSalaryMultiplier", 1, 24);
  oneOf("salaryEquivalenceRule", ["higher", "current", "proposed"]);

  if (src.dayStatusHandling !== undefined) {
    const dsh = {};
    for (const token of Object.keys(DEFAULT_PAYROLL.dayStatusHandling)) {
      const v = src.dayStatusHandling?.[token];
      if (v === undefined) continue;
      if (!["paid", "unpaid"].includes(v)) {
        errors.push(`payroll.dayStatusHandling.${token} must be "paid" or "unpaid"`);
        continue;
      }
      dsh[token] = v;
    }
    if (Object.keys(dsh).length) out.dayStatusHandling = dsh;
  }

  bool("taxEnabled");
  num("taxRatePercent", 0, 100);
  oneOf("taxBase", ["net-after-attendance", "gross"]);
  num("taxExemptAnnualBelow", 0, 100000000);

  bool("premiumEnabled");
  num("premiumRatePercent", 0, 100);
  bool("premiumTaxable");
  oneOf("premiumCutoffAllocation", ["first", "second", "any"]);

  bool("allowHrOverride");
  bool("requireOverrideReason");
  bool("requireOverrideApproval");
  bool("allowFinalTotalOverride");

  if (src.report !== undefined) {
    const rep = {};
    for (const key of Object.keys(DEFAULT_PAYROLL.report)) {
      const v = src.report?.[key];
      if (v === undefined) continue;
      rep[key] = String(v).slice(0, 300);
    }
    if (Object.keys(rep).length) out.report = rep;
  }

  return { errors, value: out };
}
