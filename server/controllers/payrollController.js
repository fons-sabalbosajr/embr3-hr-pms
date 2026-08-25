import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import mongoose from "mongoose";

import DTRData from "../models/DTRData.js";
import DTRLog from "../models/DTRLog.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import LocalHoliday from "../models/LocalHoliday.js";
import Training from "../models/Training.js";
import Suspension from "../models/Suspension.js";
import WorkFromHome from "../models/WorkFromHome.js";
import WfhGroup from "../models/WfhGroup.js";
import DeductionType from "../models/DeductionType.js";
import Settings from "../models/Settings.js";
import PayrollComputation from "../models/PayrollComputation.js";
import DTRResolution from "../models/DTRResolution.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import { resolveTimePunchesRaw } from "../utils/resolveTimePunches.js";
import {
  resolveTimekeepingSettings,
  computeEmployeePayroll,
} from "../utils/payrollEngine.js";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(customParseFormat);

const LOCAL_TZ = "Asia/Manila";

// Normalize a "Last, First" name the same way the Employee/DTRLog models do.
const normalizeName = (name) => {
  if (!name) return null;
  let s = String(name).toLowerCase().trim();
  if (s.includes(",")) {
    const parts = s.split(",");
    const left = parts.shift().trim();
    const right = parts.join(" ").trim();
    s = (right + " " + left).trim();
  }
  s = s.replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g, " ");
  s = s.replace(/[^a-z0-9\s]/g, " ");
  return s.replace(/\s+/g, " ").trim();
};

const normalizeAcNo = (v) => String(v || "").replace(/\D/g, "").replace(/^0+/, "");

const dateKeyOf = (d) => dayjs(d).tz(LOCAL_TZ).format("YYYY-MM-DD");

/**
 * Resolve the cut-off range from either an explicit start/end or a DTRData id.
 * @returns {Promise<{start:Date,end:Date,label:string,dtrDataId:string|null}>}
 */
async function resolveCutoff({ cutoffStart, cutoffEnd, dtrDataId }) {
  if (dtrDataId && mongoose.Types.ObjectId.isValid(dtrDataId)) {
    const rec = await DTRData.findById(dtrDataId).lean();
    if (rec?.DTR_Cut_Off?.start && rec?.DTR_Cut_Off?.end) {
      return {
        start: new Date(rec.DTR_Cut_Off.start),
        end: new Date(rec.DTR_Cut_Off.end),
        label: rec.DTR_Record_Name || "",
        dtrDataId: String(rec._id),
      };
    }
  }
  if (cutoffStart && cutoffEnd) {
    const start = new Date(cutoffStart);
    const end = new Date(cutoffEnd);
    if (!isNaN(start) && !isNaN(end)) {
      return { start, end, label: "", dtrDataId: null };
    }
  }
  return null;
}

/**
 * Core routine: compute payroll rows for a cut-off and a set of filters.
 * Shared by preview, save and report endpoints.
 */
