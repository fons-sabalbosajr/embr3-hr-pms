import express from "express";
import { getSettings, updateSettings, updateDtrFormSettings } from "../controllers/settingsController.js";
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

// Feature-maintenance status (any authenticated user can fetch)
router.get("/feature-maintenance", getFeatureMaintenanceStatus);

export default router;