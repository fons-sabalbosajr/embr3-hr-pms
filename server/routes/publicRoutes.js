import express from "express";
import { getDemoInfo, getPublicSecuritySettings, getPublicDtrFormSettings, getPublicHolidayDecor } from "../controllers/settingsController.js";
import { reportBug } from "../controllers/bugReportController.js";
import { logDemoImport } from "../controllers/demoController.js";

const router = express.Router();

router.get("/demo-info", getDemoInfo);
router.get("/security-settings", getPublicSecuritySettings);
router.get("/dtr-form-settings", getPublicDtrFormSettings);
router.get("/holiday-decor", getPublicHolidayDecor);
router.post("/bug-report", reportBug);
router.post("/demo-import-log", logDemoImport);

export default router;
