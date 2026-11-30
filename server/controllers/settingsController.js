import Settings, { DEFAULT_ORG_DIVISIONS } from "../models/Settings.js";
import { setSettings } from "../utils/settingsCache.js";
import bcrypt from "bcrypt";
import AuditLog from "../models/AuditLog.js";
import { validatePayrollSettings } from "../utils/payrollSettings.js";
import { resolveTimekeepingSettings } from "../utils/payrollEngine.js";
import dayjs from "dayjs";

// Which Undertime figures the generated DTR form prints (Settings.dtrForm).
const UNDERTIME_DISPLAY = ["both", "total", "daily", "none"];
const normalizeUndertimeDisplay = (v) => (UNDERTIME_DISPLAY.includes(v) ? v : "both");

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
    // Developer-only switch — see setAttendanceExemptionsSwitch.
    delete body.attendanceExemptions;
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

      // Compressed Work Week (fixed schedule). This block is saved as part of
      // `timekeeping`, which is replaced wholesale, so an absent block is kept.
      if (tk.compressedWorkWeek != null) {
        const c = tk.compressedWorkWeek;
        for (const key of ["start", "end"]) {
          if (c[key] != null && !isHM(c[key])) {
            return res.status(400).json({ message: `Invalid time format for compressedWorkWeek.${key} (expected HH:mm)` });
          }
        }
        const start = isHM(c.start) ? c.start.trim() : "07:00";
        const end = isHM(c.end) ? c.end.trim() : "18:00";
        if (toMin(start) >= toMin(end)) {
          return res.status(400).json({ message: "Compressed Work Week start must be earlier than the end time." });
        }
        const workDays = Array.isArray(c.workDays)
          ? [...new Set(c.workDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
          : [1, 2, 3, 4];
        if (c.enabled && !workDays.length) {
          return res.status(400).json({ message: "Select at least one Compressed Work Week day." });
        }
        tk.compressedWorkWeek = { enabled: Boolean(c.enabled), workDays, start, end };
      } else if (oldSettings?.timekeeping?.compressedWorkWeek) {
        const prev = oldSettings.timekeeping.compressedWorkWeek;
        tk.compressedWorkWeek = typeof prev.toObject === "function" ? prev.toObject() : prev;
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
      body.dtrForm.undertimeDisplay = normalizeUndertimeDisplay(body.dtrForm.undertimeDisplay);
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
      // Carried over when not sent: this $set replaces the whole subdocument.
      undertimeDisplay: normalizeUndertimeDisplay(
        b.undertimeDisplay !== undefined ? b.undertimeDisplay : cur.undertimeDisplay
      ),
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

// @desc    Read / set the attendance-exemption master switch
// @route   GET|PUT /api/dev/attendance-exemptions
// @access  Developer account only (requireDeveloperOnly). Per-employee grants
//          are made separately by a designated HR approver.
export const getAttendanceExemptionsSwitch = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const a = s?.attendanceExemptions || {};
    res.status(200).json({
      enabled: a.enabled === true,
      updatedByName: a.updatedByName || null,
      updatedAt: a.updatedAt || null,
    });
  } catch (error) {
    res.status(500).json({ message: "Error reading attendance exemption setting" });
  }
};

export const setAttendanceExemptionsSwitch = async (req, res) => {
  try {
    const enabled = req.body?.enabled === true;
    const before = (await Settings.getSingleton())?.attendanceExemptions?.enabled === true;
    const settings = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      {
        $set: {
          attendanceExemptions: {
            enabled,
            updatedBy: req.user?._id || req.user?.id || null,
            updatedByName: req.user?.name || req.user?.username || null,
            updatedAt: new Date(),
          },
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
    try { setSettings(settings); } catch (_) {}
    try {
      await AuditLog.create({
        action: enabled ? "settings:attendance-exemptions:on" : "settings:attendance-exemptions:off",
        performedBy: req.user?._id || req.user?.id || null,
        performedByName: req.user?.name || req.user?.username || null,
        details: { before, after: enabled },
      });
    } catch (_) {}
    const a = settings.attendanceExemptions || {};
    res.status(200).json({
      enabled: a.enabled === true,
      updatedByName: a.updatedByName || null,
      updatedAt: a.updatedAt || null,
    });
  } catch (error) {
    res.status(500).json({ message: "Error updating attendance exemption setting" });
  }
};

// @desc    Public DTR-form signatory config (used by generated DTR forms,
//          including the public employee preview). Names are not sensitive.
// @route   GET /api/public/dtr-form-settings
// @access  Public
// Whether the Christmas decorations are switched on. Public because the sign-in
// pages show them before anyone logs in; it exposes nothing but this one flag.
export const getPublicHolidayDecor = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    res.status(200).json({ enabled: s?.general?.holidayDecorEnabled !== false });
  } catch (error) {
    res.status(500).json({ message: "Failed to load holiday decoration setting" });
  }
};

export const getPublicDtrFormSettings = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    const f = s?.dtrForm || {};
    // The EFFECTIVE schedule: with Compressed Work Week on, the window, the
    // required hours and the working days all come from the fixed schedule.
    const tk = resolveTimekeepingSettings(s);
    res.status(200).json({
      supervisorLabel: f.supervisorLabel || "Section Incharge/Supervisor",
      undertimeDisplay: normalizeUndertimeDisplay(f.undertimeDisplay),
      // CS Form No. 48 has an Undertime column, and the shortfall printed there
      // has to be the same one payroll deducts for — so the form generator needs
      // the required hours and the lunch window it is measured against, not a
      // hard-coded assumption. These are office-wide standards, not anyone's
      // data, which is why they are safe on the public form endpoint.
      requiredHoursPerDay: Number(tk.requiredHoursPerDay ?? 10),
      lunchStart: tk.lunchStart || "12:00",
      lunchEnd: tk.lunchEnd || "13:00",
      // The creditable window. Payroll (workbook DTR!F/G: MAX(in, 7:00) /
      // MIN(out, 19:00)) never credits a 6:51 arrival before 7:00, so the form
      // must not either — otherwise the Undertime column reads a few minutes
      // less than the shortfall payroll actually deducts for.
      flexiWindowStart: tk.flexiWindowStart || "07:00",
      flexiWindowEnd: tk.flexiWindowEnd || "19:00",
      // Rest days (Friday under a Compressed Work Week) carry no undertime.
      workingDays: tk.workingDays,
      compressedWorkWeek: tk.compressedWorkWeek.enabled,
    });
  } catch (error) {
    res.status(200).json({
      supervisorLabel: "Section Incharge/Supervisor",
      undertimeDisplay: "both",
      requiredHoursPerDay: 10,
      lunchStart: "12:00",
      lunchEnd: "13:00",
      flexiWindowStart: "07:00",
      flexiWindowEnd: "19:00",
      workingDays: [1, 2, 3, 4, 5],
      compressedWorkWeek: false,
    });
  }
};

