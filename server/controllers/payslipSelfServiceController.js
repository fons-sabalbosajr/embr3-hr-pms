/**
 * Payslip self-service — instant payslip download from the public portal.
 *
 * Flow (only when Settings › Payslip self-service is ON):
 *   1. An employee files a payslip request on the portal (createPayslipRequest).
 *   2. VERA checks each requested month (utils/veraPayslipReadiness). The result
 *      is stored on the request, so HR sees exactly what is missing.
 *   3. If at least one month is ready AND the email typed is already on the
 *      employee's record, a one-time code is emailed to that address.
 *   4. The employee enters the code; the server computes each ready month
 *      through the payroll engine (current deductions) plus the employee's
 *      incentives, and returns payslip data the portal turns into a PDF.
 *      Those requests are marked delivered, so HR's queue only keeps the rest.
 *
 * Nothing about an employee is revealed before step 4, and step 4 needs a code
 * that only reaches an address already on that employee's record.
 */
import crypto from "crypto";
import mongoose from "mongoose";

import Settings from "../models/Settings.js";
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import DeductionType from "../models/DeductionType.js";
import { resolveMonthlyRate } from "../utils/payrollEngine.js";
import PayslipRequest from "../models/PayslipRequest.js";
import PayslipSelfServiceCode from "../models/PayslipSelfServiceCode.js";
import AuditLog from "../models/AuditLog.js";
import { buildPayrollRows } from "./payrollController.js";
import { recordPayslipDoc } from "./employeeDocController.js";
import {
  checkPayslipReadiness,
  emailOnRecord,
  halfMonthCutoffs,
  monthCutoff,
  monthHasTimeRecords,
} from "../utils/veraPayslipReadiness.js";
import { sendPayslipDownloadCodeEmail } from "../utils/email.js";
import { setSettings } from "../utils/settingsCache.js";
import { getSocketInstance } from "../socket.js";

const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const hashCode = (id, code) => crypto.createHash("sha256").update(`${String(id)}:${code}`).digest("hex");
const monthLabel = (p) => monthCutoff(p).label;

const readConfig = async () => {
  const s = await Settings.getSingleton();
  const c = s?.payslipSelfService || {};
  return {
    enabled: c.enabled === true,
    codeTtlMinutes: Number(c.codeTtlMinutes) || 15,
    updatedByName: c.updatedByName || null,
    updatedAt: c.updatedAt || null,
  };
};

/**
 * Called by createPayslipRequest for the requests it just created.
 * Never throws: self-service is an extra, the request itself already succeeded.
 *
 * @returns {Promise<{ available: boolean, codeId?: string, periods?: string[] }>}
 */
