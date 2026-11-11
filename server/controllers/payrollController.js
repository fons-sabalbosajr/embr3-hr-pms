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
import LeaveOffset from "../models/LeaveOffset.js";
import { resolveTimePunchesRaw } from "../utils/resolveTimePunches.js";
import {
  resolveTimekeepingSettings,
  computeEmployeePayroll,
  computePremiumAccrual,
  computeSalaryEquivalence,
} from "../utils/payrollEngine.js";
import {
  resolvePayrollSettings,
  OVERRIDABLE_FIELDS,
  isLockedState,
  isProtectedState,
} from "../utils/payrollSettings.js";
import { recordAudit } from "../utils/auditHelper.js";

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
/**
 * @param {object}  args
 * @param {object}  args.cutoff
 * @param {object}  args.filters
 * @param {boolean} args.applyOverrides  layer the overrides already saved on the
 *        PayrollComputation record (so a preview matches what HR will save).
 * @param {Array|null} args.overrideSet  an explicit override set to apply
 *        instead of the persisted one — used when re-running the engine after an
 *        override is added or removed.
 */
// Exported for the payslip self-service (payslipSelfServiceController.js), which
// must compute through this same path rather than a second implementation.
export async function buildPayrollRows({
  cutoff,
  filters = {},
  applyOverrides = true,
  overrideSet = null,
}) {
  const settings = await Settings.getSingleton();
  const tk = resolveTimekeepingSettings(settings);
  const pr = resolvePayrollSettings(settings);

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
  if (!employees.length) return { rows: [], meta: { settings: tk, payrollRules: pr } };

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

  // National holidays — provided by the client's PH holiday calendar (Nager.Date API).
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

  // ── Which cut-off of the month is this payroll range? ─────────────────────
  // Deductions can be configured to come off the 1st or the 2nd cut-off only
  // (COS contributions and loans are typically collected once a month, so
  // applying them to both would double-deduct). Derived from the range itself:
  //   • a range starting on or before the 15th  -> first cut-off
  //   • a range starting on or after the 16th   -> second cut-off
  //   • a range spanning a whole month          -> BOTH apply
  const periodCutoffSlots = (() => {
    const start = dayjs(rangeStart).tz(LOCAL_TZ);
    const end = dayjs(rangeEnd).tz(LOCAL_TZ);
    const spansWholeMonth =
      start.date() <= 1 && end.date() >= end.daysInMonth() && start.isSame(end, "month");
    // A range longer than ~3 weeks is a whole-month (or longer) run whatever the
    // exact boundaries, so both once-a-month deductions belong in it.
    const longRange = end.diff(start, "day") >= 20;
    if (spansWholeMonth || longRange) return new Set(["every", "first", "second"]);
    return new Set(["every", start.date() >= 16 ? "second" : "first"]);
  })();

  /** Does a deduction configured for `when` apply to this payroll range? */
  const appliesToThisCutoff = (when) => periodCutoffSlots.has(when || "every");

  // Deduction names are matched case- and space-insensitively so "Pag-IBIG",
  // "PAG-IBIG" and "Pag-ibig " are one deduction, not three.
  const dedKey = (name) => String(name || "").toLowerCase().replace(/[\s._-]+/g, "");

  const buildDeductionRules = (salary, emp) => {
    // An employee-specific amount REPLACES the catalog default of the same name
    // rather than stacking on it. Previously both were applied, so an employee
    // with their own "Pag-IBIG" record on top of the default "Pag-IBIG" lost
    // the deduction twice — a quiet 50 / 100 peso shortfall in net pay that
    // never showed up as an error.
    const employeeRules = [];
    for (const d of empDeductionsByEmp.get(String(emp?._id)) || []) {
      if (!appliesToThisCutoff(d.cutoffApplication)) continue;
      employeeRules.push({
        name: d.name,
        category: d.category || "Employee",
        method: d.calculationType === "percentage" ? "percentage" : "fixed",
        amount: Number(d.amount) || 0,
        percentage: Number(d.percentage) || 0,
        cutoffApplication: d.cutoffApplication || "every",
        source: "employee",
      });
    }
    // Legacy simple per-salary deductions (name + amount) — only when the same
    // deduction has not since been configured on the Deductions page.
    for (const d of salary?.deductions || []) {
      if (!d || !d.name) continue;
      if (employeeRules.some((r) => dedKey(r.name) === dedKey(d.name))) continue;
      employeeRules.push({ name: d.name, category: "Employee", method: "fixed", amount: Number(d.amount) || 0, source: "employee" });
    }
    const overriddenByEmployee = new Set(employeeRules.map((r) => dedKey(r.name)));

    const rules = [];
    for (const dt of deductionTypes) {
      if (dt.enabled === false) continue;
      if (!dt.isDefault) continue; // only mandatory/default deductions auto-apply
      if (dt.applicableTo && dt.applicableTo !== "Both" && salary?.salaryType && dt.applicableTo !== salary.salaryType) continue;
      if (!appliesToThisCutoff(dt.cutoffApplication)) continue;
      if (overriddenByEmployee.has(dedKey(dt.name))) continue; // employee's own figure wins
      const method = dt.calculationType === "percentage" ? "percentage" : "fixed";
      rules.push({
        name: dt.name,
        category: dt.name,
        method,
        amount: Number(dt.amount) || 0,
        percentage: Number(dt.percentage) || 0,
        cutoffApplication: dt.cutoffApplication || "every",
        source: "system",
      });
    }
    return [...rules, ...employeeRules];
  };

  // ── Approved leaves and offsets (CTO) ────────────────────────────────────
  // Fed to the engine as DAY MARKERS ("LEAVE" / "CTO"), which is the same
  // mechanism a marker typed on the DTR uses — so a filed leave and a hand-typed
  // one are treated identically and there is no second computation path. Their
  // paid/unpaid treatment stays configurable in Payroll Settings › Attendance.
  //
  // Only APPROVED and ACTIVE records count: a pending or rejected filing is
  // recorded and visible in the UI but must not move a payroll figure.
  const leaveByEmp = new Map(); // empKey -> Map(dateKey -> marker)
  try {
    const empIdStrs = new Set();
    for (const emp of employees) {
      if (emp.empId) empIdStrs.add(String(emp.empId));
      for (const alt of emp.alternateEmpIds || []) empIdStrs.add(String(alt));
    }
    if (empIdStrs.size) {
      const leaveDocs = await LeaveOffset.find({
        empId: { $in: [...empIdStrs] },
        status: "Approved",
        active: { $ne: false },
        // Overlaps the range: starts on or before the range end, and ends on or
        // after the range start (a single-day record has no endDate).
        date: { $lte: rangeEnd },
        $or: [{ endDate: { $gte: rangeStart } }, { endDate: null }, { endDate: { $exists: false } }],
      }).lean();

      for (const lv of leaveDocs) {
        const emp =
          employeeByEmpIdStr.get(String(lv.empId)) ||
          employeeByAcNo.get(normalizeAcNo(lv.empId));
        if (!emp) continue;
        // An UNPAID leave must not be marked as a paid day — leaving it unmarked
        // lets the ordinary absence rules apply, which is the correct treatment.
        if (lv.withPay === false) continue;
        const marker = lv.kind === "offset" ? "CTO" : "LEAVE";
        const k = String(emp._id);
        if (!leaveByEmp.has(k)) leaveByEmp.set(k, new Map());
        expandRange(lv.date, lv.endDate, (dk) => {
          if (inRange(dk)) leaveByEmp.get(k).set(dk, marker);
        });
      }
    }
  } catch (e) {
    console.warn("payroll: failed to load leaves / offsets", e?.message);
  }

  // ── Saved records for this exact cut-off: source of HR overrides + lifecycle ──
  // Overrides live on the persisted PayrollComputation, so a preview shows the
  // same numbers HR will see after saving (single authoritative path).
  const savedByEmp = new Map();
  try {
    const savedDocs = await PayrollComputation.find({
      employeeId: { $in: employees.map((e) => e._id) },
      "cutoff.start": cutoff.start,
      "cutoff.end": cutoff.end,
    })
      // salaryStale is part of this projection because the row renders it. A
      // field left out here reads as absent rather than as an error, which is
      // exactly how the "Salary changed" tag silently never appeared.
      .select("employeeId overrides status lockedAt approvedAt salaryStale hrRemarks hrRemarksBy hrRemarksAt")
      .lean();
    for (const d of savedDocs) savedByEmp.set(String(d.employeeId), d);
  } catch (e) {
    console.warn("payroll: failed to load saved computations", e?.message);
  }

  // ── Premium accrual (PREMIUM sheet: rate% of pay released in the period) ──
  // Only computed when premium is enabled, and only from ALREADY SAVED cut-offs
  // in the same payroll year, so the figure is reproducible and never recursive.
  const premiumByEmp = new Map();
  if (pr.premiumEnabled) {
    try {
      const yearStart = dayjs(cutoff.start).tz(LOCAL_TZ).startOf("year").toDate();
      const priorDocs = await PayrollComputation.find({
        employeeId: { $in: employees.map((e) => e._id) },
        "cutoff.start": { $gte: yearStart, $lt: rangeStart },
      })
        .select("employeeId netPay")
        .lean();
      const byEmp = new Map();
      for (const d of priorDocs) {
        const k = String(d.employeeId);
        if (!byEmp.has(k)) byEmp.set(k, []);
        byEmp.get(k).push(Number(d.netPay) || 0);
      }
      for (const [k, amounts] of byEmp) {
        premiumByEmp.set(k, computePremiumAccrual(amounts, pr));
      }
    } catch (e) {
      console.warn("payroll: failed to compute premium accrual", e?.message);
    }
  }

  // ── Compute per employee ──
  const rows = employees.map((emp) => {
    const empKey = String(emp._id);
    const byDate = logsByEmp.get(empKey) || new Map();
    const punchesByDate = new Map();
    for (const [dk, dayLogs] of byDate.entries()) {
      punchesByDate.set(dk, resolveTimePunchesRaw(dayLogs, { defaultBreak: true }));
    }

    // HR-entered day markers (workbook DTR!B: ABSENT / HOLIDAY / RSO / CTO …).
    // The payroll engine classifies the day from these, so a day HR marked
    // "CTO" is paid instead of being deducted as an absence.
    const statusByDate = new Map();
    // Approved leaves / offsets seed the markers first. An explicit DTR marker
    // for the same day overwrites this below: that is the more specific,
    // per-day HR action and should win over the filed range.
    for (const [dk, marker] of leaveByEmp.get(empKey) || new Map()) {
      statusByDate.set(dk, marker);
    }
    // Where each day's four punches actually came from, so payroll can report it
    // (and so HR can see which days rest on a Flash Fill rather than a raw scan).
    const sourceByDate = new Map();

    // ── Merge saved DTR resolutions over the biometric punches ───────────────
    // FIELD-LEVEL override semantics, matching exactly what the generated DTR
    // form does (front-end/utils/generateDTRpdf.js -> applyResolutionToDay):
    // each of the four punches is taken from the resolution when the resolution
    // supplies it, and from the uploaded biometric otherwise.
    //
    // This previously used whole-day, source-gated semantics: a non-manual
    // resolution was applied ONLY when the day had no biometric punch at all.
    // Flash Fill exists precisely to complete days whose scan is PARTIAL (it
    // targets every day missing a Time In or Time Out), and it saves its entries
    // with source "biometric" — so on exactly those days payroll discarded the
    // fill, saw one punch, and deducted a full day under
    // `incompletePunchAsAbsent`, while the printed DTR form showed the day
    // complete. The two surfaces disagreed on days HR had already fixed.
    const empRes = resByEmp.get(empKey);
    if (empRes) {
      for (const [dk, r] of empRes) {
        if (!inRange(dk)) continue;
        if (r.workStatus) statusByDate.set(dk, r.workStatus);

        if (r.blank) {
          // HR deliberately cleared the day so the employee can hand-write it on
          // the printed form. Nothing is credited.
          punchesByDate.set(dk, { timeIn: null, breakOut: null, breakIn: null, timeOut: null });
          sourceByDate.set(dk, "blank");
          continue;
        }

        const biometric = punchesByDate.get(dk) || {
          timeIn: null,
          breakOut: null,
          breakIn: null,
          timeOut: null,
        };
        const resolved = punchesFromResolution(dk, r);
        const merged = {
          timeIn: resolved.timeIn ?? biometric.timeIn,
          breakOut: resolved.breakOut ?? biometric.breakOut,
          breakIn: resolved.breakIn ?? biometric.breakIn,
          timeOut: resolved.timeOut ?? biometric.timeOut,
        };
        // Only record a source when the resolution actually changed the day.
        const changed = ["timeIn", "breakOut", "breakIn", "timeOut"].some(
          (k) => (merged[k]?.getTime?.() ?? null) !== (biometric[k]?.getTime?.() ?? null)
        );
        punchesByDate.set(dk, merged);
        if (changed) {
          // "manual" = an HR correction typed in View DTR; anything else that
          // completes a day comes from Flash Fill / Fill Time Records.
          sourceByDate.set(dk, r.source === "manual" ? "manual" : "flashFill");
        }
      }
    }

    // Days with a raw uploaded scan and no resolution touching them.
    for (const dk of punchesByDate.keys()) {
      if (!sourceByDate.has(dk) && hasAnyPunch(punchesByDate.get(dk))) {
        sourceByDate.set(dk, "biometric");
      }
    }

    // Build per-employee special-day map (global + overlays, respecting priority).
    const specialByDate = new Map();
    for (const [dk, v] of globalSpecial) specialByDate.set(dk, { ...v });
    for (const [dk, o] of trainingByEmp.get(empKey) || new Map()) setSpecial(specialByDate, dk, "training", o.label, o.detail);
    for (const [dk, o] of wfhByEmp.get(empKey) || new Map()) setSpecial(specialByDate, dk, "wfh", o.label, o.detail);

    const salary = salaryByEmp.get(empKey) || null;
    const saved = savedByEmp.get(empKey) || null;
    const premiumInfo = premiumByEmp.get(empKey) || null;

    const row = computeEmployeePayroll({
      employee: emp,
      punchesByDate,
      salary,
      specialByDate,
      statusByDate,
      sourceByDate,
      tk,
      pr,
      cutoff,
      deductionRules: buildDeductionRules(salary, emp),
      premiumAmount: premiumInfo?.premium || 0,
      overrides: Array.isArray(overrideSet)
        ? overrideSet
        : applyOverrides
        ? (saved?.overrides || []).map((o) => ({
            field: o.field,
            value: o.overrideValue,
            reason: o.reason,
            changedBy: o.changedBy,
            changedByName: o.changedByName,
            changedAt: o.changedAt,
          }))
        : [],
    });

    // Carry the persisted workflow state so the UI can gate actions without a
    // second round-trip. `computationStatus` stays the engine's health signal.
    row.payrollStatus = saved?.status || null;
    row.payrollId = saved?._id ? String(saved._id) : null;
    row.locked = isLockedState(saved?.status);
    row.hrRemarks = saved?.hrRemarks || "";
    row.hrRemarksBy = saved?.hrRemarksBy || "";
    row.hrRemarksAt = saved?.hrRemarksAt || null;
    row.premiumAccrual = premiumInfo || null;
    // An approved or locked record whose salary changed afterwards. It is NOT
    // recomputed automatically, so the row has to say so — otherwise Payroll
    // Management and the Salary Information page disagree with nothing on
    // screen explaining why.
    row.salaryStale = saved?.salaryStale?.isStale
      ? {
          changedAt: saved.salaryStale.changedAt,
          changedByName: saved.salaryStale.changedByName,
          computedWithRate: saved.salaryStale.computedWithRate,
          currentRate: saved.salaryStale.currentRate,
          note: saved.salaryStale.note,
        }
      : null;
    return row;
  });

  rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

  const exceptions = rows.flatMap((r) =>
    (r.exceptions || []).map((e) => ({
      ...e,
      employeeId: String(r.employeeId),
      empId: r.empId,
      name: r.name,
    }))
  );

  return {
    rows,
    meta: {
      settings: tk,
      payrollRules: pr,
      cutoff: {
        start: cutoff.start,
        end: cutoff.end,
        label: cutoff.label,
        // Lets the Payroll Summary save a DTR correction against the same record
        // and re-run exactly this period.
        dtrDataId: cutoff.dtrDataId || null,
      },
      biometric: biometricMeta,
      specialDays: Array.from(globalSpecial.entries()).map(([date, v]) => ({ date, ...v })),
      employeeCount: rows.length,
      // Batch generation surfaces an exception list instead of failing silently.
      exceptions,
      totals: summarizeRows(rows),
    },
  };
}

