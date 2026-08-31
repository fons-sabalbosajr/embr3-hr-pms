import EmployeeDeduction from "../models/EmployeeDeduction.js";
import Employee from "../models/Employee.js";
import { recordAudit } from "../utils/auditHelper.js";

// Validate a per-employee deduction payload. Returns an error string or null.
const validate = (b = {}) => {
  if (!b.employeeId) return "Employee is required.";
  if (!b.name || !String(b.name).trim()) return "Deduction name is required.";
  if (b.calculationType && !["fixed", "percentage"].includes(b.calculationType)) {
    return "Invalid calculation method.";
  }
  const amt = Number(b.amount);
  if (b.amount !== undefined && b.amount !== null && b.amount !== "" && (!Number.isFinite(amt) || amt < 0)) {
    return "Amount cannot be negative.";
  }
  if (b.percentage !== undefined && b.percentage !== null && b.percentage !== "") {
    const p = Number(b.percentage);
    if (!Number.isFinite(p) || p < 0 || p > 100) return "Percentage must be between 0 and 100.";
  }
  // Which cut-off the deduction is collected on. Rejected rather than silently
  // coerced, so a bad value never quietly becomes "every" and double-deducts.
  if (b.cutoffApplication !== undefined && b.cutoffApplication !== null && b.cutoffApplication !== "") {
    if (!["every", "first", "second"].includes(b.cutoffApplication)) {
      return "Cut-off application must be every, first or second.";
    }
  }
  return null;
};

// @route GET /api/employee-deductions?employeeType=&employeeId=&active=
export const listEmployeeDeductions = async (req, res) => {
  try {
    const { employeeType, employeeId, active } = req.query;
    const q = {};
    if (employeeType) q.employeeType = employeeType;
    if (employeeId) q.employeeId = employeeId;
    if (active === "true") q.active = true;
    if (active === "false") q.active = false;
    const rows = await EmployeeDeduction.find(q).sort({ employeeName: 1, name: 1 }).lean();
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("listEmployeeDeductions error:", err);
    res.status(500).json({ success: false, message: "Failed to fetch employee deductions" });
  }
};

// @route POST /api/employee-deductions
export const createEmployeeDeduction = async (req, res) => {
  try {
    const err = validate(req.body);
    if (err) return res.status(400).json({ success: false, message: err });

    // Denormalize employee identity + type from the Employee record.
    const emp = await Employee.findById(req.body.employeeId).lean();
    if (!emp) return res.status(404).json({ success: false, message: "Employee not found" });

    const doc = await EmployeeDeduction.create({
      ...req.body,
      empId: emp.empId,
      employeeName: emp.name,
      employeeType: req.body.employeeType || emp.empType,
    });
    recordAudit("employee-deduction:created", req, { id: String(doc._id), empId: emp.empId, name: doc.name });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    console.error("createEmployeeDeduction error:", err);
    res.status(500).json({ success: false, message: "Failed to create employee deduction" });
  }
};

// @route POST /api/employee-deductions/bulk
/**
 * Create many per-employee deductions in one call, for the spreadsheet upload.
 *
 * Every row is validated and resolved to an employee before anything is
 * written, and the response reports each failure with its original row number.
 * A partial upload is deliberate: rejecting the whole file because one row has
 * a typo means re-uploading dozens of good rows, and these are appended records
 * rather than a replacement of existing state.
 */
