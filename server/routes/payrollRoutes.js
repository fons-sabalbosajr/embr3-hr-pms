import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";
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
