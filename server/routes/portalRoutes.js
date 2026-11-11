import express from "express";
import { startVerification, confirmVerification } from "../controllers/portalVerificationController.js";
import { rateLimitByIp } from "../utils/portalGuard.js";

/**
 * Public request portal (no login). DTR and payslip requests are filed only
 * after the requester proves they own the email — see
 * controllers/portalVerificationController.js.
 */
const router = express.Router();

router.post("/verify/start", startVerification);
router.post(
  "/verify/confirm",
  rateLimitByIp({ windowMs: 15 * 60 * 1000, max: 30 }, "Too many attempts. Please wait a few minutes and try again."),
  confirmVerification
);

export default router;
