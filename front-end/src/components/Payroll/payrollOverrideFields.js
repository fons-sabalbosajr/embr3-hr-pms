import { peso } from "../../../utils/exportPayroll";

/**
 * Payroll values HR may override.
 *
 * Mirrors OVERRIDABLE_FIELDS in `server/utils/payrollSettings.js`. The backend
 * independently re-validates the field name, its bounds and the reason on every
 * request, so this list is an operator convenience — never the authority.
 *
 * Kept in a plain module (not the modal component) so it can be shared without
 * breaking React Fast Refresh.
 */
export const OVERRIDABLE_FIELDS = [
  {
    value: "monthlyRate",
    label: "Monthly Rate",
    kind: "money",
    min: 0,
    hint: "Replaces the encoded salary for this cut-off only. The daily and per-minute rates are re-derived.",
  },
  {
    value: "workingDaysPerMonth",
    label: "Working Days / Month",
    kind: "days",
    min: 1,
    max: 31,
    hint: "The divisor behind the absence and late deductions.",
  },
  {
    value: "baseSalary",
    label: "Cut-off Salary",
    kind: "money",
    min: 0,
    hint: "Overrides the computed cut-off salary outright.",
  },
  {
    value: "lateMinutes",
    label: "Late / Undertime Minutes",
    kind: "minutes",
    min: 0,
    hint: "The peso deduction is re-derived from the per-minute rate.",
  },
  {
    value: "lateDeduction",
    label: "Late Deduction",
    kind: "money",
    min: 0,
    hint: "Sets the peso amount directly, ignoring the minute count.",
  },
  {
    value: "absentDays",
    label: "Absent Days",
    kind: "days",
    min: 0,
    hint: "The absence deduction is re-derived from the daily rate.",
  },
  {
    value: "absenceDeduction",
    label: "Absence Deduction",
    kind: "money",
    min: 0,
    hint: "Sets the peso amount directly.",
  },
  {
    value: "premium",
    label: "Premium",
    kind: "money",
    min: 0,
    hint: "The premium earning released with this cut-off.",
  },
  {
    value: "otherDeductions",
    label: "Other Deductions",
    kind: "money",
    min: 0,
    hint: "Replaces the total of all configured deductions (SSS, Pag-IBIG, PhilHealth, loans).",
  },
  {
    value: "taxAmount",
    label: "Withholding Tax",
    kind: "money",
    min: 0,
    hint: "Use for a tax-exemption certificate or a manual adjustment.",
  },
  {
    value: "netPay",
    label: "Final Total (Net Pay)",
    kind: "money",
    min: 0,
    // Flagged so the modal can hide it unless Payroll Settings switches it on,
    // and so the warning below is shown only for this field.
    finalTotal: true,
    hint: "Sets the take-home figure directly. Every other override feeds the computation and lets it re-run; this one replaces the result, so gross less deductions will no longer equal net. The difference is recorded as an adjustment on the record.",
  },
];

export const FIELD_BY_KEY = Object.fromEntries(
  OVERRIDABLE_FIELDS.map((f) => [f.value, f])
);

/** Format an override value according to its field kind. */
export const formatOverrideValue = (kind, v) => {
  if (v === null || v === undefined || v === "") return "—";
  if (kind === "money") return peso(v);
  const n = Math.round(Number(v) || 0);
  if (kind === "minutes") return `${n} min`;
  if (kind === "days") return `${n} day${n === 1 ? "" : "s"}`;
  return String(n);
};

/**
 * The system-computed value of an overridable field on a payroll row.
 * Prefers the preserved `systemComputed` snapshot so the "System" column keeps
 * showing the machine figure even after an override has been applied.
 */
export const systemValueOf = (row, field) => {
  if (!row) return null;
  const snap = row.systemComputed || {};
  if (snap[field] !== undefined && snap[field] !== null) return snap[field];
  return row[field];
};