// ── Organizational chart settings ─────────────────────────────────────────
// Read is open to any authenticated user because the Dashboard chart needs it
// and it holds nothing more sensitive than the names already printed on the
// chart; writing still requires canAccessSettings.

const ORG_DEFAULTS = {
  title: "EMBR3 Organizational Chart",
  regionalDirector: {
    name: "Martin Jose V. Despi, CESO V.",
    designation: "Regional Director",
    empId: "",
  },
  divisions: DEFAULT_ORG_DIVISIONS,
};

/** Shapes a stored (or missing) orgChart block into a complete payload. */
const normalizeOrgChart = (stored) => {
  const src =
    stored && typeof stored.toObject === "function" ? stored.toObject() : stored || {};
  const rd = src.regionalDirector || {};
  const divisions =
    Array.isArray(src.divisions) && src.divisions.length
      ? src.divisions
      : DEFAULT_ORG_DIVISIONS;
  return {
    title: src.title || ORG_DEFAULTS.title,
    regionalDirector: {
      name: rd.name || ORG_DEFAULTS.regionalDirector.name,
      designation: rd.designation || ORG_DEFAULTS.regionalDirector.designation,
      empId: rd.empId || "",
    },
    divisions: divisions.map((d) => ({
      code: String(d.code || "").trim(),
      name: String(d.name || "").trim(),
      chiefName: String(d.chiefName || "").trim(),
      chiefDesignation: String(d.chiefDesignation || "Division Chief").trim(),
      chiefEmpId: String(d.chiefEmpId || "").trim(),
      kind: d.kind === "unit" ? "unit" : "division",
      // Absent on every record written before section chiefs existed, so it is
      // normalised to an empty list rather than left undefined for the UI.
      sectionChiefs: Array.isArray(d.sectionChiefs)
        ? d.sectionChiefs
            .filter((sc) => String(sc?.section || "").trim())
            .map((sc) => ({
              section: String(sc.section).trim(),
              chiefName: String(sc.chiefName || "").trim(),
              chiefDesignation:
                String(sc.chiefDesignation || "Section Chief").trim() || "Section Chief",
              chiefEmpId: String(sc.chiefEmpId || "").trim(),
            }))
        : [],
    })),
    updatedAt: src.updatedAt || null,
  };
};

