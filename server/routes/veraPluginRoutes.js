/*!
 * DTRMS ↔ VERA plugin route · plugin v1.0.0
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * GET /api/vera-plugin/token → { token, expiresIn }
 * Tells the central VERA (embr3-onlinesystems.cloud) who the signed-in DTRMS user is, so VERA can
 * answer from DTRMS's data at the right level. Mounted in app.js:
 *   import veraPluginRoutes from "./routes/veraPluginRoutes.js";
 *   app.use("/api/vera-plugin", veraPluginRoutes);
 * Needs VERA_SIGNING_SECRET in server/.env (VERA → VERA Chat Gateway → DTRMS → Issue key).
 */
import express from "express";
import veraPlugin from "../vera-plugin/veraToken.cjs";
import verifyToken from "../middleware/authMiddleware.js";
import User from "../models/User.js";

const { veraTokenHandler } = veraPlugin;
const router = express.Router();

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
