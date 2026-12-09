import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import maintenanceMiddleware from "./middleware/maintenanceMiddleware.js";
import compression from "compression";
import helmet from "helmet";
import mongoose from "mongoose";
import path from "path";

// Import your routes
import authRoutes from "./routes/authRoutes.js";
import protectedRoutes from "./routes/protectedRoutes.js";
import employeeRoutes from "./routes/employeeRoutes.js";
import dtrRoutes from "./routes/dtrRoutes.js";
import dtrLogRoutes from "./routes/dtrLogRoutes.js";
import dtrDataRoutes from "./routes/dtrDataRoutes.js";
import trainingRoutes from "./routes/trainingRoutes.js";
import employeeDocRoutes from "./routes/employeeDocRoutes.js";
import employeeSalaryRoutes from "./routes/employeeSalaryRoutes.js";
import settingsRoutes from "./routes/settingsRoutes.js";
import deductionTypeRoutes from "./routes/deductionTypeRoutes.js";
import employeeDeductionRoutes from "./routes/employeeDeductionRoutes.js";
import payslipRequestRoutes from "./routes/payslipRequestRoutes.js";
import dtrRequestRoutes from "./routes/dtrRequestRoutes.js";
import dtrGenerationLogRoutes from "./routes/dtrGenerationLogRoutes.js";
import devRoutes from "./routes/devRoutes.js";
import localHolidayRoutes from "./routes/localHolidayRoutes.js";
import suspensionRoutes from "./routes/suspensionRoutes.js";
import workFromHomeRoutes from "./routes/workFromHomeRoutes.js";
import wfhGroupRoutes from "./routes/wfhGroupRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import announcementRoutes from "./routes/announcementRoutes.js";
import uploadRoutes from "./routes/uploadRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";
import featureRoutes from "./routes/features.js";
import bugReportRoutes from "./routes/bugReportRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import dtrResolutionRoutes from "./routes/dtrResolutionRoutes.js";
import payrollRoutes from "./routes/payrollRoutes.js";
import veraPluginRoutes from "./routes/veraPluginRoutes.js";
import veraHealth from "./vera-plugin/veraHealth.cjs";
import attendanceSummaryRoutes from "./routes/attendanceSummaryRoutes.js";
import leaveOffsetRoutes from "./routes/leaveOffsetRoutes.js";
import demoEnforcement from "./middleware/demoEnforcement.js";
import { recordAppError, isExpectedStatus } from "./utils/bugReportTracker.js";
import { getAllowedOrigins } from "./utils/clientUrl.js";
import portalRoutes from "./routes/portalRoutes.js";

dotenv.config();
const app = express();
// Counts requests, 5xx errors and route timings for VERA's System Monitoring (GET /api/vera-plugin/health).
app.use(veraHealth.veraHealthCollector());

