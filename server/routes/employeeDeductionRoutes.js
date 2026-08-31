import express from "express";
import {
  listEmployeeDeductions,
  createEmployeeDeduction,
  bulkCreateEmployeeDeductions,
  updateEmployeeDeduction,
  deleteEmployeeDeduction,
} from "../controllers/employeeDeductionController.js";
import authMiddleware from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";

const router = express.Router();
router.use(authMiddleware);

// Managed by HR/Developer users with the deduction-management permission.
router
  .route("/")
  .get(requirePermissions(["canChangeDeductions"]), listEmployeeDeductions)
  .post(requirePermissions(["canChangeDeductions"]), createEmployeeDeduction);
// Declared before "/:id" so the literal path is not captured as an id.
router
  .route("/bulk")
  .post(requirePermissions(["canChangeDeductions"]), bulkCreateEmployeeDeductions);
router
  .route("/:id")
  .put(requirePermissions(["canChangeDeductions"]), updateEmployeeDeduction)
  .delete(requirePermissions(["canChangeDeductions"]), deleteEmployeeDeduction);

export default router;
