import mongoose from "mongoose";

const payrollDaySchema = new mongoose.Schema(
  {
    date: { type: String }, // YYYY-MM-DD
    weekday: { type: String },
    weekdayShort: { type: String },
    // regular | nationalHoliday | localHoliday | suspension | training | wfh
    // | restDay | absent | incomplete | cto | rso | leave | paidStatus
    type: { type: String, default: "regular" },
    // Canonical DTR day marker (workbook DTR!B): absent | holiday | rso | cto |
    // suspension | wellness | leave. Empty for punch-derived days.
    status: { type: String, default: "" },
    statusRaw: { type: String, default: "" },
    // Where this day's four punches came from: an uploaded biometric scan, a
    // Flash Fill / Fill Time Records completion, a manual HR correction, or a
    // day HR deliberately blanked for hand-writing.
    dataSource: {
      type: String,
      enum: ["", "biometric", "flashFill", "manual", "blank"],
      default: "",
    },
    label: { type: String },
    excused: { type: Boolean, default: false },
    isWorkingDay: { type: Boolean, default: false },
    counted: { type: Boolean, default: false },
    remarks: { type: String },
    timeIn: { type: String },
    breakOut: { type: String },
    breakIn: { type: String },
    timeOut: { type: String },
    requiredMinutes: { type: Number, default: 0 },
    renderedMinutes: { type: Number, default: 0 },
    deductionMinutes: { type: Number, default: 0 },
    deductionAmount: { type: Number, default: 0 },
    presentPunches: { type: Number, default: 0 },
    incomplete: { type: Boolean, default: false },
    lateMinutes: { type: Number, default: 0 },
    tardinessMinutes: { type: Number, default: 0 },
  },
  { _id: false }
);

/**
 * One HR override of a system-computed payroll figure.
 * The system value is NEVER destroyed: it is stored alongside the override so
 * every surface can show System / Override / Final and the difference.
 */
const payrollOverrideSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    label: { type: String },
    kind: { type: String }, // money | minutes | days
    systemValue: { type: Number },
    overrideValue: { type: Number, required: true },
    finalValue: { type: Number },
    difference: { type: Number },
    reason: { type: String, default: "" },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    changedByName: { type: String },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

