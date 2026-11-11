import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import {
  requireAnyPermission,
  requirePermissions,
} from "../middleware/permissionMiddleware.js";

import {
  uploadEmployees,
  getEmployees,
  updateEmployeeById,
  addEmployee,
  getLatestEmpNo,
  checkEmpIdUnique,
  getSignatoryEmployees,
  getUniqueSectionOrUnits,
  getEmployeeByEmpId,
  resignEmployee,
  undoResignEmployee,
  setAttendanceExemption,
  getEmployeeRecords,
  deleteEmployeeCascade,
  purgeResignedEmployeesCascade,
  searchEmployeesByEmpId,
  publicEmployeeLookup,
  lookupEmployees,
} from "../controllers/employeeController.js";
import { rateLimitByIp } from "../utils/portalGuard.js";

const router = express.Router();

// ── Public read-only route (no auth) ──
// Used by the public Employee Request Portal. Exact ID / full-name match only,
// returning just that employee's ID and name, and rate limited per visitor so
// it cannot be used to walk the staff list. (The old prefix search returned up
// to ten employees with positions; the old /public/by-emp-id returned the whole
// record including emails. HR screens use the authenticated routes below.)
router.get(
  "/public/search",
  rateLimitByIp({ windowMs: 5 * 60 * 1000, max: 30 }, "Too many lookups. Please wait a few minutes and try again."),
  publicEmployeeLookup
);

router.post(
  "/upload-employees",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  uploadEmployees
);
router.post("/", verifyToken, requirePermissions(["canEditEmployees"]), addEmployee);
router.get(
  "/",
  verifyToken,
  requirePermissions(["canViewEmployees"]),
  getEmployees
);
// Type-ahead picker. Same permission as reading the list, but bounded by a
// `limit` and projected to four fields — see lookupEmployees for why this is not
// served by GET "/".
router.get(
  "/lookup",
  verifyToken,
  requireAnyPermission(["canViewEmployees", "canViewDTR", "canProcessDTR", "canViewPayroll"]),
  lookupEmployees
);
router.get(
  "/signatories",
  verifyToken,
  requireAnyPermission(["canViewEmployees", "canViewDTR", "canViewPayroll"]),
  getSignatoryEmployees
);
router.get(
  "/unique-sections",
  verifyToken,
  requirePermissions(["canViewEmployees"]),
  getUniqueSectionOrUnits
);
router.put(
  "/:id",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  updateEmployeeById
);
router.get(
  "/latest-empno/:type",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  getLatestEmpNo
);
router.get(
  "/employees/check-empId",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  checkEmpIdUnique
);
router.get(
  "/by-emp-id/:empId",
  verifyToken,
  requirePermissions(["canViewEmployees"]),
  getEmployeeByEmpId
);
router.get(
  "/search-emp-id",
  verifyToken,
  requireAnyPermission(["canViewEmployees", "canViewDTR", "canViewPayroll"]),
  searchEmployeesByEmpId
);
// Waives late/undertime deductions. Only a designated HR approver: no admin or
// developer bypass, so neither role can grant exemptions by itself.
router.put(
  "/:id/attendance-exemption",
  verifyToken,
  requirePermissions(["canApproveAttendanceExemptions"], {
    allowAdmin: false,
    allowDeveloper: false,
  }),
  setAttendanceExemption
);
router.put(
  "/:id/resign",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  resignEmployee
);
router.put(
  "/:id/undo-resign",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  undoResignEmployee
);
router.get(
  "/:id/records",
  verifyToken,
  requirePermissions(["canViewEmployees"]),
  getEmployeeRecords
);
router.delete(
  "/resigned/purge",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  purgeResignedEmployeesCascade
);
router.delete(
  "/:id",
  verifyToken,
  requirePermissions(["canEditEmployees"]),
  deleteEmployeeCascade
);

export default router;