// @desc    Get organizational chart configuration
// @route   GET /api/settings/org-chart
// @access  Private (any authenticated user)
export const getOrgChartSettings = async (req, res) => {
  try {
    const s = await Settings.getSingleton();
    res.status(200).json({ success: true, data: normalizeOrgChart(s?.orgChart) });
  } catch (error) {
    // The chart must still render if settings are unreachable.
    res.status(200).json({ success: true, data: normalizeOrgChart(null) });
  }
};

// @desc    Update organizational chart configuration
// @route   PUT /api/settings/org-chart
// @access  Private (canAccessSettings)
export const updateOrgChartSettings = async (req, res) => {
  try {
    const b = req.body || {};
    const cur = normalizeOrgChart((await Settings.getSingleton())?.orgChart);
    const rd = b.regionalDirector || {};

    const str = (v, fallback = "") =>
      v === undefined || v === null ? fallback : String(v).trim();

    // A branch is only accepted when it carries a code; codes are the join key
    // between the chart and employee records, so a blank one would orphan staff.
    const incoming = Array.isArray(b.divisions) ? b.divisions : null;
    const divisions = (incoming || cur.divisions)
      .filter((d) => str(d?.code))
      .map((d) => {
        const prev = cur.divisions.find((c) => c.code === str(d.code)) || {};
        return {
          code: str(d.code),
          name: str(d.name, prev.name || ""),
          chiefName: str(d.chiefName, prev.chiefName || ""),
          chiefDesignation:
            str(d.chiefDesignation, prev.chiefDesignation || "") || "Division Chief",
          chiefEmpId: str(d.chiefEmpId, prev.chiefEmpId || ""),
          kind: d?.kind === "unit" ? "unit" : "division",
          // A section entry needs a section name for the same reason a branch
          // needs a code: the name is the join key to employee records, so a
          // blank one would describe nobody. Omitting `sectionChiefs` entirely
          // keeps what is stored, so a client that predates this field cannot
          // wipe it by round-tripping the rest of the chart.
          sectionChiefs: Array.isArray(d?.sectionChiefs)
            ? d.sectionChiefs
                .filter((sc) => str(sc?.section))
                .map((sc) => ({
                  section: str(sc.section),
                  chiefName: str(sc.chiefName),
                  chiefDesignation: str(sc.chiefDesignation) || "Section Chief",
                  chiefEmpId: str(sc.chiefEmpId),
                }))
            : prev.sectionChiefs || [],
        };
      });

    if (!divisions.length) {
      return res
        .status(400)
        .json({ success: false, message: "At least one division is required." });
    }

    const next = {
      title: str(b.title, cur.title) || ORG_DEFAULTS.title,
      regionalDirector: {
        name: str(rd.name, cur.regionalDirector.name),
        designation:
          str(rd.designation, cur.regionalDirector.designation) ||
          ORG_DEFAULTS.regionalDirector.designation,
        empId: str(rd.empId, cur.regionalDirector.empId),
      },
      divisions,
      updatedAt: new Date(),
    };

    const updated = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: { orgChart: next } },
      { new: true, upsert: true, runValidators: true }
    );
    try { setSettings(updated); } catch (_) {}
    try {
      await AuditLog.create({
        action: "settings:orgChart.updated",
        performedBy: req.user?.id || req.user?._id || null,
        performedByName: req.user?.name || req.user?.username || null,
        details: {
          divisions: divisions.map((d) => d.code),
          sectionChiefs: divisions.reduce((n, d) => n + (d.sectionChiefs?.length || 0), 0),
        },
      });
    } catch (_) {}

    res.json({ success: true, data: normalizeOrgChart(updated.orgChart) });
  } catch (error) {
    console.error("updateOrgChartSettings error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to update organizational chart settings" });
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
