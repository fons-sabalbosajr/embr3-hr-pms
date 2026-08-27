import express from "express";
import multer from "multer";
import verifyToken from "../middleware/authMiddleware.js";
import { requirePermissions } from "../middleware/permissionMiddleware.js";
import {
  list,
  catalog,
  create,
  update,
  remove,
  uploadAttachment,
} from "../controllers/leaveOffsetController.js";

const router = express.Router();

// Memory storage, 10 MB — matching the WFH attachment limit.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

router.use(verifyToken);

// Reading is available to anyone who can view DTR data; writing needs the
// DTR-processing permission, because an approved leave changes payroll.
router.get("/catalog", catalog);
router.get("/", requirePermissions(["canViewDTR"]), list);
router.post("/", requirePermissions(["canProcessDTR"]), create);
router.put("/:id", requirePermissions(["canProcessDTR"]), update);
router.delete("/:id", requirePermissions(["canProcessDTR"]), remove);

// ── Upload the filled leave / CTO form ──
router.post(
  "/upload",
  requirePermissions(["canProcessDTR"]),
  (req, res, next) => {
    upload.single("file")(req, res, (err) => {
      if (err) {
        // A multer error (size limit, bad field) is the caller's problem, not a
        // server fault — report it as a 400 with the reason.
        return res
          .status(400)
          .json({ success: false, message: err.message || "Upload error" });
      }
      next();
    });
  },
  uploadAttachment
);

export default router;