export async function offerInstantPayslip({ employeeId, email, requests }) {
  try {
    const cfg = await readConfig();
    if (!cfg.enabled || !requests?.length) return { available: false };

    const employee = await Employee.findOne({ empId: { $eq: String(employeeId) } }).lean();
    if (!employee) return { available: false };

    // VERA checks every requested month; the outcome is recorded on the request.
    const ready = [];
    for (const reqDoc of requests) {
      const result = await checkPayslipReadiness(employee, reqDoc.period);
      await PayslipRequest.updateOne(
        { _id: reqDoc._id },
        { $set: { veraCheck: { ready: result.ready, missing: result.missing, checkedAt: new Date() } } }
      );
      if (result.ready) ready.push(reqDoc);
    }

    // Tell HR right away which months still need encoding (the request card shows it too).
    const notReady = requests.length - ready.length;
    if (notReady) {
      try {
        getSocketInstance()?.emit("veraPayslipCheck", {
          employeeId: employee.empId,
          name: employee.name,
          pending: notReady,
        });
      } catch (_) {}
    }

    if (!ready.length || !emailOnRecord(employee, email)) return { available: false };

    // One code per employee per cooldown, so the form cannot be used to flood an inbox.
    const recent = await PayslipSelfServiceCode.findOne({
      employeeId: employee._id,
      createdAt: { $gt: new Date(Date.now() - RESEND_COOLDOWN_MS) },
      usedAt: { $exists: false },
    }).lean();
    if (recent) {
      return { available: true, codeId: String(recent._id), periods: recent.periods };
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    const doc = new PayslipSelfServiceCode({
      employeeId: employee._id,
      empId: employee.empId,
      email: String(email).trim().toLowerCase(),
      batchId: ready[0].batchId,
      periods: ready.map((r) => r.period),
      requestIds: ready.map((r) => r._id),
      codeHash: "pending",
      expiresAt: new Date(Date.now() + cfg.codeTtlMinutes * 60 * 1000),
    });
    doc.codeHash = hashCode(doc._id, code);
    await doc.save();

    await sendPayslipDownloadCodeEmail({
      to: doc.email,
      name: employee.name,
      code,
      periodsLabel: doc.periods.map(monthLabel).join(", "),
      ttlMinutes: cfg.codeTtlMinutes,
    });

    return { available: true, codeId: String(doc._id), periods: doc.periods };
  } catch (err) {
    console.warn("[Payslip self-service] offer failed:", err?.message);
    return { available: false };
  }
}

/** The deduction lines of one engine row, as a payslip prints them. */
function deductionLines(row) {
  // Configured deductions, unless an HR override replaced their total.
  const configured = (row.deductions || []).map((d) => ({ name: d.name, amount: money(d.appliedAmount) }));
  const configuredSum = money(configured.reduce((s, d) => s + d.amount, 0));
  const otherLines =
    Math.abs(configuredSum - money(row.otherDeductions)) > 0.01
      ? [{ name: "Other deductions", amount: money(row.otherDeductions) }]
      : configured;

  const late = money(row.lateDeduction);
  const absence = money(row.absenceDeduction);
  const attendanceLines =
    Math.abs(late + absence - money(row.attendanceDeduction)) > 0.01
      ? [{ name: "Attendance deductions", amount: money(row.attendanceDeduction) }]
      : [
          late > 0 && { name: "Late / Undertime", amount: late },
          absence > 0 && { name: `Absences (${row.absentDays || 0} day${row.absentDays === 1 ? "" : "s"})`, amount: absence },
        ].filter(Boolean);

  return [
    ...attendanceLines,
    ...otherLines.filter((d) => d.amount > 0),
    !row.taxExempt && money(row.taxAmount) > 0 && { name: "Withholding Tax", amount: money(row.taxAmount) },
  ].filter(Boolean);
}

const allowancesOf = (salary) =>
  (salary?.benefitsAndAllowances || [])
    .filter((b) => b && b.name && Number(b.amount) > 0)
    .map((b) => ({ name: b.name, amount: money(b.amount) }));

/** Shape one engine row into the employee-facing payslip (no internal audit data). */
function toPayslip(row, salary, period) {
  const incentives = allowancesOf(salary);
  const totalIncentives = money(incentives.reduce((s, i) => s + i.amount, 0));
  const deductions = deductionLines(row);

  return {
    period,
    periodLabel: monthLabel(period),
    reference: `PS-${row.empId || ""}-${period}`,
    employee: {
      name: row.name,
      empId: row.empId,
      position: row.position || "",
      division: row.division || "",
      sectionOrUnit: row.sectionOrUnit || "",
      empType: row.salaryType || "",
    },
    monthlyRate: money(row.monthlyRate),
    basePay: money(row.baseSalary ?? row.grossCutOffPay),
    premium: money(row.premium),
    grossPay: money(row.grossPay),
    deductions,
    totalDeductions: money(row.totalDeductions),
    incentives,
    totalIncentives,
    netPay: money(money(row.netPay) + totalIncentives),
    attendance: {
      workingDays: row.numWorkingDays || 0,
      daysPresent: row.daysPresent || 0,
      absentDays: row.absentDays || 0,
      lateMinutes: Math.round(row.lateMinutes || 0),
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * The month in the shape of the official payslip form (the Generate Payslip
 * page): its two pay periods, 1–15 and 16–end, each computed through the same
 * payroll engine, so each picks up only the deductions configured for that
 * cut-off (1st / 2nd / every). The front-end feeds this to the same Regular /
 * Contract generators HR uses.
 *
 * @returns {Promise<object>} the payslip data, or `{ error }` when a half cannot be computed
 */
async function computeOfficialPayslip(employee, salary, period) {
  const cutoffs = [];
  let monthlyRate = 0;
  let salaryType = salary?.salaryType || "";
  for (const half of halfMonthCutoffs(period)) {
    const { rows } = await buildPayrollRows({
      cutoff: half,
      filters: { employeeIds: [String(employee._id)], includeResigned: true },
    });
    const r = rows[0];
    if (!r || r.disabled) return { error: r?.reason || `The ${half.label} pay could not be computed.` };
    monthlyRate = money(r.monthlyRate);
    salaryType = r.salaryType || salaryType;
    cutoffs.push({
      startDate: half.startDate,
      endDate: half.endDate,
      label: half.label,
      earned: money(r.grossPay),
      deductions: deductionLines(r),
      totalDeductions: money(r.totalDeductions),
      netPay: money(r.netPay),
    });
  }
  return {
    period,
    periodLabel: monthLabel(period),
    // The document period the Payslip No. is recorded under, same format as the Generate Payslip page.
    docPeriod: `${cutoffs[0].startDate} - ${cutoffs[1].endDate}`,
    empType: employee.empType || salaryType,
    salaryType,
    name: employee.name,
    empId: employee.empId,
    position: employee.position || "",
    monthlyRate,
    allowances: allowancesOf(salary),
    cutoffs,
  };
}

// @route POST /api/payslip-requests/instant/verify   { codeId, code }   (public)
export const verifyInstantPayslip = async (req, res) => {
  const INVALID = { success: false, message: "Invalid or expired code. You can still wait for HR to email your payslip." };
  try {
    const { codeId } = req.body || {};
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!mongoose.Types.ObjectId.isValid(codeId) || code.length !== 6) return res.status(400).json(INVALID);

    const doc = await PayslipSelfServiceCode.findById(codeId);
    if (!doc || doc.usedAt || doc.expiresAt <= new Date() || doc.attempts >= MAX_ATTEMPTS) {
      return res.status(400).json(INVALID);
    }
    const a = Buffer.from(doc.codeHash, "hex");
    const b = Buffer.from(hashCode(doc._id, code), "hex");
    if (!(a.length === b.length && crypto.timingSafeEqual(a, b))) {
      doc.attempts += 1;
      await doc.save();
      return res.status(400).json(INVALID);
    }

    // Spend the code before computing, so a slow computation cannot be replayed.
    doc.usedAt = new Date();
    await doc.save();

    const [salary, employee] = await Promise.all([
      EmployeeSalary.findOne({ employeeId: doc.employeeId }).lean(),
      Employee.findById(doc.employeeId).lean(),
    ]);
    const payslips = [];
    for (const period of doc.periods) {
      const { rows } = await buildPayrollRows({
        cutoff: monthCutoff(period),
        filters: { employeeIds: [String(doc.employeeId)], includeResigned: true },
      });
      const row = rows[0];
      if (!row || row.disabled) continue;
      const payslip = toPayslip(row, salary, period);
      // The official payslip form, numbered from the same series as HR's
      // Generate Payslip page and recorded on the employee's documents.
      if (employee) {
        const official = await computeOfficialPayslip(employee, salary, period);
        if (!official.error) {
          const { doc: rec } = await recordPayslipDoc({
            empId: employee.empId,
            period: official.docPeriod,
            reference: `Payslip for ${official.docPeriod.replace(" - ", " to ")}`,
            description: `Payslip for ${official.periodLabel} (self-service download)`,
            dateIssued: new Date(),
            createdBy: "VERA (self-service)",
            payload: official,
            isFullMonthRange: true,
          });
          payslip.official = { ...official, payslipNo: rec.docNo };
        }
      }
      payslips.push(payslip);
    }
    if (!payslips.length) return res.status(409).json({ success: false, message: "The payslip could not be computed. HR will email it instead." });

    const delivered = payslips.map((p) => p.period);
    await PayslipRequest.updateMany(
      { _id: { $in: doc.requestIds }, period: { $in: delivered } },
      { $set: { status: "sent", sentAt: new Date(), sentBy: "VERA (self-service)", deliveredVia: "self-service" } }
    );
    try {
      await AuditLog.create({
        action: "payslip:self-service-download",
        performedByName: "VERA (self-service)",
        details: { empId: doc.empId, email: doc.email, periods: delivered, requestIds: doc.requestIds.map(String) },
      });
    } catch (_) {}
    try {
      for (const id of doc.requestIds) getSocketInstance()?.emit("payslipSent", { id, employeeId: doc.empId, selfService: true });
    } catch (_) {}

    return res.json({ success: true, payslips });
  } catch (err) {
    console.error("[Payslip self-service] verify failed:", err);
    return res.status(500).json({ success: false, message: "Something went wrong. HR will email your payslip instead." });
  }
};

const dedKey = (name) => String(name || "").toLowerCase().replace(/[\s._-]+/g, "");

// @route GET /api/payslip-requests/deduction-check/:empId?period=YYYY-MM   (canViewPayroll)
// Everything HR needs to clear a payslip request at a glance: the salary rate,
// the employee's own deductions, the catalog defaults that will apply on top,
// allowances, and VERA's readiness for the requested month.
export const getDeductionCheck = async (req, res) => {
  try {
    const employee = await Employee.findOne({ empId: { $eq: String(req.params.empId) } })
      .select("_id empId name empType position division sectionOrUnit emails isResigned")
      .lean();
    if (!employee) return res.status(404).json({ success: false, message: "Employee not found" });

    const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.period || "")) ? req.query.period : null;
    const [salary, deductions, catalog, readiness] = await Promise.all([
      EmployeeSalary.findOne({ employeeId: employee._id }).lean(),
      EmployeeDeduction.find({ employeeId: employee._id, active: { $ne: false } }).sort({ name: 1 }).lean(),
      DeductionType.find({ enabled: { $ne: false } }).lean(),
      period ? checkPayslipReadiness(employee, period) : Promise.resolve(null),
    ]);

    const rate = resolveMonthlyRate(salary);
    const ownKeys = new Set([
      ...deductions.map((d) => dedKey(d.name)),
      ...(salary?.deductions || []).filter((d) => d?.name).map((d) => dedKey(d.name)),
    ]);
    const salaryType = salary?.salaryType || employee.empType;
    // Catalog defaults that will be applied automatically (an employee's own
    // figure of the same name replaces the default — same rule as the engine).
    const defaults = catalog
      .filter((t) => t.type === "deduction" && t.isDefault)
      .filter((t) => !t.applicableTo || t.applicableTo === "Both" || t.applicableTo === salaryType)
      .map((t) => ({
        _id: String(t._id),
        name: t.name,
        calculationType: t.calculationType === "percentage" ? "percentage" : "fixed",
        amount: Number(t.amount) || 0,
        percentage: Number(t.percentage) || 0,
        cutoffApplication: t.cutoffApplication || "every",
        replacedByEmployee: ownKeys.has(dedKey(t.name)),
      }));

    return res.json({
      success: true,
      data: {
        employee: { ...employee, _id: String(employee._id), hasEmail: (employee.emails || []).length > 0, emails: undefined },
        salary: salary
          ? {
              salaryType: salary.salaryType,
              monthlyRate: rate?.rate || 0,
              taxExempt: !!salary.taxExempt,
              allowances: (salary.benefitsAndAllowances || []).filter((b) => b?.name),
              legacyDeductions: (salary.deductions || []).filter((d) => d?.name),
            }
          : null,
        deductions,
        defaults,
        period,
        periodLabel: period ? monthLabel(period) : null,
        readiness,
      },
    });
  } catch (err) {
    console.error("[Payslip] deduction check failed:", err);
    return res.status(500).json({ success: false, message: "Failed to load the deduction records" });
  }
};

// @route GET /api/payslip-requests/:id/computed   (canProcessPayroll)
// The request's payslip computed from the employee's CURRENT deductions and
// incentives — the same figures the self-service download uses — so HR can
// preview it and send it without filling the manual payslip form.
export const getComputedPayslip = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid request id" });
    }
    const reqDoc = await PayslipRequest.findById(req.params.id).lean();
    if (!reqDoc) return res.status(404).json({ success: false, message: "Payslip request not found" });
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(reqDoc.period || ""))) {
      return res.status(400).json({ success: false, message: "This request is not for a calendar month; use the payslip generator." });
    }
    const employee = await Employee.findOne({ empId: { $eq: String(reqDoc.employeeId) } }).lean();
    if (!employee) return res.status(404).json({ success: false, message: "Employee not found" });

    const readiness = await checkPayslipReadiness(employee, reqDoc.period);
    if (!readiness.ready) {
      return res.status(409).json({ success: false, code: "NOT_READY", message: "The employee's record is incomplete.", missing: readiness.missing });
    }
    const salary = await EmployeeSalary.findOne({ employeeId: employee._id }).lean();
    const { rows } = await buildPayrollRows({
      cutoff: monthCutoff(reqDoc.period),
      filters: { employeeIds: [String(employee._id)], includeResigned: true },
    });
    const row = rows[0];
    if (!row || row.disabled) {
      return res.status(409).json({ success: false, message: row?.reason || "The payslip could not be computed." });
    }

    const official = await computeOfficialPayslip(employee, salary, reqDoc.period);
    if (official.error) return res.status(409).json({ success: false, message: official.error });

    return res.json({ success: true, payslip: toPayslip(row, salary, reqDoc.period), official });
  } catch (err) {
    console.error("[Payslip] compute failed:", err);
    return res.status(500).json({ success: false, message: "Failed to compute the payslip" });
  }
};