// Allow multiple client origins via comma-separated CLIENT_ORIGIN (+ FRONTEND_URL)
const allowedOrigins = getAllowedOrigins();
app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : true,
    credentials: true,
  })
);
// Security and performance middleware
app.use(
  helmet({
    contentSecurityPolicy: false, // keep simple unless you define CSP for your app
    // Allow images and other static assets to be requested cross-origin (e.g., front-end dev server at :5175)
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
app.use(compression());
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// Serve user-uploaded assets (e.g., avatars) directly
// Place BEFORE maintenance middleware so avatars are always retrievable
const configuredUploads = process.env.AVATAR_UPLOAD_DIR;
let resolvedUploads = configuredUploads
  ? (path.isAbsolute(configuredUploads)
      ? configuredUploads
      : path.resolve(process.cwd(), configuredUploads))
  : path.resolve(process.cwd(), "server", "uploads");
// Normalize potential trailing slashes
resolvedUploads = resolvedUploads.replace(/[/\\]+$/, "");
app.use("/uploads", express.static(resolvedUploads));

// Attachment fallback storage (leave / CTO and WFH forms saved on this server
// when Google Drive is not configured for a service account — see
// utils/attachmentStorage.js). It defaults to the same root as above; this
// second mount exists only so that setting ATTACHMENT_UPLOAD_DIR to a different
// directory does not silently produce URLs that 404.
const attachmentDir = process.env.ATTACHMENT_UPLOAD_DIR;
if (attachmentDir) {
  const resolvedAttachments = (path.isAbsolute(attachmentDir)
    ? attachmentDir
    : path.resolve(process.cwd(), attachmentDir)
  ).replace(/[/\\]+$/, "");
  if (resolvedAttachments !== resolvedUploads) {
    app.use("/uploads", express.static(resolvedAttachments));
  }
}

// Server-side demo enforcement middleware (deny-list + optional global read-only).
// Placed before route mounting so it can intercept write requests early.
app.use(demoEnforcement);

// Apply maintenance middleware for most routes, but allow auth routes to pass so
// users can still login and verify during maintenance. Dev routes are not bypassed here.
app.use((req, res, next) => {
  const path = req.path || "";
  if (path.startsWith("/api/users")) return next();
  return maintenanceMiddleware(req, res, next);
});

// --- API Routes ---
app.use("/api/users", authRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/protected", protectedRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/dtr", dtrRoutes);
app.use("/api/dtrlogs", dtrLogRoutes);
app.use("/api/dtr-generation-logs", dtrGenerationLogRoutes);
app.use("/api/dtrdatas", dtrDataRoutes);
app.use("/api/trainings", trainingRoutes);
app.use("/api/employee-docs", employeeDocRoutes);
app.use("/api/employee-salaries", employeeSalaryRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/deduction-types", deductionTypeRoutes);
app.use("/api/employee-deductions", employeeDeductionRoutes);
app.use("/api/payslip-requests", payslipRequestRoutes);
app.use("/api/dtr-requests", dtrRequestRoutes);
app.use("/api/portal", portalRoutes);
// Mount developer routes (protected via auth + role checks inside the routes/controllers)
app.use("/api/dev", devRoutes);
app.use("/api/local-holidays", localHolidayRoutes);
app.use("/api/suspensions", suspensionRoutes);
app.use("/api/work-from-home", workFromHomeRoutes);
app.use("/api/wfh-groups", wfhGroupRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/announcements", announcementRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/features", featureRoutes);
app.use("/api/bug-report", bugReportRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/dtr-resolutions", dtrResolutionRoutes);
app.use("/api/payroll", payrollRoutes);
app.use("/api/vera-plugin", veraPluginRoutes);
app.use("/api/leave-offsets", leaveOffsetRoutes);
app.use("/api/attendance", attendanceSummaryRoutes);

// Basic health endpoint for platform probes
app.get("/healthz", (req, res) => {
  const dbState = mongoose.connection.readyState;
  const dbStatus = dbState === 1 ? "connected" : dbState === 2 ? "connecting" : dbState === 3 ? "disconnecting" : "disconnected";
  res.json({
    status: "ok",
    uptime: process.uptime(),
    pid: process.pid,
    db: dbStatus,
    timestamp: new Date().toISOString(),
  });
});

// ── Centralized error capture ───────────────────────────────────────────
// Every controller in this app already handles its own errors (try/catch +
// its own JSON response) and never calls next(err), so this middleware
// won't see those — that's fine, they're already handled responses, not
// bugs to track. What DOES reach here: errors Express itself raises before
// a route handler runs (e.g. express.json() on malformed JSON), and any
// future/overlooked code path that calls next(err). Kept as one place
// instead of adding bug-report calls to every controller.
app.use((err, req, res, next) => {
  // Multer rejects oversized/malformed uploads with a MulterError that carries
  // no HTTP status — without this it would surface as a 500 and be logged as a
  // server bug. It is the client's upload that is at fault, so say so.
  if (err?.name === "MulterError") {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    if (res.headersSent) return next(err);
    return res.status(status).json({ success: false, message: err.message });
  }
  const status = err?.status || err?.statusCode || 500;
  if (!isExpectedStatus(status)) {
    recordAppError({
      message: err?.message || "Unhandled Express error",
      stack: err?.stack,
      errorType: err?.name || "Error",
      source: "backend",
      route: `${req.method} ${req.route?.path || req.path || ""}`,
      ip: req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "",
      userAgent: req.headers["user-agent"] || "",
    }); // fire-and-forget; recordAppError never throws
  }
  if (res.headersSent) return next(err);
  res.status(status).json({ success: false, message: "Server error" });
});

export default app;
