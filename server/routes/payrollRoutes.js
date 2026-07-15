import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions, requireDeveloperOnly } from "../middleware/permissionMiddleware.js";
import {
  previewPayroll,
  savePayroll,
  listComputations,
  getComputation,
  deleteComputation,
  computeForEmployee,
} from "../controllers/payrollController.js";

const router = express.Router();

router.use(verifyToken);

// TEMPORARY PAYROLL RESTRICTION:
// Payroll is restricted to Developer access while the module is under development.
// HR access will be enabled after Payroll validation and stabilization.
// Applied centrally here so every Payroll endpoint (preview, save, computations,
// per-employee compute) is covered without repeating the check per route.
router.use(requireDeveloperOnly);

// Read / preview computations
router.post("/preview", requirePermissions(["canViewPayroll"]), previewPayroll);
router.get("/preview", requirePermissions(["canViewPayroll"]), previewPayroll);
router.get("/employee/:employeeId", requirePermissions(["canViewPayroll"]), computeForEmployee);
router.get("/computations", requirePermissions(["canViewPayroll"]), listComputations);
router.get("/computations/:id", requirePermissions(["canViewPayroll"]), getComputation);

// Write / persist computations
router.post("/save", requirePermissions(["canProcessDTR"]), savePayroll);
router.delete("/computations/:id", requirePermissions(["canProcessDTR"]), deleteComputation);

export default router;