// @route GET /api/payslip-requests/self-service/status   (public) — only whether it is on
export const getSelfServiceStatus = async (_req, res) => {
  const cfg = await readConfig();
  res.json({ success: true, enabled: cfg.enabled });
};

// @route GET|PUT /api/payslip-requests/self-service/settings   (canAccessSettings)
export const getSelfServiceSettings = async (_req, res) => {
  res.json({ success: true, data: await readConfig() });
};

export const updateSelfServiceSettings = async (req, res) => {
  try {
    const before = await readConfig();
    const enabled = req.body?.enabled === true;
    const ttl = Math.min(60, Math.max(5, Number(req.body?.codeTtlMinutes) || before.codeTtlMinutes));
    const settings = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      {
        $set: {
          payslipSelfService: {
            enabled,
            codeTtlMinutes: ttl,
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
        action: enabled ? "settings:payslip-self-service:on" : "settings:payslip-self-service:off",
        performedBy: req.user?._id || req.user?.id || null,
        performedByName: req.user?.name || req.user?.username || null,
        details: { before, after: { enabled, codeTtlMinutes: ttl } },
      });
    } catch (_) {}
    res.json({ success: true, data: await readConfig() });
  } catch (err) {
    console.error("[Payslip self-service] settings update failed:", err);
    res.status(500).json({ success: false, message: "Failed to update the setting" });
  }
};

