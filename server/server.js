// server.js
import http from "http";
import connectDB from "./config/db.js";
import { ensureUserTypes } from "./utils/bootstrap.js";
import { initSocket } from "./socket.js";
import { verifyEmailTransport, closeEmailTransport } from "./utils/email.js";
import mongoose from "mongoose";
import Settings from "./models/Settings.js";
import app from "./app.js";
import { recordAppError } from "./utils/bugReportTracker.js";

// Safety-net capture for errors that escape Express entirely (e.g. a
// forgotten .catch() on a detached async call). This is observability only —
// intentionally does NOT call process.exit(); changing crash/restart policy
// is a separate decision from tracking that an error happened.
process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error("[UnhandledRejection]", err);
  recordAppError({
    message: err.message,
    stack: err.stack,
    errorType: err.name || "UnhandledRejection",
    source: "backend",
    route: "process:unhandledRejection",
  });
});

process.on("uncaughtException", (err) => {
  console.error("[UncaughtException]", err);
  recordAppError({
    message: err?.message,
    stack: err?.stack,
    errorType: err?.name || "UncaughtException",
    source: "backend",
    route: "process:uncaughtException",
  });
});

// Prefer PORT for Render/Heroku compatibility, fallback to SERVER_PORT and 5000 locally
const PORT = process.env.PORT || process.env.SERVER_PORT || 5000;
const HOST = process.env.SERVER_HOST || "0.0.0.0";
const server = http.createServer(app);

// Initialize Socket.IO Server
initSocket(server);

// --- Start Server ---
connectDB().then(async () => {
  await ensureUserTypes(); // Run bootstrap logic after DB connection

  // Migrate sessionTimeout: bump from old 30-min default to 480 (8h) if unchanged
  try {
    const s = await Settings.getSingleton();
    if (s?.security?.sessionTimeout === 30) {
      s.security.sessionTimeout = 480;
      await s.save();
      console.log("[Migration] sessionTimeout bumped 30m → 480m (8h)");
    }
  } catch (_) {}

  // Start listening ASAP so Render can detect the open port even if email verification is slow
  server.listen(PORT, HOST, () => {
    console.log(
      `Server running at http://${HOST}:${PORT} (env.PORT=${
        process.env.PORT || "unset"
      })`
    );
  });

  // Verify email transport in the background (non-blocking)
  if ((process.env.NODE_ENV || "development").toLowerCase() !== "test") {
    verifyEmailTransport().catch(() => {});
  }
});

// --- Graceful shutdown ---
// pm2 (see ecosystem.config.cjs) and container runtimes signal a restart rather
// than killing the process, so without this handler in-flight requests were cut
// mid-response and the pooled SMTP connections were severed instead of drained.
let shuttingDown = false;

const shutdown = async (signal) => {
  if (shuttingDown) return; // a second Ctrl-C should not re-enter
  shuttingDown = true;
  console.log(`[Shutdown] ${signal} received — closing gracefully...`);

  // Hard deadline: never hang a deploy waiting on a stuck connection.
  const forceExit = setTimeout(() => {
    console.error("[Shutdown] Timed out after 10s — forcing exit.");
    process.exit(1);
  }, 10000);
  forceExit.unref();

  try {
    // Stop accepting new connections, then let open ones finish.
    await new Promise((resolve) => server.close(resolve));
    closeEmailTransport();
    await mongoose.connection.close(false);
    console.log("[Shutdown] Closed cleanly.");
    clearTimeout(forceExit);
    process.exit(0);
  } catch (err) {
    console.error("[Shutdown] Error while closing:", err?.message || err);
    clearTimeout(forceExit);
    process.exit(1);
  }
};

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    shutdown(signal);
  });
}

export { app, server };
