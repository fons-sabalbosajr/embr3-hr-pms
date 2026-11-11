import express from "express";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";
import {
  createDTRRequest,
  getDTRRequests,
  markAllDTRRequestsAsRead,
  markDTRRequestAsRead,
  updateDTRRequest,
  deleteDTRRequest,
  sendDTREmail,
  releaseDTRRequest,
  sendDTRBatch,
} from "../controllers/dtrRequestController.js";

const router = express.Router();

// HR / back-office create. The public portal does NOT use this: it files
// through /api/portal/verify, which first proves the requester owns the email
// (one-time code) and lets VERA hold a request whose email looks wrong.
router.post("/", verifyToken, requirePermissions(["canProcessDTR"]), createDTRRequest);
// Send every month of a request in one email (PDFs generated in the browser).
router.post("/send-batch", verifyToken, requirePermissions(["canProcessDTR"]), sendDTRBatch);
// Release a request VERA held because its email may not be the employee's.
router.put("/:id/release", verifyToken, requirePermissions(["canProcessDTR"]), releaseDTRRequest);
// Admin endpoints
router.get("/", verifyToken, requirePermissions(["canViewDTR"]), getDTRRequests);
router.put(
  "/:id/read",
  verifyToken,
  requirePermissions(["canViewDTR"]),
  markDTRRequestAsRead
);
router.put(
  "/read-all",
  verifyToken,
  requirePermissions(["canViewDTR"]),
  markAllDTRRequestsAsRead
); // must be before :id
router.put(
  "/:id",
  verifyToken,
  requirePermissions(["canProcessDTR"]),
  updateDTRRequest
);
router.delete(
  "/:id",
  verifyToken,
  requirePermissions(["canProcessDTR"]),
  deleteDTRRequest
);
router.post(
  "/:id/send-email",
  verifyToken,
  requirePermissions(["canProcessDTR"]),
  sendDTREmail
);

export default router;