/** Append-only lifecycle / override history for auditability. */
const payrollHistorySchema = new mongoose.Schema(
  {
    action: { type: String, required: true }, // calculated | override:set | override:cleared | review | approved | locked | unlocked
    field: { type: String },
    fromValue: { type: mongoose.Schema.Types.Mixed },
    toValue: { type: mongoose.Schema.Types.Mixed },
    fromStatus: { type: String },
    toStatus: { type: String },
    reason: { type: String, default: "" },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    performedByName: { type: String },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const payrollComputationSchema = new mongoose.Schema(
  {
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      required: true,
      index: true,
    },
    empId: { type: String },
    empNo: { type: String },
    name: { type: String },
    position: { type: String },
    division: { type: String },
    sectionOrUnit: { type: String },
    salaryType: { type: String },
    // Workbook Fund 101 / ERF identifiers, snapshotted with the run.
    fund: { type: String },
    assignment: { type: String },
    tin: { type: String },
    sss: { type: String },

    cutoff: {
      start: { type: Date, required: true },
      end: { type: Date, required: true },
      label: { type: String },
    },
    dtrDataId: { type: mongoose.Schema.Types.ObjectId, ref: "DTRData" },

    // Aggregates
    numWorkingDays: { type: Number, default: 0 },
    requiredMinutesPerDay: { type: Number, default: 0 },
    totalRenderedMinutes: { type: Number, default: 0 },
    totalDeductionMinutes: { type: Number, default: 0 },
    lateMinutes: { type: Number, default: 0 },
    undertimeMinutes: { type: Number, default: 0 },
    overtimeMinutes: { type: Number, default: 0 },
    absentDays: { type: Number, default: 0 },
    incompleteDays: { type: Number, default: 0 },
    holidayDays: { type: Number, default: 0 },
    trainingDays: { type: Number, default: 0 },
    suspensionDays: { type: Number, default: 0 },
    wfhDays: { type: Number, default: 0 },
    restDays: { type: Number, default: 0 },
    ctoDays: { type: Number, default: 0 },
    rsoDays: { type: Number, default: 0 },
    leaveDays: { type: Number, default: 0 },
    daysPresent: { type: Number, default: 0 },
    paidExcusedDays: { type: Number, default: 0 },
    tardinessMinutes: { type: Number, default: 0 },
    // Time-record provenance for the pay-bearing days in this cut-off.
    biometricDays: { type: Number, default: 0 },
    flashFilledDays: { type: Number, default: 0 },
    manualDays: { type: Number, default: 0 },
    blankDays: { type: Number, default: 0 },
    // Late/undertime waived under an HR-approved attendance exemption.
    exemptDays: { type: Number, default: 0 },
    exemptWaivedMinutes: { type: Number, default: 0 },

    // Salary computation
    salaryComputationMethod: { type: String },
    workingDaysPerMonth: { type: Number },
    monthlyRate: { type: Number },
    annualRate: { type: Number },
    dailyRate: { type: Number },
    hourlyRate: { type: Number },
    minuteRate: { type: Number },
    baseSalary: { type: Number },
    grossCutOffPay: { type: Number },
    cutoffBaseSalary: { type: Number },
    premium: { type: Number, default: 0 },
    grossPay: { type: Number },
    factor: { type: Number },
    earnedGross: { type: Number },
    grossCutoffSalary: { type: Number },
    netBeforeStatutory: { type: Number },
    lateDeduction: { type: Number },
    absenceDeduction: { type: Number },
    attendanceDeduction: { type: Number },
    taxExempt: { type: Boolean, default: false },
    taxExemptReason: { type: String },
    taxRatePercent: { type: Number, default: 0 },
    taxableIncome: { type: Number },
    taxAmount: { type: Number },
    otherDeductions: { type: Number, default: 0 },
    deductions: {
      type: [
        new mongoose.Schema(
          {
            name: String,
            category: String,
            method: String,
            rate: Number,
            appliedAmount: Number,
            // "every" | "first" | "second" — which cut-off it is collected on.
            cutoffApplication: String,
            source: String,
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    totalConfiguredDeductions: { type: Number, default: 0 },
    totalDeductions: { type: Number },
    netPay: { type: Number },
    netCutoffSalary: { type: Number },
    // When HR sets the final total by hand, `netPay` stops being
    // `grossPay - totalDeductions`. These persist what the engine had computed
    // and how far the typed figure moved from it, so a saved record can still be
    // reconciled long after the run. `netPayAdjustment` is 0 on ordinary rows.
    computedNetPay: { type: Number },
    netPayAdjustment: { type: Number, default: 0 },
    finalTotalOverridden: { type: Boolean, default: false },
    // Engine-written note ("No paid working days…"); rewritten on every recompute.
    remarks: { type: String },
    // HR's own note on this payroll. Never written by a recompute, so it
    // survives every Save / time-record edit (see savePayroll, which leaves it out
    // of its $set on purpose).
    hrRemarks: { type: String, default: "", maxlength: 2000 },
    hrRemarksBy: { type: String },
    hrRemarksAt: { type: Date },

    days: { type: [payrollDaySchema], default: [] },

    // ── HR overrides ──
    // `overrides` holds the currently applied overrides (one per field);
    // `systemComputed` preserves the untouched machine result so System vs
    // Override vs Final is always answerable, even after a re-save.
    overrides: { type: [payrollOverrideSchema], default: [] },
    systemComputed: { type: mongoose.Schema.Types.Mixed },
    history: { type: [payrollHistorySchema], default: [] },

    // Exceptions raised during computation (missing salary, unaligned range,
    // negative net pay …). Payroll never silently returns zero.
    exceptions: { type: mongoose.Schema.Types.Mixed, default: [] },

    // ── Snapshots (a historical payroll record must never change because the
    // employee's current profile or the settings changed later) ──
    settingsSnapshot: { type: mongoose.Schema.Types.Mixed },
    payrollRulesSnapshot: { type: mongoose.Schema.Types.Mixed },
    salarySnapshot: { type: mongoose.Schema.Types.Mixed },

    /**
     * Set when the employee's salary record changed AFTER this payroll was
     * computed, and the record could not be brought back into line
     * automatically.
     *
     * An unlocked record is simply recomputed when a salary changes, so this
     * stays clear. An APPROVED or LOCKED record is never rewritten — that would
     * silently alter a figure somebody already signed — so it is flagged here
     * instead, and HR decides whether to reopen the period or leave it as the
     * historical truth. Cleared on the next successful recomputation.
     */
    salaryStale: {
      isStale: { type: Boolean, default: false, index: true },
      changedAt: { type: Date },
      changedByName: { type: String, default: "" },
      // The monthly rate this record was computed with, versus the rate now on
      // the employee's salary record — so the size of the difference is visible
      // without reopening anything.
      computedWithRate: { type: Number },
      currentRate: { type: Number },
      note: { type: String, default: "" },
    },

    // ── Lifecycle ──
    // draft -> calculated -> under_review -> adjusted -> approved -> locked
    // "finalized" is the legacy value kept readable for records saved before
    // the lifecycle existed.
    status: {
      type: String,
      enum: [
        "draft",
        "calculated",
        "under_review",
        "adjusted",
        "approved",
        "locked",
        "finalized",
      ],
      default: "calculated",
      index: true,
    },
    // Computation health, kept separate from the workflow state above.
    computationStatus: { type: String },
    lockedAt: { type: Date },
    lockedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    lockedByName: { type: String },
    approvedAt: { type: Date },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    approvedByName: { type: String },

    computedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    computedByName: { type: String },
  },
  { timestamps: true }
);

// One saved computation per employee per exact cut-off range.
payrollComputationSchema.index(
  { employeeId: 1, "cutoff.start": 1, "cutoff.end": 1 },
  { unique: true }
);
payrollComputationSchema.index({ "cutoff.start": 1, "cutoff.end": 1 });

export default mongoose.model("PayrollComputation", payrollComputationSchema);