async function buildPayrollRows({ cutoff, filters = {} }) {
  const settings = await Settings.getSingleton();
  const tk = resolveTimekeepingSettings(settings);

  const rangeStart = dayjs(cutoff.start).tz(LOCAL_TZ).startOf("day").toDate();
  const rangeEnd = dayjs(cutoff.end).tz(LOCAL_TZ).endOf("day").toDate();

  // ── Employees (with optional filters) ──
  const empQuery = {};
  if (!filters.includeResigned) empQuery.isResigned = { $ne: true };
  if (filters.division) empQuery.division = filters.division;
  if (filters.sectionOrUnit) empQuery.sectionOrUnit = filters.sectionOrUnit;
  if (filters.empType) empQuery.empType = filters.empType;
  if (Array.isArray(filters.employeeIds) && filters.employeeIds.length) {
    empQuery._id = {
      $in: filters.employeeIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id)),
    };
  }
  const employees = await Employee.find(empQuery).lean();
  if (!employees.length) return { rows: [], meta: { settings: tk } };

  // ── AC-No -> employee map ──
  const employeeByAcNo = new Map();
  const employeeByNormName = new Map();
  for (const emp of employees) {
    const primary = normalizeAcNo(emp.empId);
    if (primary) employeeByAcNo.set(primary, emp);
    if (Array.isArray(emp.alternateEmpIds)) {
      for (const alt of emp.alternateEmpIds) {
        const n = normalizeAcNo(alt);
        if (n && !employeeByAcNo.has(n)) employeeByAcNo.set(n, emp);
      }
    }
    const nn = emp.normalizedName || normalizeName(emp.name);
    if (nn) employeeByNormName.set(nn, emp);
  }

  // ── DTR logs in range for these employees ──
  const acNos = Array.from(employeeByAcNo.keys());
  const logs = acNos.length
    ? await DTRLog.find({
        normalizedAcNo: { $in: acNos },
        Time: { $gte: rangeStart, $lte: rangeEnd },
      })
        .sort({ Time: 1 })
        .lean()
    : [];

  // Biometric coverage within the selected cut-off (for UI validation/warnings).
  const biometricMeta = {
    logCount: logs.length,
    hasData: logs.length > 0,
    firstLog: logs.length ? logs[0].Time : null,
    lastLog: logs.length ? logs[logs.length - 1].Time : null,
    rangeStart,
    rangeEnd,
  };

  // Group logs by employee _id -> dateKey -> [logs]
  const logsByEmp = new Map();
  for (const log of logs) {
    const acNo = normalizeAcNo(log.normalizedAcNo || log["AC-No"]);
    const emp = employeeByAcNo.get(acNo);
    if (!emp) continue;
    const empKey = String(emp._id);
    if (!logsByEmp.has(empKey)) logsByEmp.set(empKey, new Map());
    const byDate = logsByEmp.get(empKey);
    const dk = dateKeyOf(log.Time);
    if (!byDate.has(dk)) byDate.set(dk, []);
    byDate.get(dk).push(log);
  }

  // ── Salaries ──
  const salaries = await EmployeeSalary.find({
    employeeId: { $in: employees.map((e) => e._id) },
  }).lean();
  const salaryByEmp = new Map(salaries.map((s) => [String(s.employeeId), s]));

  // ── Special-day classification ──
  // Priority when days overlap: suspension > national holiday > local holiday > training > wfh.
  const PRIORITY = { suspension: 1, nationalHoliday: 2, localHoliday: 3, training: 4, wfh: 5 };
  const rangeStartKey = dateKeyOf(rangeStart);
  const rangeEndKey = dateKeyOf(rangeEnd);
  const inRange = (dk) => dk >= rangeStartKey && dk <= rangeEndKey;
  const setSpecial = (map, dk, type, label, detail) => {
    const cur = map.get(dk);
    if (!cur || PRIORITY[type] < PRIORITY[cur.type]) {
      map.set(dk, { type, label: label || cur?.label || "", detail: detail || cur?.detail || "" });
    }
  };
  const expandRange = (startD, endD, cb) => {
    const s = dayjs(startD).tz(LOCAL_TZ).startOf("day");
    const e = endD ? dayjs(endD).tz(LOCAL_TZ).startOf("day") : s;
    for (let d = s; d.isBefore(e) || d.isSame(e, "day"); d = d.add(1, "day")) cb(d.format("YYYY-MM-DD"));
  };

  // Global special days that apply to every employee.
  const globalSpecial = new Map(); // dateKey -> { type, label }

  // Local holidays (encoded)
  const localHolidays = await LocalHoliday.find({
    $or: [
      { date: { $gte: rangeStart, $lte: rangeEnd } },
      { endDate: { $gte: rangeStart, $lte: rangeEnd } },
      { date: { $lte: rangeStart }, endDate: { $gte: rangeEnd } },
    ],
  }).lean();
  for (const h of localHolidays) {
    expandRange(h.date, h.endDate, (dk) => { if (inRange(dk)) setSpecial(globalSpecial, dk, "localHoliday", h.name, h.name); });
  }

  // Suspension days (encoded, active only)
  const suspensions = await Suspension.find({
    active: { $ne: false },
    $or: [
      { date: { $gte: rangeStart, $lte: rangeEnd } },
      { endDate: { $gte: rangeStart, $lte: rangeEnd } },
      { date: { $lte: rangeStart }, endDate: { $gte: rangeEnd } },
    ],
  }).lean();
  for (const s of suspensions) {
    // Prefer an official reference (RSO/MC/Memorandum No.) when available, else the title.
    const refLabel = s.referenceNo
      ? `${s.referenceType ? `${s.referenceType} ` : ""}No. ${s.referenceNo}`
      : s.title;
    expandRange(s.date, s.endDate, (dk) => { if (inRange(dk)) setSpecial(globalSpecial, dk, "suspension", refLabel, s.title); });
  }

  // National holidays — provided by the client's PH holiday calendar (date-holidays).
  const nationalHolidays = Array.isArray(filters.nationalHolidays) ? filters.nationalHolidays : [];
  for (const nh of nationalHolidays) {
    const raw = typeof nh === "string" ? nh : nh?.date;
    if (!raw) continue;
    const dk = dayjs(raw).tz(LOCAL_TZ).format("YYYY-MM-DD");
    const nm = (typeof nh === "object" && nh?.name) || "National Holiday";
    if (inRange(dk)) setSpecial(globalSpecial, dk, "nationalHoliday", nm, nm);
  }

  // ── Per-employee overlays: trainings + WFH ──
  // empId string -> employee (for WFH matching, which stores Employee.empId strings)
  const employeeByEmpIdStr = new Map();
  for (const emp of employees) {
    if (emp.empId) employeeByEmpIdStr.set(String(emp.empId), emp);
    for (const alt of emp.alternateEmpIds || []) employeeByEmpIdStr.set(String(alt), emp);
  }

  const trainingByEmp = new Map(); // empKey -> Map(dateKey -> { label, detail })
  const wfhByEmp = new Map(); // empKey -> Map(dateKey -> { label, detail })
  const addOverlay = (map, emp, dk, label, detail) => {
    if (!emp || !inRange(dk)) return;
    const k = String(emp._id);
    if (!map.has(k)) map.set(k, new Map());
    if (!map.get(k).has(dk)) map.get(k).set(dk, { label: label || "", detail: detail || "" });
  };

  const trainings = await Training.find({
    trainingDate: { $gte: rangeStart, $lte: rangeEnd },
  }).lean();
  for (const t of trainings) {
    // Prefer an official reference (RSO/IIS transaction No.) when available, else the title.
    const tLabel = t.iisTransaction ? `RSO No. ${t.iisTransaction}` : t.name || "Training";
    for (const p of t.participants || []) {
      let emp = null;
      if (p.empId) emp = employeeByAcNo.get(normalizeAcNo(p.empId)) || employeeByEmpIdStr.get(String(p.empId));
      if (!emp && p.name) emp = employeeByNormName.get(normalizeName(p.name));
      if (!emp) continue;
      if (Array.isArray(p.attendanceDates) && p.attendanceDates.length) {
        for (const dt of p.attendanceDates) addOverlay(trainingByEmp, emp, dateKeyOf(dt), tLabel, t.name || "Training");
      } else if (Array.isArray(t.trainingDate) && t.trainingDate.length) {
        // Legacy record without per-participant attendanceDates: overlay every
        // day in the range, not just the start/end points.
        expandRange(t.trainingDate[0], t.trainingDate[1], (dk) => addOverlay(trainingByEmp, emp, dk, tLabel, t.name || "Training"));
      }
    }
  }

  // Individual WFH records
  const wfhRecords = await WorkFromHome.find({
    active: { $ne: false },
    $or: [
      { date: { $gte: rangeStart, $lte: rangeEnd } },
      { endDate: { $gte: rangeStart, $lte: rangeEnd } },
      { date: { $lte: rangeStart }, endDate: { $gte: rangeEnd } },
    ],
  }).lean();
  for (const w of wfhRecords) {
    const emp = employeeByEmpIdStr.get(String(w.empId)) || employeeByAcNo.get(normalizeAcNo(w.empId));
    if (!emp) continue;
    expandRange(w.date, w.endDate, (dk) => addOverlay(wfhByEmp, emp, dk, "Work From Home", w.notes || ""));
  }

  // WFH group records
  const wfhGroups = await WfhGroup.find({
    active: { $ne: false },
    startDate: { $lte: rangeEnd },
    endDate: { $gte: rangeStart },
  }).lean();
  for (const g of wfhGroups) {
    for (const m of g.members || []) {
      const emp = employeeByEmpIdStr.get(String(m.empId)) || employeeByAcNo.get(normalizeAcNo(m.empId));
      if (!emp) continue;
      expandRange(g.startDate, g.endDate, (dk) => addOverlay(wfhByEmp, emp, dk, "Work From Home", g.name || ""));
    }
  }

  // ── DTR resolutions (manual HR corrections, Flash Fill, blank overrides) ──
  // These are merged into the biometric punches so the payroll Daily Breakdown
  // reflects the SAME finalized data as View DTR / the generated form. Data
  // source priority: manual HR correction > uploaded biometric > Flash Fill >
  // intentional blank > missing/absent.
  const resByEmp = new Map(); // empKey -> Map(dateKey -> resolution)
  try {
    const empIdStrs = [];
    for (const emp of employees) {
      if (emp.empId) empIdStrs.push(String(emp.empId));
      for (const alt of emp.alternateEmpIds || []) empIdStrs.push(String(alt));
    }
    if (empIdStrs.length) {
      const resolutionDocs = await DTRResolution.find({
        empId: { $in: [...new Set(empIdStrs)] },
        dateKey: { $gte: rangeStartKey, $lte: rangeEndKey },
      }).lean();
      // Rank so the most authoritative resolution per (employee, date) wins when
      // duplicates exist across multiple DTR records: manual > blank > Flash Fill.
      const rankOf = (r) => (r.blank ? 2 : r.source === "manual" ? 3 : 1);
      for (const r of resolutionDocs) {
        const emp =
          employeeByEmpIdStr.get(String(r.empId)) ||
          employeeByAcNo.get(normalizeAcNo(r.empId));
        if (!emp) continue;
        const k = String(emp._id);
        if (!resByEmp.has(k)) resByEmp.set(k, new Map());
        const cur = resByEmp.get(k).get(r.dateKey);
        if (!cur || rankOf(r) >= rankOf(cur)) resByEmp.get(k).set(r.dateKey, r);
      }
    }
  } catch (e) {
    console.warn("payroll: failed to merge DTR resolutions", e?.message);
  }

  // Parse a resolution time string ("h:mm A") into a Date on the given day.
  const parseResolutionTime = (dateKey, timeStr) => {
    if (!timeStr) return null;
    const dt = dayjs.tz(`${dateKey} ${String(timeStr).trim()}`, "YYYY-MM-DD h:mm A", LOCAL_TZ);
    return dt.isValid() ? dt.toDate() : null;
  };
  const punchesFromResolution = (dateKey, r) => ({
    timeIn: parseResolutionTime(dateKey, r.timeIn),
    breakOut: parseResolutionTime(dateKey, r.breakOut),
    breakIn: parseResolutionTime(dateKey, r.breakIn),
    timeOut: parseResolutionTime(dateKey, r.timeOut),
  });
  const hasAnyPunch = (p) => !!(p && (p.timeIn || p.breakOut || p.breakIn || p.timeOut));

  // ── Deduction rules (default/mandatory system deductions + employee-specific) ──
  const deductionTypes = await DeductionType.find({ type: "deduction" }).lean();

  // ── Per-employee configured deductions (e.g. individual SSS) ──
  // Only ACTIVE records whose effective date has passed (or is unset) apply, so
  // historical/future entries never affect the current run. Grouped by employee.
  const empDeductionsByEmp = new Map(); // empKey -> [EmployeeDeduction]
  try {
    const empDeds = await EmployeeDeduction.find({
      employeeId: { $in: employees.map((e) => e._id) },
      active: { $ne: false },
    }).lean();
    for (const d of empDeds) {
      if (d.effectiveDate && new Date(d.effectiveDate) > rangeEnd) continue; // not yet effective
      const k = String(d.employeeId);
      if (!empDeductionsByEmp.has(k)) empDeductionsByEmp.set(k, []);
      empDeductionsByEmp.get(k).push(d);
    }
  } catch (e) {
    console.warn("payroll: failed to load per-employee deductions", e?.message);
  }

  const buildDeductionRules = (salary, emp) => {
    const rules = [];
    for (const dt of deductionTypes) {
      if (dt.enabled === false) continue;
      if (!dt.isDefault) continue; // only mandatory/default deductions auto-apply
      if (dt.applicableTo && dt.applicableTo !== "Both" && salary?.salaryType && dt.applicableTo !== salary.salaryType) continue;
      const method = dt.calculationType === "percentage" ? "percentage" : "fixed";
      rules.push({
        name: dt.name,
        category: dt.name,
        method,
        amount: Number(dt.amount) || 0,
        percentage: Number(dt.percentage) || 0,
        source: "system",
      });
    }
    // Per-employee configured deductions (individual SSS, cash advances, etc.).
    for (const d of empDeductionsByEmp.get(String(emp?._id)) || []) {
      rules.push({
        name: d.name,
        category: d.category || "Employee",
        method: d.calculationType === "percentage" ? "percentage" : "fixed",
        amount: Number(d.amount) || 0,
        percentage: Number(d.percentage) || 0,
        source: "employee",
      });
    }
    // Legacy simple per-salary deductions (name + amount).
    for (const d of salary?.deductions || []) {
      if (d && d.name) rules.push({ name: d.name, category: "Employee", method: "fixed", amount: Number(d.amount) || 0, source: "employee" });
    }
    return rules;
  };

  // ── Compute per employee ──
  const rows = employees.map((emp) => {
    const empKey = String(emp._id);
    const byDate = logsByEmp.get(empKey) || new Map();
    const punchesByDate = new Map();
    for (const [dk, dayLogs] of byDate.entries()) {
      punchesByDate.set(dk, resolveTimePunchesRaw(dayLogs, { defaultBreak: true }));
    }

    // Merge saved resolutions over the biometric punches, honouring the data
    // source priority (manual correction > uploaded biometric > Flash Fill >
    // intentional blank). Uploaded biometric always wins over Flash Fill/blank.
    const empRes = resByEmp.get(empKey);
    if (empRes) {
      for (const [dk, r] of empRes) {
        if (!inRange(dk)) continue;
        const hasBiometric = hasAnyPunch(punchesByDate.get(dk));
        if (r.source === "manual" && !r.blank) {
          // Manual HR correction: overrides biometric.
          punchesByDate.set(dk, punchesFromResolution(dk, r));
        } else if (!hasBiometric) {
          // No uploaded biometric for this day → fall back to Flash Fill; a blank
          // override just leaves the day empty (treated as absent by payroll).
          punchesByDate.set(
            dk,
            r.blank
              ? { timeIn: null, breakOut: null, breakIn: null, timeOut: null }
              : punchesFromResolution(dk, r)
          );
        }
      }
    }

    // Build per-employee special-day map (global + overlays, respecting priority).
    const specialByDate = new Map();
    for (const [dk, v] of globalSpecial) specialByDate.set(dk, { ...v });
    for (const [dk, o] of trainingByEmp.get(empKey) || new Map()) setSpecial(specialByDate, dk, "training", o.label, o.detail);
    for (const [dk, o] of wfhByEmp.get(empKey) || new Map()) setSpecial(specialByDate, dk, "wfh", o.label, o.detail);

    const salary = salaryByEmp.get(empKey) || null;
    return computeEmployeePayroll({
      employee: emp,
      punchesByDate,
      salary,
      specialByDate,
      tk,
      cutoff,
      deductionRules: buildDeductionRules(salary, emp),
    });
  });

  rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

  return {
    rows,
    meta: {
      settings: tk,
      cutoff: {
        start: cutoff.start,
        end: cutoff.end,
        label: cutoff.label,
      },
      biometric: biometricMeta,
      specialDays: Array.from(globalSpecial.entries()).map(([date, v]) => ({ date, ...v })),
      employeeCount: rows.length,
    },
  };
}

