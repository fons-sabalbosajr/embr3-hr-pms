import mongoose from "mongoose";

const settingsSchema = new mongoose.Schema({
  // Using a single document to store all settings
  singleton: {
    type: String,
    default: "singleton",
    unique: true,
  },

  // DTR Settings
  dtr: {
    defaultStartTime: { type: String, default: "08:00" },
    defaultEndTime: { type: String, default: "17:00" },
    autoFillBreakOut: { type: String, default: "12:00" },
    autoFillBreakIn: { type: String, default: "1:00" },
    // Developer override for cutoff used by dashboard/employee attendance
    overrideCutoff: {
      enabled: { type: Boolean, default: false },
      startDate: { type: Date },
      endDate: { type: Date },
    },
  },

  // General Settings
  general: {
    appName: { type: String, default: "EMB3 HR DTRMS" },
    themeColor: { type: String, default: "#1890ff" }, // Ant Design's default primary color
    headerColor: { type: String, default: "#ffffff" }, // Page header background
    siderColor: { type: String, default: "#001529" }, // Sider background (AntD default dark)
  },

  // Maintenance mode (general — blocks entire app for non-developers)
  maintenance: {
    enabled: { type: Boolean, default: false },
    startDate: { type: Date },
    endDate: { type: Date },
    message: { type: String },
  },

  // Per-feature maintenance — hides / disables individual menu features
  featureMaintenance: {
    type: Map,
    of: new mongoose.Schema(
      {
        enabled: { type: Boolean, default: false },
        message: { type: String, default: "This feature is temporarily unavailable." },
        hidden: { type: Boolean, default: false }, // true = hide from menu entirely
      },
      { _id: false }
    ),
    default: {},
  },

  // Security Settings
  security: {
    sessionTimeout: { type: Number, default: 480 }, // in minutes (8 hours)
    passwordMinLength: { type: Number, default: 8 },
    passwordRequiresNumber: { type: Boolean, default: true },
    passwordRequiresSymbol: { type: Boolean, default: true },
  },

  // Demo Mode Settings
  demo: {
    enabled: { type: Boolean, default: false },
    startDate: { type: Date },
    endDate: { type: Date },
    // Credentials are optional; if not set, default username/password can be used by UI
    credentials: {
      username: { type: String, default: "demo_user" },
      passwordHash: { type: String },
      updatedAt: { type: Date },
    },
    // Restrict visibility for demo users; store permission keys to enable for demo
    allowedPermissions: { type: [String], default: [] },
    // Fine-grained action exceptions: allow specific write actions in demo
    allowedActions: { type: [String], default: [] },
    // New: action keys whose UI buttons should be hidden entirely in demo for demo users
    hiddenActions: { type: [String], default: [] },
    // Defaults for safety
    maskSensitiveData: { type: Boolean, default: true },
    allowSubmissions: { type: Boolean, default: false },
    showActiveBanner: { type: Boolean, default: true },
  },

  // SMTP / Email transport settings (runtime configurable)
  smtp: {
    host: { type: String },
    port: { type: Number },
    secure: { type: Boolean }, // true for 465, false for other ports
    user: { type: String }, // auth user (do NOT expose password back to client)
    fromEmail: { type: String }, // default From email
    fromName: { type: String }, // default From display name
    // We intentionally do not store password here for now; prefer env EMAIL_PASS
    updatedAt: { type: Date },
  },

  // Timekeeping & Payroll standards (used by payroll computation engine)
  timekeeping: {
    // Total required rendered hours per working day (Excel: 600 minutes = 10 hours)
    requiredHoursPerDay: { type: Number, default: 10, min: 0, max: 24 },
    // Standard (fixed) working hours — used for late/undertime reference
    standardStart: { type: String, default: "08:00" },
    standardEnd: { type: String, default: "17:00" },
    // Flexi-time window: earliest/latest creditable punch of the day
    flexiEnabled: { type: Boolean, default: true },
    flexiWindowStart: { type: String, default: "07:00" },
    flexiWindowEnd: { type: String, default: "19:00" },
    // Fixed lunch break (not credited)
    lunchStart: { type: String, default: "12:00" },
    lunchEnd: { type: String, default: "13:00" },
    // Grace period (in minutes) before a late is counted
    gracePeriodMinutes: { type: Number, default: 0, min: 0, max: 240 },
    // Working days of the week (0=Sun ... 6=Sat). Default Mon-Fri.
    workingDays: { type: [Number], default: [1, 2, 3, 4, 5] },
    // Number of paid working days per month (used to derive daily/hourly rate)
    workingDaysPerMonth: { type: Number, default: 22, min: 1, max: 31 },
    // Payroll cut-off scheme (drives how monthly salary is split per cut-off)
    cutoffType: {
      type: String,
      enum: ["semi-monthly", "monthly", "weekly"],
      default: "semi-monthly",
    },
    // Cut-off periods per month (Excel divides monthly salary by 2).
    // Kept for backward compatibility / manual override; derived from cutoffType when absent.
    cutoffsPerMonth: { type: Number, default: 2, min: 1, max: 31 },
    // Withholding tax rate applied to the cut-off salary (Excel: 3%)
    taxRatePercent: { type: Number, default: 3, min: 0, max: 100 },
    // When true, a day with fewer than 4 punches is treated as a full-day deduction (absent)
    incompletePunchAsAbsent: { type: Boolean, default: true },
    // How holidays (national + local) falling on a working day are handled for deductions
    holidayHandling: {
      type: String,
      enum: ["excused", "deducted"],
      default: "excused",
    },
    // How training days are handled for deductions
    trainingHandling: {
      type: String,
      enum: ["excused", "deducted"],
      default: "excused",
    },
    // How suspension days are handled for deductions
    suspensionHandling: {
      type: String,
      enum: ["excused", "deducted"],
      default: "excused",
    },
    // How Work-From-Home days are handled ("rendered" = counted as a full paid day)
    wfhHandling: {
      type: String,
      enum: ["rendered", "deducted"],
      default: "rendered",
    },
    updatedAt: { type: Date },
  },

  // ── Payroll rules (drive the central payroll computation engine) ──
  // Derived from feature/payroll computation.xlsx. See
  // server/utils/payrollSettings.js for the full workbook -> rule map; the
  // defaults here MUST stay in sync with DEFAULT_PAYROLL in that module.
  payroll: {
    // C. Salary
    // "fixed-cutoff"      = SUMMARY!D (cut-off salary = monthly ÷ cut-offs/month)
    // "proportional-days" = daily rate × working days in the selected range
    salaryComputationMethod: {
      type: String,
      enum: ["fixed-cutoff", "proportional-days"],
      default: "fixed-cutoff",
    },
    // Source of the working-day divisor used for the daily / per-minute rate.
    workingDaysBasis: {
      type: String,
      enum: ["configured", "calendar-month"],
      default: "configured",
    },
    // Fund 101!G/I: annual salary = monthly × multiplier
    annualSalaryMultiplier: { type: Number, default: 12, min: 1, max: 24 },
    // Fund 101!L: MAX(current, proposed)
    salaryEquivalenceRule: {
      type: String,
      enum: ["higher", "current", "proposed"],
      default: "higher",
    },

    // D. Attendance day statuses (SUMMARY "In consideration" table)
    dayStatusHandling: {
      absent: { type: String, enum: ["paid", "unpaid"], default: "unpaid" },
      holiday: { type: String, enum: ["paid", "unpaid"], default: "paid" },
      rso: { type: String, enum: ["paid", "unpaid"], default: "paid" },
      cto: { type: String, enum: ["paid", "unpaid"], default: "paid" },
      suspension: { type: String, enum: ["paid", "unpaid"], default: "paid" },
      wellness: { type: String, enum: ["paid", "unpaid"], default: "paid" },
      leave: { type: String, enum: ["paid", "unpaid"], default: "paid" },
    },

    // E. Tax
    taxEnabled: { type: Boolean, default: true },
    taxRatePercent: { type: Number, default: 3, min: 0, max: 100 },
    // SUMMARY!K applies the rate to the net after attendance deductions.
    taxBase: {
      type: String,
      enum: ["net-after-attendance", "gross"],
      default: "net-after-attendance",
    },
    // Workbook note: "less than 250k per year — no tax (exemption certificate
    // required)". Left OFF by default because the certificate is a per-employee
    // fact (EmployeeSalary.taxExempt), and the workbook still taxes every row.
    taxExemptAnnualBelow: { type: Number, default: 0, min: 0 },

    // F. Premium (PREMIUM sheet: 20% of pay released in the premium period)
    premiumEnabled: { type: Boolean, default: false },
    premiumRatePercent: { type: Number, default: 20, min: 0, max: 100 },
    premiumTaxable: { type: Boolean, default: true },
    premiumCutoffAllocation: {
      type: String,
      enum: ["first", "second", "any"],
      default: "second",
    },

    // G. Overrides
    allowHrOverride: { type: Boolean, default: true },
    requireOverrideReason: { type: Boolean, default: true },
    requireOverrideApproval: { type: Boolean, default: false },

    // H. Report settings
    report: {
      organizationName: { type: String, default: "Environmental Management Bureau" },
      officeName: { type: String, default: "Region III" },
      headerNote: { type: String, default: "" },
      footerNote: { type: String, default: "" },
      preparedByLabel: { type: String, default: "Prepared by" },
      reviewedByLabel: { type: String, default: "Reviewed by" },
      approvedByLabel: { type: String, default: "Approved by" },
      preparedByName: { type: String, default: "" },
      reviewedByName: { type: String, default: "" },
      approvedByName: { type: String, default: "" },
      dateFormat: { type: String, default: "MMMM D, YYYY" },
      currencySymbol: { type: String, default: "PHP " },
    },

    updatedAt: { type: Date },
  },

  // ── VERA assistant configuration ──
  // NON-SECRET settings only. The model API key is read exclusively from the
  // server environment (ANTHROPIC_API_KEY / GEMINI_API_KEY) and is never stored
  // here, never returned by the API, and never sent to the browser.
  // A model call additionally requires the VERA_ENABLED environment switch, so
  // enabling the toggle below can never start spending on its own.
  vera: {
    // ON by default. This only makes the assistant AVAILABLE — with no API key
    // and no VERA_ENABLED environment switch it answers purely from the built-in
    // help library, which costs nothing and sends nothing to any third party.
    // Spending requires BOTH the environment switch and a key, so defaulting
    // this to true cannot incur cost; it just means HR gets the help library
    // without an administrator having to find a toggle first.
    enabled: { type: Boolean, default: true },
    provider: { type: String, enum: ["anthropic", "gemini"], default: "anthropic" },
    // Blank falls back to the provider's env model (ANTHROPIC_MODEL / GEMINI_MODEL).
    model: { type: String, default: "" },
    maxTokens: { type: Number, default: 1024, min: 64, max: 8192 },
    temperature: { type: Number, default: 0.2, min: 0, max: 1 },
    requestTimeoutMs: { type: Number, default: 30000, min: 5000, max: 120000 },
    // Per-user daily message cap. 0 = unlimited.
    perUserDailyLimit: { type: Number, default: 100, min: 0, max: 10000 },
    // Show the floating assistant launcher to HR users.
    showLauncher: { type: Boolean, default: true },
    // ── Public employee request portal ──
    // OFF by default and deliberately opt-in: this is the only unauthenticated
    // VERA surface, so enabling it is a conscious decision. The portal realm
    // uses its own tiny knowledge base (how to request a payslip / DTR), refuses
    // every record lookup and every internal-system topic, and is rate limited
    // by IP rather than by user.
    publicEnabled: { type: Boolean, default: false },
    publicWelcomeMessage: { type: String, default: "" },
    // Let VERA see the NAME of the page the user is on (never its data), so it
    // can tailor navigation guidance.
    sendPageContext: { type: Boolean, default: true },
    // Answer verified developer accounts with the developer knowledge base.
    developerMode: { type: Boolean, default: true },
    // Optional greeting shown when the chat is opened. Blank uses the default.
    welcomeMessage: { type: String, default: "" },
    // Diagnostics written by the connection test / chat path.
    lastSuccessfulConnectionAt: { type: Date },
    lastError: { type: String, default: "" },
    lastErrorAt: { type: Date },
    updatedAt: { type: Date },
  },

  // ── Generated DTR form configuration ──
  // The DTR form always shows the employee's immediate section supervisor,
  // resolved via Employee signatory assignment (unit/section or individual
  // employee override) — see Employee.signatoryDesignation/assignedEmployeeIds.
  dtrForm: {
    // Label under the immediate supervisor signature line.
    supervisorLabel: { type: String, default: "Section Incharge/Supervisor" },
  },
});

// Method to get or create the settings document
settingsSchema.statics.getSingleton = async function () {
  let settings = await this.findOne({ singleton: "singleton" });
  if (!settings) {
    settings = await this.create({});
  }
  return settings;
};

export default mongoose.model("Settings", settingsSchema);
