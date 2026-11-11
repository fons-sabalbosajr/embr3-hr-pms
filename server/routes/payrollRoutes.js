import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import {
  requirePermissions,
  requireAnyPermission,
} from "../middleware/permissionMiddleware.js";
import {
  previewPayroll,
  savePayroll,
  listComputations,
  getComputation,
  deleteComputation,
  computeForEmployee,
  setPayrollOverride,
  clearPayrollOverride,
  reviewPayroll,
  approvePayroll,
  lockPayroll,
  unlockPayroll,
  reopenPayroll,
  listOverrides,
  payrollSummary,
  premiumReport,
  salaryEquivalenceReport,
  setPayrollRemarks,
  setEmployeeDeduction,
} from "../controllers/payrollController.js";

const router = express.Router();

router.use(verifyToken);

// Authorization is per-route below: `canViewPayroll` for reads, a
// payroll-processing permission for anything that computes or mutates money.
// Any account type (co-admin included) reaches Payroll through those flags —
// the role name grants nothing on its own.

// ── Read / preview ────────────────────────────────────────────────────────────
router.post("/preview", requirePermissions(["canViewPayroll"]), previewPayroll);
router.get("/preview", requirePermissions(["canViewPayroll"]), previewPayroll);
router.get("/employee/:employeeId", requirePermissions(["canViewPayroll"]), computeForEmployee);
router.get("/computations", requirePermissions(["canViewPayroll"]), listComputations);
router.get("/computations/:id", requirePermissions(["canViewPayroll"]), getComputation);

// ── Reports (read-only aggregates over saved computations) ────────────────────
router.get("/summary", requirePermissions(["canViewPayroll"]), payrollSummary);
router.get("/overrides", requirePermissions(["canViewPayroll"]), listOverrides);
router.get("/premium", requirePermissions(["canViewPayroll"]), premiumReport);
router.get("/salary-equivalence", requirePermissions(["canViewPayroll"]), salaryEquivalenceReport);

// ── Compute / persist ────────────────────────────────────────────────────────
// `canProcessDTR` is accepted for backward compatibility with existing operator
// accounts that predate the dedicated payroll permission.
const canProcess = requireAnyPermission(["canProcessPayroll", "canProcessDTR"]);

router.post("/save", canProcess, savePayroll);
router.post("/calculate", canProcess, savePayroll); // alias: compute + persist
router.post("/recalculate", canProcess, savePayroll); // alias: same authoritative path
router.delete("/computations/:id", canProcess, deleteComputation);

// ── HR overrides (never overwrite the system value — see the engine) ─────────
// Overrides mutate money, so they require the payroll-processing permission on
// the SERVER regardless of what the UI allows.
router.post("/computations/:id/override", canProcess, setPayrollOverride);
router.delete("/computations/:id/override/:field", canProcess, clearPayrollOverride);
router.delete("/computations/:id/override", canProcess, clearPayrollOverride);

// ── Payroll Summary edits ────────────────────────────────────────────────────
router.put("/computations/:id/remarks", canProcess, setPayrollRemarks);
// Writes the employee's standing deduction record, so it needs the same
// permission as the Deductions page.
router.put(
  "/employee/:employeeId/deduction",
  requirePermissions(["canChangeDeductions"]),
  setEmployeeDeduction
);

// ── Lifecycle ────────────────────────────────────────────────────────────────
router.post("/computations/:id/review", canProcess, reviewPayroll);
router.post("/computations/:id/approve", canProcess, approvePayroll);
router.post("/computations/:id/lock", canProcess, lockPayroll);
router.post("/computations/:id/reopen", canProcess, reopenPayroll);
// Unlocking a released payroll is the most sensitive action in the module and is
// restricted to admin/developer accounts (requirePermissions bypasses for both).
router.post("/computations/:id/unlock", requirePermissions(["canAccessSettings"]), unlockPayroll);

// Bulk variants (ids in the body) for period-wide review/approve/lock.
router.post("/review", canProcess, reviewPayroll);
router.post("/approve", canProcess, approvePayroll);
router.post("/lock", canProcess, lockPayroll);
router.post("/reopen", canProcess, reopenPayroll);

export default router;
