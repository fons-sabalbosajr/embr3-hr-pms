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

  // ── Generated DTR form configuration ──
  // The DTR form always shows the employee's immediate section supervisor. It
  // may ALSO show a higher-level signatory (typically the Regional Director).
  // These are configurable so the name/title are never hard-coded.
  dtrForm: {
    showRegionalDirector: { type: Boolean, default: false },
    regionalDirectorName: { type: String, default: "" },
    regionalDirectorTitle: { type: String, default: "Regional Director" },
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
