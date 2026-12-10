/*!
 * DTRMS ↔ VERA plugin route · plugin v1.4.0
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * GET /api/vera-plugin/token → { token, expiresIn }
 * POST /api/vera-plugin/lookup → a read-only figure VERA asks for on behalf of the signed-in user who asked
 *   it (utils/veraLookups.js: attendance summary, an employee's attendance, leave credits, employee
 *   summary). Signed by VERA with VERA_SIGNING_SECRET; runs only if that user's DTRMS permissions allow it
 *   AND VERA's clearance for them does.
 * GET /api/vera-plugin/health → VERA's health JSON (System Monitoring): traffic, errors, CPU, memory,
 *   disk, database ping, busiest endpoints. Numbers only for VERA: its health checks are signed with
 *   DTRMS's VERA_SIGNING_SECRET (already set for VERA Chat), or carry VERA_HEALTH_KEY; otherwise just
 *   { status: "ok" }. Needs, in app.js before the routes:
 *     import veraHealth from "./vera-plugin/veraHealth.cjs";
 *     app.use(veraHealth.veraHealthCollector());
 * Tells the central VERA (embr3-onlinesystems.cloud) who the signed-in DTRMS user is, so VERA can
 * answer from DTRMS's data at the right level. Mounted in app.js:
 *   import veraPluginRoutes from "./routes/veraPluginRoutes.js";
 *   app.use("/api/vera-plugin", veraPluginRoutes);
 * Needs VERA_SIGNING_SECRET in server/.env (VERA → VERA Chat Gateway → DTRMS → Issue key).
 */
import fs from "fs";
import express from "express";
import mongoose from "mongoose";
import veraPlugin from "../vera-plugin/veraToken.cjs";
import veraHealth from "../vera-plugin/veraHealth.cjs";
import veraLookup from "../vera-plugin/veraLookup.cjs";
import verifyToken from "../middleware/authMiddleware.js";
import User from "../models/User.js";
import { dtrmsLookups } from "../utils/veraLookups.js";

const { veraTokenHandler } = veraPlugin;
const { veraHealthHandler } = veraHealth;
const { veraLookupHandler } = veraLookup;
const router = express.Router();

// Same rules as DTRMS's sign-in (authController login) and the token route below: developers pass;
// others need a verified email and an account that isn't pending or rejected. Demo accounts get nothing.
const PERMISSION_FIELDS = "isAdmin canViewDashboard canViewEmployees canViewDTR canProcessDTR canViewPayroll canProcessPayroll";
async function activeUser(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  const u = await User.findById(id).select(`name userType approvalStatus isVerified isDemo ${PERMISSION_FIELDS}`).lean();
  if (!u) return null;
  const dev = u.userType === "developer";
  if (!dev && (u.isDemo || !u.isVerified || u.approvalStatus === "pending" || u.approvalStatus === "rejected")) return null;
  return u;
}

router.post("/lookup", veraLookupHandler({ system: "dtrms", user: activeUser, lookups: dtrmsLookups }));

// DTRMS's version as VERA shows it (pm2 starts node directly, so npm_package_version isn't set).
const serverVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return undefined;
  }
})();

router.get(
  "/health",
  veraHealthHandler({
    system: "dtrms",
    version: serverVersion,
    db: async () => {
      if (mongoose.connection.readyState !== 1) return { ok: false };
      await mongoose.connection.db.admin().ping();
      return true;
    },
  }),
);

router.get(
  "/token",
  verifyToken,
  veraTokenHandler({
    system: "dtrms",
    user: async (req) => {
      const id = req.user?._id || req.user?.id;
      if (!id) return null;
      // verifyToken doesn't load these, so read them here. Same rules as DTRMS's sign-in
      // (authController login): developers pass; others need a verified email and an account
      // that isn't pending or rejected (accounts from before approvals have no status and pass).
      const u = await User.findById(id).select("name username email userType approvalStatus isVerified isDemo").lean();
      if (!u) return null;
      const dev = u.userType === "developer";
      if (!dev && (!u.isVerified || u.approvalStatus === "pending" || u.approvalStatus === "rejected")) return null;
      return {
        sub: String(u._id),
        name: u.name || u.username || "",
        email: u.email || "",
        // VERA decides what a user may see from this role (VERA → Account User Management → role lists):
        // developer → record-level answers · administrator → counts and totals · others → library only.
        // Demo accounts are "demo", which is in no list. A developer stays "developer" even when
        // flagged demo, as DTRMS itself does (middleware/demoEnforcement.js: developers bypass demo).
        role: u.isDemo && !dev ? "demo" : String(u.userType || "").toLowerCase(),
      };
    },
  }),
);

export default router;
