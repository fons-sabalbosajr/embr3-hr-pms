import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requireAnyPermission } from "../middleware/permissionMiddleware.js";
import { getAttendanceSummary } from "../controllers/attendanceSummaryController.js";

const router = express.Router();

/**
 * Aggregated attendance for the displayed cut-off. Read-only, and it exposes
 * nothing beyond what the DTR screens already show, so it sits behind the same
 * view permissions.
 */
router.get(
  "/summary",
  verifyToken,
  requireAnyPermission(["canViewDTR", "canProcessDTR", "canViewEmployees", "canViewPayroll"]),
  getAttendanceSummary
);

export default router;