/** Aggregate the payroll totals shown on the Payroll Management summary cards. */
function summarizeRows(rows) {
  const active = rows.filter((r) => !r.disabled);
  const sum = (fn) => Math.round(active.reduce((s, r) => s + (Number(fn(r)) || 0), 0) * 100) / 100;
  return {
    employees: rows.length,
    computable: active.length,
    disabled: rows.length - active.length,
    overridden: rows.filter((r) => r.hasOverrides).length,
    exceptions: rows.reduce((s, r) => s + (r.exceptions?.length || 0), 0),
    grossPay: sum((r) => r.grossPay),
    baseSalary: sum((r) => r.baseSalary),
    premium: sum((r) => r.premium),
    lateDeduction: sum((r) => r.lateDeduction),
    absenceDeduction: sum((r) => r.absenceDeduction),
    otherDeductions: sum((r) => r.otherDeductions),
    taxAmount: sum((r) => r.taxAmount),
    totalDeductions: sum((r) => r.totalDeductions),
    netPay: sum((r) => r.netPay),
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
    const pr = resolvePayrollSettings(settings);

    // Salary snapshots so a historical payroll record never shifts because the
    // employee's current salary was edited later.
    const salaries = await EmployeeSalary.find({
      employeeId: { $in: rows.map((r) => r.employeeId) },
    }).lean();
    const salaryByEmp = new Map(salaries.map((s) => [String(s.employeeId), s]));

    // Existing records: locked (and, unless explicitly forced, approved) rows
    // must survive a recalculation untouched.
    const existing = await PayrollComputation.find({
      employeeId: { $in: rows.map((r) => r.employeeId) },
      "cutoff.start": cutoff.start,
      "cutoff.end": cutoff.end,
    })
      .select("employeeId status")
      .lean();
    const stateByEmp = new Map(existing.map((d) => [String(d.employeeId), d.status]));
    const overwriteApproved = body.overwriteApproved === true;

    const saved = [];
    const skipped = [];
    const protectedRows = [];
    for (const row of rows) {
      if (row.disabled) {
        skipped.push({ empId: row.empId, name: row.name, reason: row.reason });
        continue;
      }
      const prevStatus = stateByEmp.get(String(row.employeeId));
      if (isLockedState(prevStatus) || (isProtectedState(prevStatus) && !overwriteApproved)) {
        protectedRows.push({
          empId: row.empId,
          name: row.name,
          status: prevStatus,
          reason: `Payroll is ${prevStatus} — recalculation was skipped to preserve the released figures.`,
        });
        continue;
      }

      const salary = salaryByEmp.get(String(row.employeeId)) || null;
      const nextStatus = row.hasOverrides ? "adjusted" : "calculated";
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
            fund: row.fund,
            assignment: row.assignment,
            tin: row.tin,
            sss: row.sss,
            cutoff: { start: cutoff.start, end: cutoff.end, label: cutoff.label },
            dtrDataId: cutoff.dtrDataId || undefined,
            numWorkingDays: row.numWorkingDays,
            paidExcusedDays: row.paidExcusedDays,
            daysPresent: row.daysPresent,
            workingDaysPerMonth: row.workingDaysPerMonth,
            requiredMinutesPerDay: row.requiredMinutesPerDay,
            totalRenderedMinutes: row.totalRenderedMinutes,
            totalDeductionMinutes: row.totalDeductionMinutes,
            lateMinutes: row.lateMinutes,
            tardinessMinutes: row.tardinessMinutes,
            undertimeMinutes: row.undertimeMinutes,
            overtimeMinutes: row.overtimeMinutes,
            absentDays: row.absentDays,
            incompleteDays: row.incompleteDays,
            holidayDays: row.holidayDays,
            trainingDays: row.trainingDays,
            suspensionDays: row.suspensionDays,
            wfhDays: row.wfhDays,
            restDays: row.restDays,
            ctoDays: row.ctoDays,
            rsoDays: row.rsoDays,
            leaveDays: row.leaveDays,
            biometricDays: row.biometricDays,
            flashFilledDays: row.flashFilledDays,
            manualDays: row.manualDays,
            blankDays: row.blankDays,
            exemptDays: row.exemptDays,
            exemptWaivedMinutes: row.exemptWaivedMinutes,
            salaryComputationMethod: row.salaryComputationMethod,
            monthlyRate: row.monthlyRate,
            annualRate: row.annualRate,
            dailyRate: row.dailyRate,
            hourlyRate: row.hourlyRate,
            minuteRate: row.minuteRate,
            baseSalary: row.baseSalary,
            grossCutOffPay: row.grossCutOffPay,
            cutoffBaseSalary: row.cutoffBaseSalary,
            premium: row.premium,
            grossPay: row.grossPay,
            factor: row.factor,
            earnedGross: row.earnedGross,
            grossCutoffSalary: row.grossCutoffSalary,
            netBeforeStatutory: row.netBeforeStatutory,
            lateDeduction: row.lateDeduction,
            absenceDeduction: row.absenceDeduction,
            attendanceDeduction: row.attendanceDeduction,
            taxExempt: row.taxExempt,
            taxExemptReason: row.taxExemptReason,
            taxRatePercent: row.taxRatePercent,
            taxableIncome: row.taxableIncome,
            taxAmount: row.taxAmount,
            deductions: row.deductions,
            totalConfiguredDeductions: row.totalConfiguredDeductions,
            otherDeductions: row.otherDeductions,
            totalDeductions: row.totalDeductions,
            netPay: row.netPay,
            netCutoffSalary: row.netCutoffSalary,
            // See recomputeSavedRecord: kept so a hand-set final total stays
            // reconcilable against what the engine computed.
            computedNetPay: row.computedNetPay,
            netPayAdjustment: row.netPayAdjustment || 0,
            finalTotalOverridden: Boolean(row.finalTotalOverridden),
            status: nextStatus,
            computationStatus: row.computationStatus,
            exceptions: row.exceptions || [],
            remarks: row.remarks,
            days: row.days,
            systemComputed: row.systemComputed || null,
            settingsSnapshot: tk,
            payrollRulesSnapshot: pr,
            salarySnapshot: salary
              ? {
                  salaryType: salary.salaryType,
                  basicSalary: salary.basicSalary,
                  ratePerMonth: salary.ratePerMonth,
                  taxExempt: Boolean(salary.taxExempt),
                  tin: salary.tin || "",
                  sss: salary.sss || "",
                  philhealth: salary.philhealth || "",
                  pagibig: salary.pagibig || "",
                  snapshotAt: new Date(),
                }
              : null,
            computedBy: req.user?.id || req.user?._id || null,
            computedByName: req.user?.name || req.user?.username || null,
          },
          $push: {
            history: {
              action: "calculated",
              fromStatus: prevStatus || null,
              toStatus: nextStatus,
              performedBy: req.user?.id || req.user?._id || null,
              performedByName: req.user?.name || req.user?.username || null,
              at: new Date(),
            },
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      saved.push(doc);
    }

    await recordAudit("payroll:calculated", req, {
      cutoff: { start: cutoff.start, end: cutoff.end, label: cutoff.label },
      savedCount: saved.length,
      skippedCount: skipped.length,
      protectedCount: protectedRows.length,
    });

    return res.json({
      success: true,
      savedCount: saved.length,
      skipped,
      protected: protectedRows,
      meta,
    });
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
    const {
      cutoffStart,
      cutoffEnd,
      employeeId,
      division,
      sectionOrUnit,
      status,
      search,
      page,
      pageSize,
      sortBy,
      sortDir,
      includeDays,
    } = req.query;

    const q = {};
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) q.employeeId = employeeId;
    if (division) q.division = division;
    if (sectionOrUnit) q.sectionOrUnit = sectionOrUnit;
    if (status) q.status = { $in: String(status).split(",").map((s) => s.trim()).filter(Boolean) };
    if (cutoffStart && cutoffEnd) {
      q["cutoff.start"] = { $gte: new Date(cutoffStart) };
      q["cutoff.end"] = { $lte: new Date(cutoffEnd) };
    }
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      q.$or = [{ name: rx }, { empId: rx }, { empNo: rx }, { position: rx }];
    }

    // Pagination keeps large payroll periods (hundreds of employees, each with a
    // full per-day breakdown) from being shipped in one response.
    const size = Math.min(500, Math.max(1, Number(pageSize) || 50));
    const current = Math.max(1, Number(page) || 1);
    const allowedSort = new Set([
      "name", "netPay", "grossPay", "baseSalary", "totalDeductions",
      "taxAmount", "lateMinutes", "absentDays", "status", "updatedAt",
    ]);
    const sortField = allowedSort.has(sortBy) ? sortBy : "name";
    const sort = { [sortField]: String(sortDir) === "desc" ? -1 : 1 };

    // The per-day breakdown is only needed by the detail view.
    const projection = includeDays === "true" ? {} : { days: 0 };

    const [docs, total] = await Promise.all([
      PayrollComputation.find(q, projection)
        .sort(sort)
        .skip((current - 1) * size)
        .limit(size)
        .lean(),
      PayrollComputation.countDocuments(q),
    ]);

    return res.json({
      success: true,
      data: docs,
      pagination: { page: current, pageSize: size, total, pages: Math.ceil(total / size) || 1 },
    });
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
    const existing = await PayrollComputation.findById(req.params.id).select("status name").lean();
    if (!existing) return res.status(404).json({ success: false, message: "Computation not found" });
    if (isLockedState(existing.status)) {
      return res.status(409).json({
        success: false,
        message: "This payroll is locked. Unlock it before deleting.",
      });
    }
    const doc = await PayrollComputation.findByIdAndDelete(req.params.id);
    await recordAudit("payroll:deleted", req, { id: String(req.params.id), name: doc?.name });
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

