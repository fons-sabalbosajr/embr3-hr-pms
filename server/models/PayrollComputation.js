import mongoose from "mongoose";

const payrollDaySchema = new mongoose.Schema(
  {
    date: { type: String }, // YYYY-MM-DD
    weekday: { type: String },
    weekdayShort: { type: String },
    type: { type: String, default: "regular" }, // regular | nationalHoliday | localHoliday | suspension | training | wfh | restDay | absent | incomplete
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
    presentPunches: { type: Number, default: 0 },
    incomplete: { type: Boolean, default: false },
    lateMinutes: { type: Number, default: 0 },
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

    // Salary computation
    monthlyRate: { type: Number },
    dailyRate: { type: Number },
    hourlyRate: { type: Number },
    grossCutOffPay: { type: Number },
    cutoffBaseSalary: { type: Number },
    factor: { type: Number },
    earnedGross: { type: Number },
    grossCutoffSalary: { type: Number },
    attendanceDeduction: { type: Number },
    taxRatePercent: { type: Number, default: 0 },
    taxAmount: { type: Number },
    deductions: {
      type: [
        new mongoose.Schema(
          {
            name: String,
            category: String,
            method: String,
            rate: Number,
            appliedAmount: Number,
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
    remarks: { type: String },

    days: { type: [payrollDaySchema], default: [] },

    // Snapshot of the timekeeping settings used, for auditability
    settingsSnapshot: { type: mongoose.Schema.Types.Mixed },

    status: {
      type: String,
      enum: ["draft", "finalized"],
      default: "draft",
      index: true,
    },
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
