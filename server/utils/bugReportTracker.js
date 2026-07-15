import crypto from "crypto";
import BugReport from "../models/BugReport.js";

// Centralized runtime-error tracking used by both the frontend-facing
// /bug-report/runtime endpoint and the backend's own global error capture
// (Express error middleware + process-level handlers in app.js/server.js).
// Keeping this in one place means no controller needs its own bug-report
// persistence code — see server/app.js and server/server.js for the two
// call sites.

// Patterns that must never be persisted, even if they end up inside an
// error message or stack trace (e.g. interpolated into a thrown Error).
const SECRET_PATTERNS = [
  /(authorization\s*:\s*)(bearer\s+\S+)/gi,
  /(password["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
  /(passwordHash["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
  /(token["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
  /(secret["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
  /(mongodb(\+srv)?:\/\/)[^\s"']+/gi,
  /(smtp[a-z]*["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi,
  // Bare JWTs (three base64url segments) that might leak into a message
  /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g,
];

const sanitizeText = (text) => {
  if (!text) return "";
  let s = String(text);
  for (const re of SECRET_PATTERNS) {
    s = s.replace(re, (match, p1) => (p1 ? `${p1}[REDACTED]` : "[REDACTED]"));
  }
  return s;
};

// HTTP status codes that represent expected/handled outcomes, not bugs.
const EXPECTED_STATUS_CODES = new Set([400, 401, 403, 404, 409, 422, 429]);

export const isExpectedStatus = (status) => EXPECTED_STATUS_CODES.has(Number(status));

/**
 * Record (or bump the occurrence count of) a tracked runtime error.
 * Never throws — a failure here must not cascade into another error, and
 * must not report itself (no recursive bug-report-about-the-bug-reporter).
 *
 * @param {object} params
 * @param {string} params.message - error message (will be sanitized+truncated)
 * @param {string} [params.stack] - stack trace (will be sanitized+truncated)
 * @param {string} [params.errorType] - e.g. "TypeError", "CastError"
 * @param {string} [params.source] - module/source, e.g. "backend", "runtime"
 * @param {string} [params.route] - e.g. "PUT /api/users/:id/access"
 * @param {string} [params.pageUrl]
 * @param {string} [params.userAgent]
 * @param {string} [params.ip]
 */
export const recordAppError = async ({
  message,
  stack,
  errorType = "Error",
  source = "backend",
  route = "",
  pageUrl = "",
  userAgent = "",
  ip = "",
} = {}) => {
  try {
    if (!message) return;
    const safeMessage = sanitizeText(String(message)).slice(0, 500);
    const safeStack = stack ? sanitizeText(String(stack)).slice(0, 4000) : "";
    const safeRoute = route ? String(route).slice(0, 200) : "";
    const safeType = errorType ? String(errorType).slice(0, 100) : "Error";

    // Stable fingerprint: type + normalized message + source + route.
    // Deliberately excludes timestamps, request IDs, and employee IDs so the
    // same recurring bug always maps to the same tracked document.
    const normalizedMessage = safeMessage
      .replace(/\d+/g, "#") // collapse variable numeric IDs
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    const fingerprint = crypto
      .createHash("sha1")
      .update(`${safeType}|${normalizedMessage}|${source}|${safeRoute}`)
      .digest("hex");

    const now = new Date();
    const existing = await BugReport.findOne({ fingerprint });
    if (existing) {
      existing.count = (existing.count || 1) + 1;
      existing.lastSeenAt = now;
      if (safeStack) existing.errorStack = safeStack;
      existing.status = "open"; // recurring error is not actually fixed
      await existing.save();
      return existing;
    }

    return await BugReport.create({
      title: safeMessage.slice(0, 180),
      description: safeStack || safeMessage,
      source: source === "runtime" ? "runtime" : "backend",
      errorType: safeType,
      route: safeRoute,
      errorMessage: safeMessage,
      errorStack: safeStack,
      pageUrl: pageUrl ? String(pageUrl).slice(0, 500) : "",
      userAgent: userAgent ? String(userAgent).slice(0, 300) : "",
      ip: ip ? String(ip).slice(0, 100) : "",
      fingerprint,
      count: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: "open",
    });
  } catch (trackingErr) {
    // Never let tracking failure become its own error report loop.
    console.error("[BugReportTracker] Failed to record error:", trackingErr?.message || trackingErr);
  }
};