// ────────────────────────────────────────────────────────────────────────────
// PAYROLL SUMMARY EDITS (remarks, the employee's deductions)
// ────────────────────────────────────────────────────────────────────────────

// @desc   Set HR's remarks on a saved payroll computation
// @route  PUT /api/payroll/computations/:id/remarks   { hrRemarks }
// @access Private (canProcessPayroll)
export const setPayrollRemarks = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid payroll record id." });
    }
    const doc = await PayrollComputation.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Computation not found" });
    if (isLockedState(doc.status)) {
      return res.status(409).json({ success: false, message: "This payroll is locked. Unlock it before editing remarks." });
    }
    const next = String(req.body?.hrRemarks ?? "").trim().slice(0, 2000);
    const prev = doc.hrRemarks || "";
    const who = req.user?.name || req.user?.username || "";
    doc.hrRemarks = next;
    doc.hrRemarksBy = who;
    doc.hrRemarksAt = new Date();
    doc.history.push({
      action: "remarks",
      fromValue: prev,
      toValue: next,
      performedBy: req.user?.id || req.user?._id || null,
      performedByName: who || null,
      at: new Date(),
    });
    await doc.save();
    await recordAudit("payroll:remarks", req, { payrollId: String(doc._id), employee: doc.name });
    return res.json({
      success: true,
      data: { hrRemarks: doc.hrRemarks, hrRemarksBy: doc.hrRemarksBy, hrRemarksAt: doc.hrRemarksAt },
    });
  } catch (error) {
    console.error("setPayrollRemarks error:", error);
    return res.status(500).json({ success: false, message: "Failed to save remarks" });
  }
};

