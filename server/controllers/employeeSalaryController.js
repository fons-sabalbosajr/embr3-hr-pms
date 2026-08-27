import EmployeeSalary from "../models/EmployeeSalary.js";
import Employee from "../models/Employee.js"; // To check if employee exists
import { recordAudit } from '../utils/auditHelper.js';
import { syncPayrollAfterSalaryChange } from "./payrollController.js";

/**
 * Keep saved payroll in step with a salary change.
 *
 * Deliberately awaited but never allowed to fail the salary write: the edit the
 * user asked for succeeded, and payroll follow-up is a consequence of it. A
 * failure here is logged and reported alongside the saved record rather than
 * rolled back, because rejecting a valid salary correction because an unrelated
 * old payroll row could not recompute would be the worse outcome.
 */
async function syncPayroll(employeeId, req, reason) {
  if (!employeeId) return null;
  try {
    const sync = await syncPayrollAfterSalaryChange({ employeeId, req, reason });
    if (sync.recomputed || sync.flagged || sync.errors.length) {
      console.log(
        `[Salary] payroll sync for employee ${employeeId}: ` +
          `${sync.recomputed} recomputed, ${sync.flagged} flagged as stale, ` +
          `${sync.skipped} unaffected, ${sync.errors.length} failed`
      );
    }
    return sync;
  } catch (e) {
    console.error(`[Salary] payroll sync failed for employee ${employeeId}: ${e.message}`);
    return { recomputed: 0, flagged: 0, skipped: 0, errors: [{ message: e.message }] };
  }
}

/** A short, human sentence describing what the sync did, for the UI. */
function syncNotice(sync) {
  if (!sync) return undefined;
  const parts = [];
  if (sync.recomputed) {
    parts.push(
      `${sync.recomputed} saved payroll record${sync.recomputed > 1 ? "s" : ""} recomputed`
    );
  }
  if (sync.flagged) {
    parts.push(
      `${sync.flagged} approved or locked record${sync.flagged > 1 ? "s" : ""} flagged for review — ` +
        `these are not changed automatically`
    );
  }
  if (sync.errors?.length) {
    parts.push(`${sync.errors.length} could not be recomputed`);
  }
  return parts.length ? parts.join("; ") + "." : undefined;
}

// Get all employee salary records, optionally populate employee details
export const getAllEmployeeSalaries = async (req, res) => {
  try {
    const employeeSalaries = await EmployeeSalary.find().populate("employeeId");
    res.status(200).json(employeeSalaries);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get a single employee salary record by employeeId
export const getEmployeeSalaryByEmployeeId = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const employeeSalary = await EmployeeSalary.findOne({ employeeId }).populate("employeeId");
    if (!employeeSalary) {
      return res.status(404).json({ message: "Employee salary record not found" });
    }
    res.status(200).json(employeeSalary);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Create a new employee salary record
export const createEmployeeSalary = async (req, res) => {
  const { employeeId } = req.body;

  // Check if employee exists
  const employeeExists = await Employee.findById(employeeId);
  if (!employeeExists) {
    return res.status(404).json({ message: "Employee not found" });
  }

  // Check if salary record already exists for this employee
  const existingSalary = await EmployeeSalary.findOne({ employeeId });
  if (existingSalary) {
    return res.status(409).json({ message: "Salary record already exists for this employee" });
  }

  const newEmployeeSalary = new EmployeeSalary(req.body);
  try {
    const savedEmployeeSalary = await newEmployeeSalary.save();
    recordAudit('salary:created', req, { id: String(savedEmployeeSalary._id), employeeId });
    // Encoding a rate for the first time can turn a "No rate" exception row into
    // a real computation, so any saved payroll for this employee is refreshed.
    const sync = await syncPayroll(employeeId, req, "Employee salary record created");
    res.status(201).json({ ...savedEmployeeSalary.toObject(), payrollSync: syncNotice(sync) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Update an existing employee salary record
export const updateEmployeeSalary = async (req, res) => {
  const { id } = req.params; // This 'id' will be the _id of the EmployeeSalary document
  try {
    // Read the rate BEFORE the write so the audit entry and the reason line say
    // what actually changed rather than just "something did".
    const before = await EmployeeSalary.findById(id).lean();

    const updatedEmployeeSalary = await EmployeeSalary.findByIdAndUpdate(
      id,
      req.body,
      { new: true, runValidators: true }
    ).populate("employeeId");
    if (!updatedEmployeeSalary) {
      return res.status(404).json({ message: "Employee salary record not found" });
    }
    const employeeId =
      updatedEmployeeSalary.employeeId?._id || updatedEmployeeSalary.employeeId;
    recordAudit('salary:updated', req, { id, employeeId });

    const rateOf = (s) =>
      s?.salaryType === "Contract of Service"
        ? Number(s?.ratePerMonth) || 0
        : Number(s?.basicSalary) || Number(s?.ratePerMonth) || 0;
    const oldRate = rateOf(before);
    const newRate = rateOf(updatedEmployeeSalary);
    const reason =
      Math.abs(oldRate - newRate) >= 0.01
        ? `Monthly rate changed from ${oldRate} to ${newRate}`
        : "Employee salary record updated";

    const sync = await syncPayroll(employeeId, req, reason);
    res
      .status(200)
      .json({ ...updatedEmployeeSalary.toObject(), payrollSync: syncNotice(sync) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Delete an employee salary record
export const deleteEmployeeSalary = async (req, res) => {
  const { id } = req.params; // This 'id' will be the _id of the EmployeeSalary document
  try {
    const deletedEmployeeSalary = await EmployeeSalary.findByIdAndDelete(id);
    if (!deletedEmployeeSalary) {
      return res.status(404).json({ message: "Employee salary record not found" });
    }
    recordAudit('salary:deleted', req, { id });
    // Removing the rate makes payroll uncomputable for this employee, which the
    // engine reports as an exception rather than as zero pay — so the saved
    // records must be refreshed to show that instead of stale figures.
    const sync = await syncPayroll(
      deletedEmployeeSalary.employeeId,
      req,
      "Employee salary record deleted"
    );
    res.status(200).json({
      message: "Employee salary record deleted successfully",
      payrollSync: syncNotice(sync),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
