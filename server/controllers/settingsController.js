import Settings from "../models/Settings.js";
import { setSettings } from "../utils/settingsCache.js";
import bcrypt from "bcrypt";
import AuditLog from "../models/AuditLog.js";
import { validatePayrollSettings } from "../utils/payrollSettings.js";
import dayjs from "dayjs";

// @desc    Get application settings
// @route   GET /api/settings
// @access  Private (Admin)
export const getSettings = async (req, res) => {
  try {
    const settings = await Settings.getSingleton();

    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http');
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').trim();
    const serverPublic = String(process.env.SERVER_PUBLIC_URL || '').trim().replace(/\/$/, '');
    const derived = host ? `${proto}://${host}` : '';
    const serverPublicUrl = serverPublic || derived;

    const payload = typeof settings?.toObject === 'function' ? settings.toObject() : settings;
    res.status(200).json({
      ...(payload || {}),
      serverPublicUrl,
    });
  } catch (error) {
    res.status(500).json({ message: "Error fetching settings", error });
  }
};

// @desc    Update application settings
// @route   PUT /api/settings
// @access  Private (Admin)
export const updateSettings = async (req, res) => {
  try {
    const oldSettings = await Settings.getSingleton();

    // Sanitize and enrich demo settings
    const body = { ...(req.body || {}) };
    if (body.demo) {
      const demo = body.demo;
      // Enforce maximum end date of Nov 30, 2025
      if (demo.endDate) {
        const maxEnd = new Date("2025-11-30T23:59:59.999Z");
        const end = new Date(demo.endDate);
        if (end > maxEnd) demo.endDate = maxEnd;
      }
      // Normalize username casing
      if (demo.credentials && typeof demo.credentials.username === 'string') {
        demo.credentials.username = demo.credentials.username.trim();
      }
      // If a plaintext password was sent (e.g., demo.credentials.password), hash it and store passwordHash
      if (demo.credentials && demo.credentials.password) {
        try {
          const hash = await bcrypt.hash(String(demo.credentials.password), 10);
          demo.credentials.passwordHash = hash;
          demo.credentials.updatedAt = new Date();
          delete demo.credentials.password; // never store plaintext
        } catch (_) {
          // If hashing fails, drop password change to avoid storing raw
          delete demo.credentials.password;
        }
      }
      // Ensure arrays are arrays
      if (demo.allowedPermissions && !Array.isArray(demo.allowedPermissions)) {
        demo.allowedPermissions = [];
      }
        if (demo.allowedActions && !Array.isArray(demo.allowedActions)) {
          demo.allowedActions = [];
        }
      if (demo.hiddenActions && !Array.isArray(demo.hiddenActions)) {
        demo.hiddenActions = [];
      }
      body.demo = demo;
    }

    // Sanitize SMTP config (do not allow password overwrite via this endpoint for safety)
    if (body.smtp) {
      const smtp = body.smtp;
      // Trim basic string fields
      ['host','user','fromEmail','fromName'].forEach(k => {
        if (typeof smtp[k] === 'string') smtp[k] = smtp[k].trim();
      });
      // Normalize port
      if (smtp.port != null) {
        const p = Number(smtp.port);
        smtp.port = Number.isFinite(p) ? p : undefined;
      }
      // Ensure secure boolean if provided
      if (smtp.secure != null) smtp.secure = Boolean(smtp.secure);
      smtp.updatedAt = new Date();
      // Never persist any password field from body (require env variable instead)
      delete smtp.password;
      body.smtp = smtp;
    }

    // Sanitize + validate timekeeping / payroll standards
    if (body.timekeeping) {
      const tk = { ...body.timekeeping };
      const isHM = (v) => typeof v === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v.trim());
      const clampNum = (v, min, max, fallback) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
      };

      // Numeric fields with sane bounds
      if (tk.requiredHoursPerDay != null) tk.requiredHoursPerDay = clampNum(tk.requiredHoursPerDay, 0, 24, 10);
      if (tk.gracePeriodMinutes != null) tk.gracePeriodMinutes = clampNum(tk.gracePeriodMinutes, 0, 240, 0);
      if (tk.cutoffsPerMonth != null) tk.cutoffsPerMonth = clampNum(tk.cutoffsPerMonth, 1, 31, 2);
      if (tk.workingDaysPerMonth != null) tk.workingDaysPerMonth = clampNum(tk.workingDaysPerMonth, 1, 31, 22);
      if (tk.taxRatePercent != null) tk.taxRatePercent = clampNum(tk.taxRatePercent, 0, 100, 3);

      // Time-of-day fields must be HH:mm
      for (const key of ["standardStart", "standardEnd", "flexiWindowStart", "flexiWindowEnd", "lunchStart", "lunchEnd"]) {
        if (tk[key] != null && !isHM(tk[key])) {
          return res.status(400).json({ message: `Invalid time format for timekeeping.${key} (expected HH:mm)` });
        }
        if (typeof tk[key] === "string") tk[key] = tk[key].trim();
      }

      // Logical consistency checks
      const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
      if (isHM(tk.flexiWindowStart) && isHM(tk.flexiWindowEnd) && toMin(tk.flexiWindowStart) >= toMin(tk.flexiWindowEnd)) {
        return res.status(400).json({ message: "Flexi window start must be earlier than the end time." });
      }
      if (isHM(tk.lunchStart) && isHM(tk.lunchEnd) && toMin(tk.lunchStart) >= toMin(tk.lunchEnd)) {
        return res.status(400).json({ message: "Lunch start must be earlier than lunch end." });
      }

      // Working days: keep valid weekday numbers only
      if (tk.workingDays != null) {
        tk.workingDays = Array.isArray(tk.workingDays)
          ? [...new Set(tk.workingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
          : [1, 2, 3, 4, 5];
      }

      // Enum guards
      if (tk.holidayHandling != null && !["excused", "deducted"].includes(tk.holidayHandling)) tk.holidayHandling = "excused";
      if (tk.trainingHandling != null && !["excused", "deducted"].includes(tk.trainingHandling)) tk.trainingHandling = "excused";
      if (tk.suspensionHandling != null && !["excused", "deducted"].includes(tk.suspensionHandling)) tk.suspensionHandling = "excused";
      if (tk.wfhHandling != null && !["rendered", "deducted"].includes(tk.wfhHandling)) tk.wfhHandling = "rendered";
      if (tk.cutoffType != null && !["semi-monthly", "monthly", "weekly"].includes(tk.cutoffType)) tk.cutoffType = "semi-monthly";

      if (tk.incompletePunchAsAbsent != null) tk.incompletePunchAsAbsent = Boolean(tk.incompletePunchAsAbsent);
      if (tk.flexiEnabled != null) tk.flexiEnabled = Boolean(tk.flexiEnabled);

      tk.updatedAt = new Date();
      body.timekeeping = tk;
    }

    // Sanitize + validate payroll rules. Validation is shared with the payroll
    // engine (server/utils/payrollSettings.js) so the API can never persist a
    // rule the computation engine would reject.
    if (body.payroll) {
      const { errors, value } = validatePayrollSettings(body.payroll);
      if (errors.length) {
        return res.status(400).json({ message: errors[0], errors });
      }
      // Merge over the stored block so a partial patch (e.g. only the Tax tab)
      // can never drop rules it does not know about.
      const cur = oldSettings?.payroll
        ? (typeof oldSettings.payroll.toObject === "function"
            ? oldSettings.payroll.toObject()
            : oldSettings.payroll)
        : {};
      body.payroll = {
        ...cur,
        ...value,
        dayStatusHandling: { ...(cur.dayStatusHandling || {}), ...(value.dayStatusHandling || {}) },
        report: { ...(cur.report || {}), ...(value.report || {}) },
        updatedAt: new Date(),
      };
    }

    // dtrForm is also editable from this general endpoint (Settings >
    // Timekeeping > DTR Generation), which doesn't send every dtrForm field
    // (e.g. regionalDirectorEmpId, set only from the dedicated Regional
    // Director tab). Merge instead of wholesale-replacing the subdocument so
    // an update here can't silently drop fields it doesn't know about.
    if (body.dtrForm) {
      const curDtrForm = oldSettings?.dtrForm || {};
      body.dtrForm = { ...curDtrForm, ...body.dtrForm };
    }

    const settings = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: body },
      { new: true, upsert: true, runValidators: true }
    );

    // Update in-memory cache so demo enforcement reflects immediately
    try { setSettings(settings); } catch(_) {}

    // If maintenance settings changed, create an audit log
    const oldMaint = oldSettings?.maintenance || {};
    const newMaint = body?.maintenance || {};
    const changed = JSON.stringify(oldMaint) !== JSON.stringify(newMaint);
    if (changed) {
      await AuditLog.create({
        action: 'maintenance.updated',
        performedBy: req.user?.id || null,
        performedByName: req.user?.name || req.user?.username || null,
        details: { before: oldMaint, after: newMaint },
      });
    }

    // Audit general settings update
    const settingKeys = Object.keys(body).filter(k => k !== 'maintenance');
    if (settingKeys.length > 0) {
      try {
        await AuditLog.create({
          action: 'settings:updated',
          performedBy: req.user?.id || req.user?._id || null,
          performedByName: req.user?.name || req.user?.username || null,
          details: { updatedKeys: settingKeys },
        });
      } catch (_) {}
    }

    res.status(200).json(settings);
  } catch (error) {
    res.status(500).json({ message: "Error updating settings", error });
  }
};

