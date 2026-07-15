import crypto from "crypto";
import { sendBugReportEmail } from "../utils/email.js";
import BugReport from "../models/BugReport.js";

// naive in-memory rate limit: max N per IP per window
const WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_PER_WINDOW = 10;
const ipHits = new Map(); // ip -> { count, resetAt }

const checkRateLimit = (ip) => {
  const now = Date.now();
  const rec = ipHits.get(ip);
  if (!rec || now > rec.resetAt) {
    ipHits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true };
  }
  if (rec.count >= MAX_PER_WINDOW) return { allowed: false, retryAfter: Math.ceil((rec.resetAt - now) / 1000) };
  rec.count += 1;
  return { allowed: true };
};

// Separate, more generous rate limit for automatic runtime-error capture —
// legitimate recurring errors (e.g. a flaky render) can fire many times per
// session; the fingerprint dedupe below is what actually bounds DB growth.
const RUNTIME_WINDOW_MS = 60 * 60 * 1000;
const RUNTIME_MAX_PER_WINDOW = 60;
const runtimeIpHits = new Map();

const checkRuntimeRateLimit = (ip) => {
  const now = Date.now();
  const rec = runtimeIpHits.get(ip);
  if (!rec || now > rec.resetAt) {
    runtimeIpHits.set(ip, { count: 1, resetAt: now + RUNTIME_WINDOW_MS });
    return { allowed: true };
  }
  if (rec.count >= RUNTIME_MAX_PER_WINDOW) return { allowed: false };
  rec.count += 1;
  return { allowed: true };
};

export const reportBug = async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(',')[0]?.trim() || req.socket?.remoteAddress || "unknown";
    const { allowed, retryAfter } = checkRateLimit(ip);
    if (!allowed) {
      return res.status(429).json({ success: false, message: `Too many reports. Try again in ${retryAfter}s.` });
    }

    const { title, description, pageUrl, userAgent, email, name, employeeId, screenshotBase64 } = req.body || {};
    if (!title || !description) {
      return res.status(400).json({ success: false, message: "Title and description are required." });
    }
    const safeTitle = String(title).slice(0, 180);
    const to = process.env.BUG_REPORT_TO || "embrhrpms@gmail.com";
    const meta = {
      Reporter: name || "",
      Email: email || "",
      EmployeeID: employeeId || "",
      Page: pageUrl || req.headers.referer || "",
      UserAgent: userAgent || req.headers["user-agent"] || "",
      IP: ip,
    };
    await sendBugReportEmail({
      to,
      from: email,
      subject: `Bug: ${safeTitle}`,
      message: description,
      meta,
      screenshotBase64,
    });

    // Persist report for Dev Settings tab
    const saved = await BugReport.create({
      title: safeTitle,
      description,
      pageUrl: meta.Page,
      userAgent: meta.UserAgent,
      reporterEmail: email || "",
      reporterName: name || "",
      employeeId: employeeId || "",
      ip,
      status: "open",
      hasScreenshot: !!screenshotBase64,
    });
    return res.json({ success: true, message: "Bug report sent. Thank you!", id: saved?._id });
  } catch (err) {
    console.error("[BugReport] Failed:", err?.message || err);
    return res.status(500).json({ success: false, message: "Failed to send bug report." });
  }
};

// POST /bug-report/runtime — public, auto-invoked from the front-end's
// global error handlers (window.onerror, unhandledrejection, ErrorBoundary).
// Repeated identical errors (same message + page) update the existing
// record's count/lastSeenAt instead of creating a new document each time.
export const reportRuntimeError = async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(',')[0]?.trim() || req.socket?.remoteAddress || "unknown";
    const { allowed } = checkRuntimeRateLimit(ip);
    if (!allowed) {
      return res.status(429).json({ success: false, message: "Too many error reports." });
    }

    const { message, stack, pageUrl, userAgent } = req.body || {};
    if (!message) {
      return res.status(400).json({ success: false, message: "message is required." });
    }

    const safeMessage = String(message).slice(0, 500);
    const safeStack = stack ? String(stack).slice(0, 4000) : "";
    const safePage = pageUrl ? String(pageUrl).slice(0, 500) : (req.headers.referer || "");
    const fingerprint = crypto.createHash("sha1").update(`${safeMessage}|${safePage}`).digest("hex");
    const now = new Date();

    const existing = await BugReport.findOne({ fingerprint });
    if (existing) {
      existing.count = (existing.count || 1) + 1;
      existing.lastSeenAt = now;
      if (safeStack) existing.errorStack = safeStack;
      // A recurring error means it isn't actually fixed — resurface it.
      existing.status = "open";
      await existing.save();
      return res.json({ success: true, id: existing._id, count: existing.count });
    }

    const created = await BugReport.create({
      title: safeMessage.slice(0, 180),
      description: safeStack || safeMessage,
      source: "runtime",
      errorMessage: safeMessage,
      errorStack: safeStack,
      pageUrl: safePage,
      userAgent: userAgent || req.headers["user-agent"] || "",
      ip,
      fingerprint,
      count: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: "open",
    });
    return res.json({ success: true, id: created._id, count: 1 });
  } catch (err) {
    console.error("[BugReport] Runtime error capture failed:", err?.message || err);
    return res.status(500).json({ success: false, message: "Failed to record runtime error." });
  }
};

export const listBugReports = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page || '1', 10), 1);
    const limit = Math.max(parseInt(req.query.limit || '10', 10), 1);
    const skip = (page - 1) * limit;
    const { status, q } = req.query || {};

    const filter = {};
    if (status && (status === 'open' || status === 'resolved')) filter.status = status;
    if (q && String(q).trim()) {
      const rx = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { title: rx },
        { description: rx },
        { reporterEmail: rx },
        { reporterName: rx },
      ];
    }

    const [rows, total] = await Promise.all([
      BugReport.find(filter).sort({ lastSeenAt: -1 }).skip(skip).limit(limit).lean(),
      BugReport.countDocuments(filter),
    ]);
    return res.json({ success: true, data: rows, total, page, limit });
  } catch (err) {
    console.error('[BugReport] List failed:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to fetch bug reports' });
  }
};

export const updateBugReport = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    const payload = {};
    if (status && (status === 'open' || status === 'resolved')) payload.status = status;
    if (!Object.keys(payload).length) return res.status(400).json({ success: false, message: 'No valid fields to update' });
    const updated = await BugReport.findByIdAndUpdate(id, payload, { new: true }).lean();
    if (!updated) return res.status(404).json({ success: false, message: 'Bug report not found' });
    return res.json({ success: true, data: updated });
  } catch (err) {
    console.error('[BugReport] Update failed:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to update bug report' });
  }
};

export const deleteBugReport = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await BugReport.findByIdAndDelete(id).lean();
    if (!deleted) return res.status(404).json({ success: false, message: 'Bug report not found' });
    return res.json({ success: true, message: 'Deleted' });
  } catch (err) {
    console.error('[BugReport] Delete failed:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to delete bug report' });
  }
};

export default { reportBug, reportRuntimeError, listBugReports, updateBugReport, deleteBugReport };