const dedNameKey = (name) => String(name || "").toLowerCase().replace(/[\s._-]+/g, "");

// @desc   Set the amount of one deduction on the EMPLOYEE's own record
// @route  PUT /api/payroll/employee/:employeeId/deduction
//         { name, category?, method: "fixed"|"percentage", amount?, percentage?, cutoffApplication? }
// @access Private (canChangeDeductions)
//
// Writes the employee's EmployeeDeduction (creating one when the figure came
// from the catalog default — the engine lets an employee's own record replace
// the default of the same name). This is the employee's standing record, so the
// change applies to this and every later payroll; already approved/locked
// records are untouched because they are never recomputed.
export const setEmployeeDeduction = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: "Invalid employee id" });
    }
    const name = String(req.body?.name || "").trim().slice(0, 100);
    if (!name) return res.status(400).json({ success: false, message: "Deduction name is required." });
    const method = req.body?.method === "percentage" ? "percentage" : "fixed";
    const amount = Number(req.body?.amount);
    const percentage = Number(req.body?.percentage);
    if (method === "fixed" && !(Number.isFinite(amount) && amount >= 0)) {
      return res.status(400).json({ success: false, message: "Amount must be zero or more." });
    }
    if (method === "percentage" && !(Number.isFinite(percentage) && percentage >= 0 && percentage <= 100)) {
      return res.status(400).json({ success: false, message: "Percentage must be between 0 and 100." });
    }
    const when = ["every", "first", "second"].includes(req.body?.cutoffApplication)
      ? req.body.cutoffApplication
      : undefined;

    const emp = await Employee.findById(employeeId).lean();
    if (!emp) return res.status(404).json({ success: false, message: "Employee not found" });

    const mine = await EmployeeDeduction.find({ employeeId, active: { $ne: false } });
    const existing = mine.find((d) => dedNameKey(d.name) === dedNameKey(name));
    const values = {
      calculationType: method,
      amount: method === "fixed" ? amount : 0,
      percentage: method === "percentage" ? percentage : 0,
      ...(when ? { cutoffApplication: when } : {}),
    };

    let doc;
    if (existing) {
      const before = { amount: existing.amount, percentage: existing.percentage, method: existing.calculationType };
      existing.set(values);
      doc = await existing.save();
      await recordAudit("deduction:updated-from-payroll", req, { employee: emp.name, name, before, after: values });
    } else {
      doc = await EmployeeDeduction.create({
        employeeId,
        empId: emp.empId,
        employeeName: emp.name,
        employeeType: emp.empType,
        name,
        category: String(req.body?.category || "Other").slice(0, 50),
        ...values,
        cutoffApplication: when || "every",
        active: true,
        remarks: "Set from Payroll Summary",
      });
      await recordAudit("deduction:created-from-payroll", req, { employee: emp.name, name, after: values });
    }
    return res.json({ success: true, data: doc.toObject() });
  } catch (error) {
    console.error("setEmployeeDeduction error:", error);
    return res.status(500).json({ success: false, message: "Failed to update the deduction" });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// HR OVERRIDES
// ────────────────────────────────────────────────────────────────────────────

/**
 * Recompute one employee's payroll from the persisted cut-off with an explicit
 * override set applied, then write the result back onto the saved record.
 *
 * Overrides are INPUTS to the engine, never hand-edited output, so tax, total
 * deductions and net pay are always re-derived and stay internally consistent.
 */
async function recomputeSavedRecord(doc, overrides, req, historyEntry) {
  const cutoff = {
    start: doc.cutoff.start,
    end: doc.cutoff.end,
    label: doc.cutoff.label || "",
    dtrDataId: doc.dtrDataId ? String(doc.dtrDataId) : null,
  };
  const filters = { employeeIds: [String(doc.employeeId)], includeResigned: true };

  // System result (no overrides) — preserved so System vs Override vs Final is
  // always answerable even after several rounds of adjustment.
  const { rows: systemRows } = await buildPayrollRows({
    cutoff,
    filters,
    applyOverrides: false,
  });
  const systemRow = systemRows[0];
  if (!systemRow) {
    const err = new Error("The employee for this payroll record no longer exists.");
    err.statusCode = 404;
    throw err;
  }
  if (systemRow.disabled) {
    const err = new Error(systemRow.reason || "Payroll computation is disabled for this employee.");
    err.statusCode = 409;
    throw err;
  }

  // Final result with the override set applied.
  const { rows: finalRows } = await buildPayrollRows({
    cutoff,
    filters,
    applyOverrides: false,
    overrideSet: overrides,
  });
  const row = finalRows[0] || systemRow;

  const settings = await Settings.getSingleton();
  const tk = resolveTimekeepingSettings(settings);
  const pr = resolvePayrollSettings(settings);

  const nextStatus = overrides.length ? "adjusted" : "calculated";
  Object.assign(doc, {
    lateMinutes: row.lateMinutes,
    absentDays: row.absentDays,
    monthlyRate: row.monthlyRate,
    annualRate: row.annualRate,
    workingDaysPerMonth: row.workingDaysPerMonth,
    dailyRate: row.dailyRate,
    hourlyRate: row.hourlyRate,
    minuteRate: row.minuteRate,
    baseSalary: row.baseSalary,
    grossCutOffPay: row.grossCutOffPay,
    cutoffBaseSalary: row.cutoffBaseSalary,
    premium: row.premium,
    grossPay: row.grossPay,
    earnedGross: row.earnedGross,
    grossCutoffSalary: row.grossCutoffSalary,
    netBeforeStatutory: row.netBeforeStatutory,
    lateDeduction: row.lateDeduction,
    absenceDeduction: row.absenceDeduction,
    attendanceDeduction: row.attendanceDeduction,
    taxExempt: row.taxExempt,
    taxExemptReason: row.taxExemptReason,
    taxRatePercent: row.taxRatePercent,
    taxableIncome: row.taxableIncome,
    taxAmount: row.taxAmount,
    deductions: row.deductions,
    totalConfiguredDeductions: row.totalConfiguredDeductions,
    otherDeductions: row.otherDeductions,
    totalDeductions: row.totalDeductions,
    netPay: row.netPay,
    netCutoffSalary: row.netCutoffSalary,
    // Carried through so a saved record can still be reconciled when the final
    // total was set by hand and `netPay` is no longer gross less deductions.
    computedNetPay: row.computedNetPay,
    netPayAdjustment: row.netPayAdjustment || 0,
    finalTotalOverridden: Boolean(row.finalTotalOverridden),
    exceptions: row.exceptions || [],
    overrides: row.overrides || [],
    systemComputed: {
      baseSalary: systemRow.baseSalary,
      premium: systemRow.premium,
      grossPay: systemRow.grossPay,
      lateMinutes: systemRow.lateMinutes,
      lateDeduction: systemRow.lateDeduction,
      absentDays: systemRow.absentDays,
      absenceDeduction: systemRow.absenceDeduction,
      otherDeductions: systemRow.otherDeductions,
      taxAmount: systemRow.taxAmount,
      totalDeductions: systemRow.totalDeductions,
      netPay: systemRow.netPay,
    },
    settingsSnapshot: tk,
    payrollRulesSnapshot: pr,
    status: nextStatus,
    computationStatus: row.computationStatus,
  });

  // Refresh the salary snapshot too. Without this a recomputed record carried
  // the figures from the ORIGINAL salary alongside freshly computed pay, so the
  // snapshot no longer described what the record was computed from — which is
  // the one job a snapshot has.
  const salary = await EmployeeSalary.findOne({ employeeId: doc.employeeId }).lean();
  if (salary) {
    doc.salarySnapshot = {
      salaryType: salary.salaryType,
      basicSalary: salary.basicSalary,
      ratePerMonth: salary.ratePerMonth,
      taxExempt: Boolean(salary.taxExempt),
      tin: salary.tin || "",
      sss: salary.sss || "",
      philhealth: salary.philhealth || "",
      pagibig: salary.pagibig || "",
      snapshotAt: new Date(),
    };
  }
  // Whatever prompted the recomputation, the record now reflects the current
  // salary, so any stale flag no longer applies.
  doc.salaryStale = { isStale: false };

  if (historyEntry) doc.history.push(historyEntry);
  await doc.save();
  return doc;
}

/**
 * Bring saved payroll back into line after an employee's salary record changed.
 *
 * WHY THIS EXISTS
 * ---------------
 * Payroll PREVIEW always reads the live salary, so it was already correct. A
 * SAVED payroll computation is a stored result, and it did not move when HR
 * corrected a rate — so the Salary Information page and Payroll Management
 * showed different money for the same employee and period, with nothing on
 * screen saying why.
 *
 * The split here is deliberate and is the same boundary the rest of the payroll
 * module uses:
 *
 *   • UNLOCKED (draft / calculated / under_review / adjusted) — recomputed
 *     immediately, through the single authoritative engine path, with any HR
 *     overrides re-applied as inputs. This is the "it just updates" case.
 *   • APPROVED or LOCKED — never rewritten. Silently changing a figure somebody
 *     has already approved would destroy the audit trail that the lifecycle
 *     exists to protect. The record is flagged `salaryStale` instead, Payroll
 *     Management shows it, and reopening the period is a deliberate act.
 *
 * @returns {Promise<{recomputed: number, flagged: number, skipped: number, errors: Array}>}
 */
export async function syncPayrollAfterSalaryChange({
  employeeId,
  req,
  reason = "Employee salary record changed",
  performedByName = null,
}) {
  const result = { recomputed: 0, flagged: 0, skipped: 0, errors: [] };
  if (!employeeId || !mongoose.Types.ObjectId.isValid(String(employeeId))) return result;

  const docs = await PayrollComputation.find({ employeeId }).sort({ "cutoff.start": -1 });
  if (!docs.length) return result;

  const salary = await EmployeeSalary.findOne({ employeeId }).lean();
  const currentRate =
    salary?.salaryType === "Contract of Service"
      ? Number(salary?.ratePerMonth) || 0
      : Number(salary?.basicSalary) || Number(salary?.ratePerMonth) || 0;
  const actor =
    performedByName || req?.user?.name || req?.user?.username || "System";

  for (const doc of docs) {
    if (isProtectedState(doc.status)) {
      const computedWith = Number(doc.monthlyRate) || 0;
      // Only flag a record whose figures would actually differ. Marking an
      // approved period stale over an unrelated edit (a TIN, a PhilHealth
      // number) would train HR to ignore the flag.
      if (Math.abs(computedWith - currentRate) < 0.01) {
        result.skipped += 1;
        continue;
      }
      doc.salaryStale = {
        isStale: true,
        changedAt: new Date(),
        changedByName: actor,
        computedWithRate: computedWith,
        currentRate,
        note: reason,
      };
      doc.history.push({
        action: "salary:changed",
        reason,
        fromValue: computedWith,
        toValue: currentRate,
        performedBy: req?.user?.id || req?.user?._id || null,
        performedByName: actor,
      });
      await doc.save();
      result.flagged += 1;
      continue;
    }

    try {
      await recomputeSavedRecord(doc, doc.overrides || [], req, {
        action: "recompute:salary-change",
        reason,
        performedBy: req?.user?.id || req?.user?._id || null,
        performedByName: actor,
      });
      result.recomputed += 1;
    } catch (e) {
      // One employee's payroll failing to recompute must not abort the others,
      // and must not fail the salary update that triggered this — the salary
      // edit itself was valid.
      result.errors.push({ id: String(doc._id), message: e.message });
    }
  }

  return result;
}

// @desc   Set (or replace) HR overrides on a saved payroll computation
// @route  POST /api/payroll/computations/:id/override
// @access Private (canProcessPayroll)
export const setPayrollOverride = async (req, res) => {
  try {
    const settings = await Settings.getSingleton();
    const pr = resolvePayrollSettings(settings);
    if (!pr.allowHrOverride) {
      return res.status(403).json({
        success: false,
        message: "HR overrides are disabled in Payroll Settings.",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid payroll record id." });
    }
    const doc = await PayrollComputation.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Computation not found" });
    if (isProtectedState(doc.status)) {
      return res.status(409).json({
        success: false,
        message: `This payroll is ${doc.status}. Reopen it before applying an override.`,
      });
    }

    // Accept either a single { field, value, reason } or { overrides: [...] }.
    const incoming = Array.isArray(req.body?.overrides)
      ? req.body.overrides
      : [{ field: req.body?.field, value: req.body?.value, reason: req.body?.reason }];

    const errors = [];
    const cleaned = [];
    for (const o of incoming) {
      const field = o?.field;
      const spec = OVERRIDABLE_FIELDS[field];
      if (!spec) {
        errors.push(`"${field}" is not an overridable payroll field.`);
        continue;
      }
      // The final total replaces the computed answer instead of feeding the
      // computation, so it carries its own switch rather than riding on
      // `allowHrOverride`.
      if (spec.finalTotal && !pr.allowFinalTotalOverride) {
        errors.push(
          `${spec.label}: overriding the final total is switched off in Payroll Settings.`
        );
        continue;
      }
      const value = Number(o?.value);
      if (!Number.isFinite(value)) {
        errors.push(`${spec.label}: a numeric value is required.`);
        continue;
      }
      if (spec.min !== undefined && value < spec.min) {
        errors.push(`${spec.label}: cannot be less than ${spec.min}.`);
        continue;
      }
      if (spec.max !== undefined && value > spec.max) {
        errors.push(`${spec.label}: cannot be more than ${spec.max}.`);
        continue;
      }
      const reason = String(o?.reason || "").trim();
      if (pr.requireOverrideReason && reason.length < 3) {
        errors.push(`${spec.label}: an override reason is required.`);
        continue;
      }
      cleaned.push({
        field,
        value,
        reason,
        changedBy: req.user?.id || req.user?._id || null,
        changedByName: req.user?.name || req.user?.username || "",
        changedAt: new Date(),
      });
    }
    if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });
    if (!cleaned.length) {
      return res.status(400).json({ success: false, message: "No valid override was supplied." });
    }

    // Merge with the overrides already on the record (at most one per field).
    const byField = new Map();
    for (const o of doc.overrides || []) {
      byField.set(o.field, {
        field: o.field,
        value: o.overrideValue,
        reason: o.reason || "",
        changedBy: o.changedBy || null,
        changedByName: o.changedByName || "",
        changedAt: o.changedAt || new Date(),
      });
    }
    for (const o of cleaned) byField.set(o.field, o);
    const merged = [...byField.values()];

    const before = { netPay: doc.netPay, totalDeductions: doc.totalDeductions };
    const updated = await recomputeSavedRecord(doc, merged, req, {
      action: "override:set",
      field: cleaned.map((c) => c.field).join(", "),
      fromValue: before,
      toValue: cleaned.map((c) => ({ field: c.field, value: c.value })),
      reason: cleaned.map((c) => c.reason).filter(Boolean).join(" | "),
      performedBy: req.user?.id || req.user?._id || null,
      performedByName: req.user?.name || req.user?.username || null,
      at: new Date(),
    });

    await recordAudit("payroll:override", req, {
      payrollId: String(updated._id),
      employee: updated.name,
      cutoff: updated.cutoff,
      overrides: cleaned.map((c) => ({ field: c.field, value: c.value, reason: c.reason })),
      netPayBefore: before.netPay,
      netPayAfter: updated.netPay,
    });

    return res.json({ success: true, data: updated.toObject() });
  } catch (error) {
    console.error("setPayrollOverride error:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message || "Failed to apply override" });
  }
};

// @desc   Remove one override (or all) from a saved payroll computation
// @route  DELETE /api/payroll/computations/:id/override/:field?
// @access Private (canProcessPayroll)
export const clearPayrollOverride = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid payroll record id." });
    }
    const doc = await PayrollComputation.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Computation not found" });
    if (isProtectedState(doc.status)) {
      return res.status(409).json({
        success: false,
        message: `This payroll is ${doc.status}. Reopen it before removing an override.`,
      });
    }

    const field = req.params.field;
    const original = doc.overrides || [];
    const kept = original
      .filter((o) => !field || o.field !== field)
      .map((o) => ({
        field: o.field,
        value: o.overrideValue,
        reason: o.reason || "",
        changedBy: o.changedBy || null,
        changedByName: o.changedByName || "",
        changedAt: o.changedAt || new Date(),
      }));

    if (field && kept.length === original.length) {
      return res.status(404).json({ success: false, message: `No override on "${field}".` });
    }

    const updated = await recomputeSavedRecord(doc, kept, req, {
      action: "override:cleared",
      field: field || "all",
      reason: String(req.body?.reason || "").trim(),
      performedBy: req.user?.id || req.user?._id || null,
      performedByName: req.user?.name || req.user?.username || null,
      at: new Date(),
    });

    await recordAudit("payroll:override:cleared", req, {
      payrollId: String(updated._id),
      employee: updated.name,
      field: field || "all",
    });

    return res.json({ success: true, data: updated.toObject() });
  } catch (error) {
    console.error("clearPayrollOverride error:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message || "Failed to clear override" });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// LIFECYCLE:  draft -> calculated -> under_review -> adjusted -> approved -> locked
// ────────────────────────────────────────────────────────────────────────────

const LIFECYCLE_TRANSITIONS = {
  review: { to: "under_review", from: ["draft", "calculated", "adjusted", "under_review"] },
  approve: { to: "approved", from: ["calculated", "adjusted", "under_review", "finalized"] },
  lock: { to: "locked", from: ["approved"] },
  unlock: { to: "approved", from: ["locked"] },
  reopen: { to: "calculated", from: ["approved", "under_review", "adjusted"] },
};

/** Shared handler for every lifecycle transition (single or bulk). */
const transition = (action) => async (req, res) => {
  try {
    const spec = LIFECYCLE_TRANSITIONS[action];
    const ids =
      Array.isArray(req.body?.ids) && req.body.ids.length
        ? req.body.ids
        : [req.params.id].filter(Boolean);
    if (!ids.length) {
      return res.status(400).json({ success: false, message: "A payroll record id is required." });
    }
    const reason = String(req.body?.reason || "").trim();
    // Unlocking a released payroll is the one transition that always needs a
    // written justification.
    if (action === "unlock" && reason.length < 3) {
      return res
        .status(400)
        .json({ success: false, message: "Unlocking a locked payroll requires a reason." });
    }

    const updated = [];
    const rejected = [];
    for (const id of ids) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        rejected.push({ id, reason: "Invalid payroll record id." });
        continue;
      }
      const doc = await PayrollComputation.findById(id);
      if (!doc) {
        rejected.push({ id, reason: "Computation not found." });
        continue;
      }
      if (!spec.from.includes(doc.status)) {
        rejected.push({
          id,
          name: doc.name,
          reason: `Cannot ${action} a payroll in "${doc.status}" state.`,
        });
        continue;
      }
      const from = doc.status;
      const who = req.user?.id || req.user?._id || null;
      const whoName = req.user?.name || req.user?.username || null;
      doc.status = spec.to;
      if (action === "approve") {
        doc.approvedAt = new Date();
        doc.approvedBy = who;
        doc.approvedByName = whoName;
      }
      if (action === "lock") {
        doc.lockedAt = new Date();
        doc.lockedBy = who;
        doc.lockedByName = whoName;
      }
      if (action === "unlock") {
        doc.lockedAt = null;
        doc.lockedBy = null;
        doc.lockedByName = null;
      }
      if (action === "reopen") {
        doc.approvedAt = null;
        doc.approvedBy = null;
        doc.approvedByName = null;
      }
      doc.history.push({
        action,
        fromStatus: from,
        toStatus: spec.to,
        reason,
        performedBy: who,
        performedByName: whoName,
        at: new Date(),
      });
      await doc.save();
      updated.push({ id: String(doc._id), name: doc.name, status: doc.status });
    }

    await recordAudit(`payroll:${action}`, req, {
      updated: updated.length,
      rejected: rejected.length,
      reason,
      ids: updated.map((u) => u.id),
    });

    return res.json({ success: true, action, updated, rejected });
  } catch (error) {
    console.error(`payroll ${action} error:`, error);
    return res
      .status(500)
      .json({ success: false, message: `Failed to ${action} payroll`, error: error.message });
  }
};

