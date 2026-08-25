// routes/features.js
import express from "express";
import { sendFeatureSuggestionEmail } from "../utils/email.js";

const router = express.Router();

// naive in-memory rate limit: max N per IP per window (same pattern as bugReportController)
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

router.post("/suggest", async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(',')[0]?.trim() || req.socket?.remoteAddress || "unknown";
    const { allowed, retryAfter } = checkRateLimit(ip);
    if (!allowed) {
      return res.status(429).json({ success: false, message: `Too many suggestions. Try again in ${retryAfter}s.` });
    }

    const { title, description, submittedBy } = req.body || {};
    if (!title || typeof title !== "string" || !description || typeof description !== "string") {
      return res.status(400).json({ success: false, error: "Title and description are required." });
    }
    if (title.length > 180 || description.length > 5000) {
      return res.status(400).json({ success: false, error: "Title or description too long." });
    }

    await sendFeatureSuggestionEmail({
      title: title.trim(),
      description: description.trim(),
      submittedBy: typeof submittedBy === "string" ? submittedBy.slice(0, 100) : "unknown",
    });

    res.status(200).json({ success: true, message: "Email sent successfully." });
  } catch (error) {
    console.error("Feature suggestion email error:", error);
    res.status(500).json({ success: false, error: "Failed to send email." });
  }
});

export default router;
