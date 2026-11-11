/**
 * Small guards for the public (no-login) request portal endpoints.
 *
 * In-memory and per-process: enough to stop someone walking employee IDs or
 * flooding inboxes from one address, without adding a dependency. Behind nginx
 * the first X-Forwarded-For hop is the visitor (cloudflare-realip.conf).
 */
export const clientIp = (req) =>
  req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";

/**
 * @returns {(key: string) => { ok: boolean, retryAfterSec: number }}
 */
export function makeRateLimiter({ windowMs, max }) {
  const hits = new Map(); // key -> timestamps[]
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - recent[0])) / 1000) };
    }
    recent.push(now);
    hits.set(key, recent);
    // Keep the map from growing without bound.
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    }
    return { ok: true, retryAfterSec: 0 };
  };
}

/** Express middleware form, keyed by client IP. */
export const rateLimitByIp = (opts, message) => {
  const check = makeRateLimiter(opts);
  return (req, res, next) => {
    if (process.env.NODE_ENV === "test" && !req.headers["x-test-rate-limit"]) return next();
    const r = check(clientIp(req));
    if (r.ok) return next();
    res.set("Retry-After", String(r.retryAfterSec));
    return res.status(429).json({ success: false, code: "RATE_LIMITED", message });
  };
};

/** "juan.delacruz@gmail.com" → "ju•••••••••@gmail.com" */
export const maskEmail = (email) => {
  const [user = "", domain = ""] = String(email || "").split("@");
  const shown = user.slice(0, 2);
  return `${shown}${"•".repeat(Math.max(1, user.length - shown.length))}@${domain}`;
};

/** Normalized digits of an employee ID: "03-0946" → "30946". */
export const idDigits = (v) => String(v || "").replace(/\D/g, "").replace(/^0+/, "");

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);

/**
 * Significant name tokens: lower-case words of 2+ letters, without suffixes.
 * "Dela Cruz, Juan D. Jr." → ["dela", "cruz", "juan"]
 */
export const nameTokens = (name) =>
  String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !SUFFIXES.has(t));