export const bulkCreateEmployeeDeductions = async (req, res) => {
  try {
    const { employeeType, rows } = req.body || {};
    if (!Array.isArray(rows) || !rows.length) {
      return res.status(400).json({ success: false, message: "No rows to import." });
    }
    // A spreadsheet paste can run away; cap it rather than let one request
    // build an unbounded write.
    if (rows.length > 2000) {
      return res
        .status(400)
        .json({ success: false, message: "Too many rows in one upload (limit 2000)." });
    }

    // Resolve every referenced employee in one query instead of one per row.
    const wantedEmpIds = [
      ...new Set(rows.map((r) => String(r.empId || "").trim()).filter(Boolean)),
    ];
    const empQuery = { isResigned: { $ne: true } };
    if (employeeType) empQuery.empType = employeeType;
    const candidates = await Employee.find(empQuery)
      .select("empId empNo name empType alternateEmpIds")
      .lean();

    const byEmpId = new Map();
    for (const e of candidates) {
      for (const id of [e.empId, e.empNo, ...(e.alternateEmpIds || [])]) {
        const k = String(id || "").trim().toLowerCase();
        if (k && !byEmpId.has(k)) byEmpId.set(k, e);
      }
    }

    const toInsert = [];
    const errors = [];

    rows.forEach((row, i) => {
      // Row 1 is the header in the uploaded file, so data starts at 2.
      const rowNo = row.__row || i + 2;
      const key = String(row.empId || "").trim().toLowerCase();
      const emp = key ? byEmpId.get(key) : null;

      if (!emp) {
        errors.push({
          row: rowNo,
          empId: row.empId || "",
          message: row.empId
            ? `No active ${employeeType || "employee"} matches ID "${row.empId}".`
            : "Employee ID is missing.",
        });
        return;
      }

      const candidate = {
        employeeId: emp._id,
        name: row.name,
        category: row.category || "Other",
        calculationType: row.calculationType || "fixed",
        amount: row.amount,
        percentage: row.percentage,
        cutoffApplication: row.cutoffApplication || "every",
        active: row.active === undefined ? true : Boolean(row.active),
        remarks: row.remarks || "",
      };

      const err = validate(candidate);
      if (err) {
        errors.push({ row: rowNo, empId: row.empId || "", message: err });
        return;
      }

      // A percentage row must not also carry a fixed amount, and vice versa —
      // payroll reads whichever field the calculation type names, so a stray
      // value in the other one is a silent trap.
      if (candidate.calculationType === "percentage") {
        candidate.amount = 0;
      } else {
        candidate.percentage = 0;
      }

      const effective =
        row.effectiveDate && !Number.isNaN(new Date(row.effectiveDate).getTime())
          ? new Date(row.effectiveDate)
          : undefined;

      toInsert.push({
        ...candidate,
        amount: Number(candidate.amount) || 0,
        percentage: Number(candidate.percentage) || 0,
        effectiveDate: effective,
        empId: emp.empId,
        employeeName: emp.name,
        employeeType: employeeType || emp.empType,
      });
    });

    let created = [];
    if (toInsert.length) {
      created = await EmployeeDeduction.insertMany(toInsert, { ordered: false });
      recordAudit("employee-deduction:bulk-created", req, {
        count: created.length,
        employeeType: employeeType || null,
        failed: errors.length,
      });
    }

    res.status(errors.length && !created.length ? 400 : 201).json({
      success: true,
      created: created.length,
      failed: errors.length,
      errors,
    });
  } catch (err) {
    console.error("bulkCreateEmployeeDeductions error:", err);
    res.status(500).json({ success: false, message: "Failed to import employee deductions" });
  }
};

// @route PUT /api/employee-deductions/:id
export const updateEmployeeDeduction = async (req, res) => {
  try {
    const err = validate({ employeeId: "x", ...req.body }); // employeeId not required on update
    if (err && err !== "Employee is required.") {
      return res.status(400).json({ success: false, message: err });
    }
    const doc = await EmployeeDeduction.findByIdAndUpdate(req.params.id, { $set: req.body }, {
      new: true,
      runValidators: true,
    });
    if (!doc) return res.status(404).json({ success: false, message: "Deduction not found" });
    recordAudit("employee-deduction:updated", req, { id: req.params.id, name: doc.name });
    res.json({ success: true, data: doc });
  } catch (err) {
    console.error("updateEmployeeDeduction error:", err);
    res.status(500).json({ success: false, message: "Failed to update employee deduction" });
  }
};

// @route DELETE /api/employee-deductions/:id
export const deleteEmployeeDeduction = async (req, res) => {
  try {
    const doc = await EmployeeDeduction.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Deduction not found" });
    recordAudit("employee-deduction:deleted", req, { id: req.params.id, name: doc.name });
    res.json({ success: true, message: "Deduction deleted" });
  } catch (err) {
    console.error("deleteEmployeeDeduction error:", err);
    res.status(500).json({ success: false, message: "Failed to delete employee deduction" });
  }
};