// @route GET /api/payslip-requests/self-service/readiness?period=YYYY-MM   (canViewPayroll)
// VERA's per-employee checklist, so HR can see who still needs encoding.
export const getReadinessReport = async (req, res) => {
  try {
    const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.period || ""))
      ? req.query.period
      : (() => {
          const d = new Date();
          d.setMonth(d.getMonth() - 1);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        })();
    const employees = await Employee.find({ isResigned: { $ne: true } })
      .select("name empId empType division emails")
      .sort({ name: 1 })
      .lean();
    const timeRecordsCovered = await monthHasTimeRecords(period);
    const rows = [];
    for (const emp of employees) {
      const r = await checkPayslipReadiness(emp, period, { timeRecordsCovered });
      rows.push({
        employeeId: String(emp._id),
        empId: emp.empId,
        name: emp.name,
        empType: emp.empType,
        division: emp.division,
        hasEmail: (emp.emails || []).length > 0,
        ready: r.ready,
        checks: r.checks.map(({ key, label, ok, fix }) => ({ key, label, ok, fix })),
        missing: r.missing,
      });
    }
    res.json({
      success: true,
      period,
      periodLabel: monthLabel(period),
      readyCount: rows.filter((r) => r.ready).length,
      data: rows,
    });
  } catch (err) {
    console.error("[Payslip self-service] readiness report failed:", err);
    res.status(500).json({ success: false, message: "Failed to build the readiness report" });
  }
};