// @desc   Compute payroll (preview, not persisted)
// @route  POST /api/payroll/preview
// @access Private (canViewPayroll)
export const previewPayroll = async (req, res) => {
  try {
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const cutoff = await resolveCutoff(body);
    if (!cutoff) {
      return res.status(400).json({
        success: false,
        message: "A valid cut-off (cutoffStart & cutoffEnd, or dtrDataId) is required.",
      });
    }
    const filters = {
      includeResigned: body.includeResigned === true || body.includeResigned === "true",
      division: body.division || null,
      sectionOrUnit: body.sectionOrUnit || null,
      empType: body.empType || null,
      nationalHolidays: Array.isArray(body.nationalHolidays) ? body.nationalHolidays : [],
      employeeIds: Array.isArray(body.employeeIds)
        ? body.employeeIds
        : body.employeeIds
        ? String(body.employeeIds).split(",").map((s) => s.trim()).filter(Boolean)
        : [],
    };
    cutoff.dtrDataIdRef = cutoff.dtrDataId;
    const result = await buildPayrollRows({ cutoff, filters });
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error("previewPayroll error:", error);
    return res.status(500).json({ success: false, message: "Failed to compute payroll", error: error.message });
  }
};

// @desc   Compute + persist payroll computations for a cut-off
// @route  POST /api/payroll/save
// @access Private (canProcessDTR)
export const savePayroll = async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    const cutoff = await resolveCutoff(body);
    if (!cutoff) {
      return res.status(400).json({ success: false, message: "A valid cut-off is required." });
    }
    const filters = {
      includeResigned: body.includeResigned === true,
      division: body.division || null,
      sectionOrUnit: body.sectionOrUnit || null,
      empType: body.empType || null,
      nationalHolidays: Array.isArray(body.nationalHolidays) ? body.nationalHolidays : [],
      employeeIds: Array.isArray(body.employeeIds) ? body.employeeIds : [],
    };
    const { rows, meta } = await buildPayrollRows({ cutoff, filters });

    const settings = await Settings.getSingleton();
    const tk = resolveTimekeepingSettings(settings);

    const saved = [];
    const skipped = [];
    for (const row of rows) {
      if (row.disabled) {
        skipped.push({ empId: row.empId, name: row.name, reason: row.reason });
        continue;
      }
      const doc = await PayrollComputation.findOneAndUpdate(
        { employeeId: row.employeeId, "cutoff.start": cutoff.start, "cutoff.end": cutoff.end },
        {
          $set: {
            employeeId: row.employeeId,
            empId: row.empId,
            empNo: row.empNo,
            name: row.name,
            position: row.position,
            division: row.division,
            sectionOrUnit: row.sectionOrUnit,
            salaryType: row.salaryType,
            cutoff: { start: cutoff.start, end: cutoff.end, label: cutoff.label },
            dtrDataId: cutoff.dtrDataId || undefined,
            numWorkingDays: row.numWorkingDays,
            requiredMinutesPerDay: row.requiredMinutesPerDay,
            totalRenderedMinutes: row.totalRenderedMinutes,
            totalDeductionMinutes: row.totalDeductionMinutes,
            lateMinutes: row.lateMinutes,
            undertimeMinutes: row.undertimeMinutes,
            overtimeMinutes: row.overtimeMinutes,
            absentDays: row.absentDays,
            incompleteDays: row.incompleteDays,
            holidayDays: row.holidayDays,
            trainingDays: row.trainingDays,
            suspensionDays: row.suspensionDays,
            wfhDays: row.wfhDays,
            restDays: row.restDays,
            monthlyRate: row.monthlyRate,
            dailyRate: row.dailyRate,
            hourlyRate: row.hourlyRate,
            grossCutOffPay: row.grossCutOffPay,
            cutoffBaseSalary: row.cutoffBaseSalary,
            factor: row.factor,
            earnedGross: row.earnedGross,
            grossCutoffSalary: row.grossCutoffSalary,
            attendanceDeduction: row.attendanceDeduction,
            taxRatePercent: row.taxRatePercent,
            taxAmount: row.taxAmount,
            deductions: row.deductions,
            totalConfiguredDeductions: row.totalConfiguredDeductions,
            totalDeductions: row.totalDeductions,
            netPay: row.netPay,
            netCutoffSalary: row.netCutoffSalary,
            status: row.status,
            remarks: row.remarks,
            days: row.days,
            settingsSnapshot: tk,
            computedBy: req.user?.id || req.user?._id || null,
            computedByName: req.user?.name || req.user?.username || null,
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      saved.push(doc);
    }

    return res.json({ success: true, savedCount: saved.length, skipped, meta });
  } catch (error) {
    console.error("savePayroll error:", error);
    return res.status(500).json({ success: false, message: "Failed to save payroll", error: error.message });
  }
};

// @desc   List saved payroll computations
// @route  GET /api/payroll/computations
// @access Private (canViewPayroll)
export const listComputations = async (req, res) => {
  try {
    const { cutoffStart, cutoffEnd, employeeId, division, sectionOrUnit, status } = req.query;
    const q = {};
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) q.employeeId = employeeId;
    if (division) q.division = division;
    if (sectionOrUnit) q.sectionOrUnit = sectionOrUnit;
    if (status) q.status = status;
    if (cutoffStart && cutoffEnd) {
      q["cutoff.start"] = { $gte: new Date(cutoffStart) };
      q["cutoff.end"] = { $lte: new Date(cutoffEnd) };
    }
    const docs = await PayrollComputation.find(q).sort({ name: 1 }).lean();
    return res.json({ success: true, data: docs });
  } catch (error) {
    console.error("listComputations error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch computations", error: error.message });
  }
};

