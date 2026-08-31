import express from "express";
import {
	getSettings,
	updateSettings,
	updateDtrFormSettings,
	getOrgChartSettings,
	updateOrgChartSettings,
} from "../controllers/settingsController.js";
import { getFeatureMaintenanceStatus } from "../middleware/maintenanceMiddleware.js";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions, requireAnyPermission } from "../middleware/permissionMiddleware.js";

const router = express.Router();

// All routes here are protected
router.use(verifyToken);

router
	.route("/")
	.get(requirePermissions(["canAccessSettings"]), getSettings)
	.put(requirePermissions(["canAccessSettings"]), updateSettings);

// DTR-form signatory config (immediate supervisor label + Regional Director).
// Editable by HR signatory managers or settings admins.
router.put(
	"/dtr-form",
	requireAnyPermission(["canEditEmployees", "canAccessSettings"]),
	updateDtrFormSettings
);

// Organizational chart config. The Dashboard chart reads it for every user, so
// the GET is open to any authenticated account; editing needs settings access.
router
	.route("/org-chart")
	.get(getOrgChartSettings)
	.put(requirePermissions(["canAccessSettings"]), updateOrgChartSettings);

// Feature-maintenance status (any authenticated user can fetch)
router.get("/feature-maintenance", getFeatureMaintenanceStatus);

export default router;