export const reviewPayroll = transition("review");
export const approvePayroll = transition("approve");
export const lockPayroll = transition("lock");
export const unlockPayroll = transition("unlock");
export const reopenPayroll = transition("reopen");

// ────────────────────────────────────────────────────────────────────────────
// REPORT DATA — reports consume the finalized payroll result, never recompute
// ────────────────────────────────────────────────────────────────────────────

// @desc   Override report — every HR adjustment inside a period
// @route  GET /api/payroll/overrides
// @access Private (canViewPayroll)
export const listOverrides = async (req, res) => {
  try {
    const { cutoffStart, cutoffEnd, division, sectionOrUnit } = req.query;
    const q = { "overrides.0": { $exists: true } };
    if (division) q.division = division;
    if (sectionOrUnit) q.sectionOrUnit = sectionOrUnit;
    if (cutoffStart && cutoffEnd) {
      q["cutoff.start"] = { $gte: new Date(cutoffStart) };
      q["cutoff.end"] = { $lte: new Date(cutoffEnd) };
    }
    const docs = await PayrollComputation.find(q)
      .select(
        "name empId empNo position division sectionOrUnit cutoff status overrides systemComputed netPay"
      )
      .sort({ name: 1 })
      .lean();

    const rows = [];
    for (const d of docs) {
      for (const o of d.overrides || []) {
        rows.push({
          payrollId: String(d._id),
          empId: d.empId,
          empNo: d.empNo,
          name: d.name,
          position: d.position,
          division: d.division,
          sectionOrUnit: d.sectionOrUnit,
          cutoff: d.cutoff,
          status: d.status,
          field: o.field,
          label: o.label,
          systemValue: o.systemValue,
          overrideValue: o.overrideValue,
          finalValue: o.finalValue,
          difference: o.difference,
          reason: o.reason,
          changedByName: o.changedByName,
          changedAt: o.changedAt,
        });
      }
    }
    return res.json({ success: true, data: rows, count: rows.length });
  } catch (error) {
    console.error("listOverrides error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch overrides" });
  }
};

