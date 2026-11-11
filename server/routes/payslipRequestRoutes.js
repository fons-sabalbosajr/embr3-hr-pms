import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";
import { createPayslipRequest, getPayslipRequests, markAllPayslipRequestsAsRead, markNotificationAsRead, deletePayslipRequest, updatePayslipRequest, sendPayslipEmail, releasePayslipRequest } from "../controllers/payslipRequestController.js";
import {
	verifyInstantPayslip,
	getSelfServiceStatus,
	getSelfServiceSettings,
	updateSelfServiceSettings,
	getReadinessReport,
	getDeductionCheck,
	getComputedPayslip,
} from "../controllers/payslipSelfServiceController.js";

const router = express.Router();

// HR / back-office create (the Send Payslip dialog). The public portal does NOT
// use this: it files through /api/portal/verify, which first proves the
// requester owns the email and lets VERA hold a request whose email looks wrong.
router.post("/", verifyToken, requirePermissions(["canProcessPayroll"]), createPayslipRequest);

// ── Self-service (VERA readiness check + instant download) ──
// Literal paths are declared before "/:id" so they are not captured as ids.
router.get("/self-service/status", getSelfServiceStatus); // public: on/off only
router.post("/instant/verify", verifyInstantPayslip); // public: needs the emailed code
router.get(
	"/self-service/settings",
	verifyToken,
	requirePermissions(["canAccessSettings"]),
	getSelfServiceSettings
);
router.put(
	"/self-service/settings",
	verifyToken,
	requirePermissions(["canAccessSettings"]),
	updateSelfServiceSettings
);
// HR quick-check of an employee's deduction records for a request, and the
// request's payslip computed from those records (preview / send).
router.get(
	"/deduction-check/:empId",
	verifyToken,
	requirePermissions(["canViewPayroll"]),
	getDeductionCheck
);
router.get(
	"/:id/computed",
	verifyToken,
	requirePermissions(["canProcessPayroll"]),
	getComputedPayslip
);
router.get(
	"/self-service/readiness",
	verifyToken,
	requirePermissions(["canViewPayroll"]),
	getReadinessReport
);

router.get("/", verifyToken, requirePermissions(["canViewPayroll"]), getPayslipRequests); // <-- added
router.put(
	"/:id/read",
	verifyToken,
	requirePermissions(["canViewPayroll"]),
	markNotificationAsRead
);
router.put(
	"/read-all",
	verifyToken,
	requirePermissions(["canViewPayroll"]),
	markAllPayslipRequestsAsRead
); // must be before :id
router.put(
	"/:id",
	verifyToken,
	requirePermissions(["canProcessPayroll"]),
	updatePayslipRequest
);
// Release a request VERA held because its email may not be the employee's.
router.put(
	"/:id/release",
	verifyToken,
	requirePermissions(["canProcessPayroll"]),
	releasePayslipRequest
);
router.delete(
	"/:id",
	verifyToken,
	requirePermissions(["canProcessPayroll"]),
	deletePayslipRequest
);
router.post(
	"/:id/send-email",
	verifyToken,
	requirePermissions(["canProcessPayroll"]),
	sendPayslipEmail
);

export default router;