// @desc   Get one saved computation by id
// @route  GET /api/payroll/computations/:id
// @access Private (canViewPayroll)
export const getComputation = async (req, res) => {
  try {
    const doc = await PayrollComputation.findById(req.params.id).lean();
    if (!doc) return res.status(404).json({ success: false, message: "Computation not found" });
    return res.json({ success: true, data: doc });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to fetch computation", error: error.message });
  }
};

// @desc   Delete a saved computation
// @route  DELETE /api/payroll/computations/:id
// @access Private (canProcessDTR)
export const deleteComputation = async (req, res) => {
  try {
    const doc = await PayrollComputation.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Computation not found" });
    return res.json({ success: true, message: "Computation deleted" });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to delete computation", error: error.message });
  }
};

// @desc   Compute payroll for a single employee (used by the employee profile modal)
// @route  GET /api/payroll/employee/:employeeId
// @access Private (canViewPayroll)
export const computeForEmployee = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: "Invalid employee id" });
    }
    const cutoff = await resolveCutoff(req.query);
    if (!cutoff) {
      return res.status(400).json({ success: false, message: "A valid cut-off is required." });
    }
    const { rows, meta } = await buildPayrollRows({
      cutoff,
      filters: {
        employeeIds: [employeeId],
        includeResigned: true,
        nationalHolidays: (() => {
          const nh = req.query.nationalHolidays;
          if (Array.isArray(nh)) return nh;
          if (typeof nh === "string" && nh) return nh.split(",").map((s) => s.trim()).filter(Boolean);
          return req.body?.nationalHolidays || [];
        })(),
      },
    });
    const row = rows[0] || null;
    if (!row) return res.status(404).json({ success: false, message: "Employee not found" });
    return res.json({ success: true, data: row, meta });
  } catch (error) {
    console.error("computeForEmployee error:", error);
    return res.status(500).json({ success: false, message: "Failed to compute payroll", error: error.message });
  }
};