// @desc   Payroll summary totals for a saved period (payroll register header)
// @route  GET /api/payroll/summary
// @access Private (canViewPayroll)
export const payrollSummary = async (req, res) => {
  try {
    const { cutoffStart, cutoffEnd, division, sectionOrUnit } = req.query;
    if (!cutoffStart || !cutoffEnd) {
      return res
        .status(400)
        .json({ success: false, message: "cutoffStart and cutoffEnd are required." });
    }
    const match = {
      "cutoff.start": { $gte: new Date(cutoffStart) },
      "cutoff.end": { $lte: new Date(cutoffEnd) },
    };
    if (division) match.division = division;
    if (sectionOrUnit) match.sectionOrUnit = sectionOrUnit;

    const [agg] = await PayrollComputation.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          employees: { $sum: 1 },
          baseSalary: { $sum: "$baseSalary" },
          premium: { $sum: "$premium" },
          grossPay: { $sum: "$grossPay" },
          lateDeduction: { $sum: "$lateDeduction" },
          absenceDeduction: { $sum: "$absenceDeduction" },
          otherDeductions: { $sum: "$otherDeductions" },
          taxAmount: { $sum: "$taxAmount" },
          totalDeductions: { $sum: "$totalDeductions" },
          netPay: { $sum: "$netPay" },
          lateMinutes: { $sum: "$lateMinutes" },
          absentDays: { $sum: "$absentDays" },
        },
      },
    ]);

    const byStatus = await PayrollComputation.aggregate([
      { $match: match },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);
    const overrideCount = await PayrollComputation.countDocuments({
      ...match,
      "overrides.0": { $exists: true },
    });

    const data = { employees: 0, ...(agg || {}) };
    delete data._id;

    return res.json({
      success: true,
      data: {
        ...data,
        overriddenEmployees: overrideCount,
        byStatus: byStatus.reduce((m, s) => ({ ...m, [s._id]: s.count }), {}),
      },
    });
  } catch (error) {
    console.error("payrollSummary error:", error);
    return res.status(500).json({ success: false, message: "Failed to build payroll summary" });
  }
};