// @desc    Public password policy (for signup/reset forms)
// @route   GET /api/public/security-settings
// @access  Public
export const getPublicSecuritySettings = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const security = s?.security || {};
    res.status(200).json({
      passwordMinLength: security.passwordMinLength ?? 8,
      passwordRequiresNumber: security.passwordRequiresNumber ?? true,
      passwordRequiresSymbol: security.passwordRequiresSymbol ?? true,
      // sessionTimeout is intentionally NOT exposed publicly
    });
  } catch (error) {
    // Return safe defaults on error
    res.status(200).json({
      passwordMinLength: 8,
      passwordRequiresNumber: true,
      passwordRequiresSymbol: true,
    });
  }
};

// @desc    Update the DTR-form signatory config (immediate supervisor label).
//          Kept separate from the main settings PUT so HR signatory managers
//          can update it too.
// @route   PUT /api/settings/dtr-form
// @access  Private (canEditEmployees OR canAccessSettings)
export const updateDtrFormSettings = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const cur = s.dtrForm || {};
    const b = req.body || {};
    const next = {
      supervisorLabel:
        b.supervisorLabel !== undefined
          ? String(b.supervisorLabel || "Section Incharge/Supervisor").trim()
          : cur.supervisorLabel || "Section Incharge/Supervisor",
    };
    const updated = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { dtrForm: next } },
      { new: true, upsert: true, runValidators: true }
    );
    try { setSettings(updated); } catch (_) {}
    res.json({ success: true, data: updated.dtrForm });
  } catch (error) {
    console.error("updateDtrFormSettings error:", error);
    res.status(500).json({ success: false, message: "Failed to update DTR form settings" });
  }
};

