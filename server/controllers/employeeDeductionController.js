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