// @desc   Premium accrual report (PREMIUM sheet: rate% of pay released in the period)
// @route  GET /api/payroll/premium
// @access Private (canViewPayroll)
export const premiumReport = async (req, res) => {
  try {
    const { year, employeeId } = req.query;
    const settings = await Settings.getSingleton();
    const pr = resolvePayrollSettings(settings);
    const y = Number(year) || dayjs().tz(LOCAL_TZ).year();
    const start = dayjs.tz(`${y}-01-01 00:00`, "YYYY-MM-DD HH:mm", LOCAL_TZ).toDate();
    const end = dayjs.tz(`${y}-12-31 23:59`, "YYYY-MM-DD HH:mm", LOCAL_TZ).toDate();

    const q = { "cutoff.start": { $gte: start }, "cutoff.end": { $lte: end } };
    if (employeeId && mongoose.Types.ObjectId.isValid(employeeId)) q.employeeId = employeeId;

    const docs = await PayrollComputation.find(q)
      .select("employeeId name empId position netPay cutoff")
      .sort({ "cutoff.start": 1 })
      .lean();

    const byEmp = new Map();
    for (const d of docs) {
      const k = String(d.employeeId);
      if (!byEmp.has(k)) {
        byEmp.set(k, {
          employeeId: k,
          name: d.name,
          empId: d.empId,
          position: d.position,
          amounts: [],
          cutoffs: [],
        });
      }
      const e = byEmp.get(k);
      const amt = Number(d.netPay) || 0;
      e.amounts.push(amt);
      e.cutoffs.push({ start: d.cutoff.start, end: d.cutoff.end, amount: amt });
    }

    const rows = [...byEmp.values()]
      .map((e) => ({
        employeeId: e.employeeId,
        name: e.name,
        empId: e.empId,
        position: e.position,
        cutoffs: e.cutoffs,
        ...computePremiumAccrual(e.amounts, pr),
      }))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

    return res.json({
      success: true,
      year: y,
      enabled: Boolean(pr.premiumEnabled),
      ratePercent: pr.premiumRatePercent,
      taxable: Boolean(pr.premiumTaxable),
      data: rows,
    });
  } catch (error) {
    console.error("premiumReport error:", error);
    return res.status(500).json({ success: false, message: "Failed to build premium report" });
  }
};

