import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requireDeveloperOnly } from "../middleware/permissionMiddleware.js";
import {
  getStatus,
  chat,
  chatModels,
  getModels,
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
// The model picker in the chat. Answers `choice: false` to everyone but the
// developer account (checked inside the controller).
router.get("/chat-models", chatModels);

// ── Administration ───────────────────────────────────────────────────────────
// VERA's configuration, model usage and logs are the developer account's only
// (Administrator › VERA Assistant). No isAdmin / permission-flag bypass.
router.get("/config", requireDeveloperOnly, getConfig);
router.put("/config", requireDeveloperOnly, updateConfig);
router.post("/test", requireDeveloperOnly, testConnection);
router.get("/usage", requireDeveloperOnly, getUsage);
router.get("/models", requireDeveloperOnly, getModels);
router.get("/logs", requireDeveloperOnly, getLogs);

export default router;