// @desc    Public DTR-form signatory config (used by generated DTR forms,
//          including the public employee preview). Names are not sensitive.
// @route   GET /api/public/dtr-form-settings
// @access  Public
export const getPublicDtrFormSettings = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const f = s?.dtrForm || {};
    res.status(200).json({
      supervisorLabel: f.supervisorLabel || "Section Incharge/Supervisor",
    });
  } catch (error) {
    res.status(200).json({
      supervisorLabel: "Section Incharge/Supervisor",
    });
  }
};

// @desc    Public demo mode info (no credentials)
// @route   GET /api/public/demo-info
// @access  Public
export const getDemoInfo = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const demo = s?.demo || {};
    const now = new Date();
    const inRange = demo?.startDate && demo?.endDate
      ? now >= new Date(demo.startDate) && now <= new Date(demo.endDate)
      : true;
    const enabled = Boolean(demo?.enabled) && inRange;
    res.status(200).json({
      enabled,
      startDate: demo?.startDate || null,
      endDate: demo?.endDate || null,
      allowSubmissions: Boolean(demo?.allowSubmissions),
      maskSensitiveData: demo?.maskSensitiveData !== false,
      purpose: "Demo Mode is for UAT/QA exploration prior to deployment.",
    });
  } catch (error) {
    res.status(200).json({ enabled: false });
  }
};