// @desc   Salary-equivalence report (workbook Fund 101 / ERF / per-fund sheets)
// @route  GET /api/payroll/salary-equivalence
// @access Private (canViewPayroll)
export const salaryEquivalenceReport = async (req, res) => {
  try {
    const settings = await Settings.getSingleton();
    const pr = resolvePayrollSettings(settings);
    const { division, sectionOrUnit, fund } = req.query;

    const empQuery = { isResigned: { $ne: true } };
    if (division) empQuery.division = division;
    if (sectionOrUnit) empQuery.sectionOrUnit = sectionOrUnit;
    const employees = await Employee.find(empQuery)
      .select("name position division sectionOrUnit empId fund assignment")
      .lean();

    const salaries = await EmployeeSalary.find({
      employeeId: { $in: employees.map((e) => e._id) },
    }).lean();
    const byEmp = new Map(salaries.map((s) => [String(s.employeeId), s]));

    const rows = employees
      .map((e) => {
        const s = byEmp.get(String(e._id));
        const current = Number(s?.basicSalary) || Number(s?.ratePerMonth) || 0;
        // The salary-table (proposed) rate is optional. When it is missing the
        // workbook's annual difference becomes meaningless, which is reported as
        // a data gap rather than reproduced as a real figure.
        const proposed = Number(s?.proposedSalary) || 0;
        const eq = computeSalaryEquivalence(
          { currentSalary: current, proposedSalary: proposed },
          pr
        );
        return {
          employeeId: String(e._id),
          empId: e.empId,
          name: e.name,
          position: e.position || "",
          assignment: e.assignment || e.sectionOrUnit || "",
          fund: e.fund || "",
          division: e.division || "",
          ...eq,
        };
      })
      .filter((r) => (fund ? r.fund === fund : true))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));

    // "FUND101 PER FUND SOURCE": SUMIFS by Fund -> monthly + yearly per fund.
    const perFund = new Map();
    for (const r of rows) {
      const key = r.fund || "(unassigned)";
      const cur = perFund.get(key) || { fund: key, monthly: 0, yearly: 0, employees: 0 };
      cur.monthly += r.equivalentSalary;
      cur.yearly += r.equivalentAnnualSalary;
      cur.employees += 1;
      perFund.set(key, cur);
    }

    return res.json({
      success: true,
      rule: pr.salaryEquivalenceRule,
      annualMultiplier: pr.annualSalaryMultiplier,
      data: rows,
      perFund: [...perFund.values()].map((f) => ({
        ...f,
        monthly: Math.round(f.monthly * 100) / 100,
        yearly: Math.round(f.yearly * 100) / 100,
      })),
      dataGaps: rows.filter((r) => r.dataGap).length,
    });
  } catch (error) {
    console.error("salaryEquivalenceReport error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to build salary-equivalence report" });
  }
};
