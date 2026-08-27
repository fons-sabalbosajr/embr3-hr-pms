import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";
import {
  getStatus,
  chat,
  getConfig,
  updateConfig,
  testConnection,
  getUsage,
  getLogs,
  getPublicStatus,
  publicChat,
} from "../controllers/veraController.js";

const router = express.Router();

// ── PUBLIC portal surface (NO authentication) ────────────────────────────────
// Registered BEFORE the token middleware, so these two are the only VERA
// endpoints reachable without signing in. They serve the employee request
// portal, use their own narrow knowledge base, refuse every record lookup, and
// are rate limited by IP inside the controller. Both are off unless an
// administrator has explicitly enabled the portal assistant.
router.get("/public-status", getPublicStatus);
router.post("/public-chat", publicChat);

// Everything below requires a signed-in account.
router.use(verifyToken);

// ── Assistant, for every signed-in user ──────────────────────────────────────
// No extra permission: the assistant explains the pages a user can already
// reach, and it can never read a record. Its knowledge base is scoped by role
// inside the controller, so an HR account never receives administration or
// developer articles.
router.get("/status", getStatus);
router.post("/chat", chat);

// ── Administration ───────────────────────────────────────────────────────────
// Configuration, usage and logs require settings access. `requirePermissions`
// also admits admin and developer accounts.
const requireSettings = requirePermissions(["canAccessSettings"]);

router.get("/config", requireSettings, getConfig);
router.put("/config", requireSettings, updateConfig);
router.post("/test", requireSettings, testConnection);
router.get("/usage", requireSettings, getUsage);
router.get("/logs", requireSettings, getLogs);

export default router;
