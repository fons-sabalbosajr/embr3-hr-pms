/**
 * VERA CONTROLLER
 *
 * Endpoints for the in-app assistant. Two surfaces:
 *   • STAFF   (`/status`, `/chat`) — authenticated. Role-scoped knowledge:
 *     HR → operating the system; admin → + configuration; developer → +
 *     architecture and diagnostics.
 *   • PORTAL  (`/public-status`, `/public-chat`) — unauthenticated, for the
 *     employee request portal. A separate, deliberately tiny knowledge base
 *     covering only how to request a payslip or DTR. No lookups of any kind, no
 *     internal-system topics, IP rate limited, and opt-in per deployment.
 *
 * Security posture:
 *   • Input sanitized and length-capped; output control-char stripped and
 *     rendered as plain text on the client (no HTML injection).
 *   • The model API key never leaves the server environment. `/config` returns
 *     booleans and the env VAR NAME, never a key or any part of one.
 *   • Per-user daily cap + a short duplicate-request guard sit on top of the
 *     provider's own timeout, so a stuck or spammed client cannot run up cost.
 *   • Errors are mapped to safe codes by the provider's sanitizer.
 */
import crypto from "crypto";

import Settings from "../models/Settings.js";
import AuditLog from "../models/AuditLog.js";
import { setSettings } from "../utils/settingsCache.js";
import { recordAudit } from "../utils/auditHelper.js";
import * as provider from "../utils/veraProvider.js";
import * as vera from "../utils/veraAssistant.js";
import { resolveTimekeepingSettings } from "../utils/payrollEngine.js";
import { resolvePayrollSettings } from "../utils/payrollSettings.js";
import { hasAdminBypass } from "../utils/permissions.js";
import {
  ASSISTANT_NAME,
  ASSISTANT_FULL_NAME,
  SUPPORT_EMAIL,
  GREETING_REPLY,
} from "../utils/veraKnowledge.js";

/**
 * Resolved VERA settings, merged over the schema defaults, plus the payroll
 * rules VERA needs in order to work a computation out with this deployment's
 * own divisors and rates rather than generic ones.
 */
async function loadConfig() {
  const s = await Settings.getSingleton();
  const raw = s?.vera;
  const cfg = raw && typeof raw.toObject === "function" ? raw.toObject() : { ...(raw || {}) };
  return {
    settings: s,
    cfg,
    tk: resolveTimekeepingSettings(s),
    payrollRules: resolvePayrollSettings(s),
  };
}

/**
 * The caller's assistant role. Developer accounts get the developer knowledge
 * base (when Developer Mode is on); admins get the administration articles;
 * everyone else gets the HR base.
 */
function roleFor(user, cfg) {
  if (!user) return "hr_user";
  if (user.userType === "developer" && cfg?.developerMode !== false) return "developer";
  if (hasAdminBypass(user) || user.userType === "administrator" || user.canAccessSettings) return "admin";
  return "hr_user";
}

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

// ── GET /api/vera/status ─────────────────────────────────────────────────────
// Safe booleans + starter content, for the chat launcher. Never leaks config.
export const getStatus = async (req, res) => {
  try {
    const { cfg } = await loadConfig();
    const role = roleFor(req.user, cfg);
    const ctx = vera.contextFor(role);
    const status = provider.safeStatus(cfg);
    return res.json({
      success: true,
      name: ASSISTANT_NAME,
      fullName: ASSISTANT_FULL_NAME,
      supportEmail: SUPPORT_EMAIL,
      // `available` means the chat is usable at all — VERA still answers from the
      // help library when no model is configured, so this is not `operational`.
      available: cfg?.enabled !== false,
      showLauncher: cfg?.showLauncher !== false,
      // Whether answers are model-phrased or straight from the help library.
      modelAvailable: status.operational,
      role,
      starters: ctx.starters,
      welcomeMessage: cfg?.welcomeMessage?.trim() || GREETING_REPLY,
      maxInputChars: vera.MAX_INPUT_CHARS,
      sendPageContext: cfg?.sendPageContext !== false,
    });
  } catch (error) {
    console.error("vera getStatus error:", error);
    return res.status(500).json({ success: false, message: "Failed to load assistant status" });
  }
};

// ── POST /api/vera/chat ──────────────────────────────────────────────────────
export const chat = async (req, res) => {
  const rawMessage = String(req.body?.message || "");
  const message = vera.sanitizeInput(rawMessage);
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res
      .status(400)
      .json({ success: false, code: "empty", message: `Please type a question for ${ASSISTANT_NAME}.` });
  }

  let cfg;
  let tk = null;
  let payrollRules = null;
  try {
    ({ cfg, tk, payrollRules } = await loadConfig());
  } catch {
    cfg = {};
  }

  if (cfg?.enabled === false) {
    return res.json({
      success: false,
      code: "disabled",
      message: `${ASSISTANT_NAME} is currently turned off. Contact your administrator.`,
    });
  }

  const role = roleFor(req.user, cfg);
  // The page NAME only — never its data — and only when allowed by settings.
  const page = cfg?.sendPageContext === false ? "" : String(req.body?.page || "").slice(0, 60);
  const userId = req.user?.id || req.user?._id || null;

  // ── Per-user daily cap. Best-effort: a counting failure must never block an
  // answer, because the fallback path costs nothing anyway.
  const limit = provider.resolveUserDailyLimit(cfg);
  if (limit > 0 && userId) {
    try {
      const count = await AuditLog.countDocuments({
        action: "vera:chat",
        performedBy: userId,
        createdAt: { $gte: startOfToday() },
      });
      if (count >= limit) {
        return res.status(429).json({
          success: false,
          code: "user_limit",
          message: `You have reached today's assistant limit (${limit} messages). Please try again tomorrow.`,
        });
      }
    } catch {
      /* ignore count errors */
    }
  }

  // ── Duplicate-request guard: the same user sending the same message within a
  // few seconds is a double-submit, not a second question.
  const requestHash = crypto
    .createHash("sha256")
    .update(`${userId}|vera|${message}`)
    .digest("hex");
  try {
    const dupe = await AuditLog.findOne({
      action: "vera:chat",
      "details.requestHash": requestHash,
      createdAt: { $gte: new Date(Date.now() - 6000) },
    }).lean();
    if (dupe) {
      return res.status(429).json({
        success: false,
        code: "duplicate",
        message: "That question was just sent — one moment.",
      });
    }
  } catch {
    /* ignore */
  }

  // Abort budget slightly above the provider timeout so a request cannot hang.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    provider.resolveTimeoutMs(cfg) + 2000
  );
  const started = Date.now();

  try {
    const result = await vera.answer({
      message,
      history,
      page,
      config: cfg,
      role,
      signal: controller.signal,
      // Lets VERA work a payroll figure out with THIS deployment's configured
      // divisors and rates. The arithmetic is done by the payroll engine, not
      // by the model — see utils/veraCalculator.js.
      tk,
      rules: payrollRules,
    });

    // Metadata only — the question and the answer are NOT stored.
    recordAudit("vera:chat", req, {
      requestHash,
      source: result.source,
      usedModel: result.usedModel,
      hitIds: result.hitIds,
      page,
      role,
      chars: message.length,
      // Whether the payroll calculator produced the figures for this answer.
      computed: !!result.computed,
      inputTokens: result.inputTokens || 0,
      outputTokens: result.outputTokens || 0,
      durationMs: Date.now() - started,
    });

    if (result.usedModel) {
      // Record a successful round-trip for the settings page diagnostics.
      Settings.updateOne(
        { singleton: "singleton" },
        { $set: { "vera.lastSuccessfulConnectionAt": new Date(), "vera.lastError": "" } }
      ).catch(() => {});
    }

    return res.json({
      success: true,
      answer: result.answer,
      source: result.source,
      usedModel: result.usedModel,
    });
  } catch (error) {
    const safe = provider.sanitizeError(error, error?.status);
    console.error("vera chat error:", safe.code, error?.message);
    Settings.updateOne(
      { singleton: "singleton" },
      { $set: { "vera.lastError": safe.message, "vera.lastErrorAt": new Date() } }
    ).catch(() => {});

    // A provider failure must still leave the user with an answer — fall back to
    // the help library rather than returning an error to the chat.
    return res.json({
      success: true,
      answer: vera.fallbackFor(message, role, { tk, rules: payrollRules }),
      source: "fallback",
      usedModel: false,
      notice: safe.message,
    });
  } finally {
    clearTimeout(timer);
  }
};

// ── GET /api/vera/config ─────────────────────────────────────────────────────
// Administration view. Returns the stored settings plus resolved status.
export const getConfig = async (req, res) => {
  try {
    const { cfg } = await loadConfig();
    return res.json({
      success: true,
      config: {
        enabled: !!cfg?.enabled,
        provider: provider.resolveProvider(cfg),
        model: cfg?.model || "",
        maxTokens: cfg?.maxTokens ?? 1024,
        temperature: cfg?.temperature ?? 0.2,
        requestTimeoutMs: cfg?.requestTimeoutMs ?? 30000,
        perUserDailyLimit: cfg?.perUserDailyLimit ?? 100,
        showLauncher: cfg?.showLauncher !== false,
        sendPageContext: cfg?.sendPageContext !== false,
        developerMode: cfg?.developerMode !== false,
        publicEnabled: cfg?.publicEnabled === true,
        welcomeMessage: cfg?.welcomeMessage || "",
        publicWelcomeMessage: cfg?.publicWelcomeMessage || "",
        updatedAt: cfg?.updatedAt || null,
      },
      // Booleans + the env var NAME. Never the key.
      status: provider.safeStatus(cfg),
      providers: Object.values(provider.PROVIDERS).map((p) => ({
        value: p.id,
        label: p.label,
        envKey: p.envKey,
        defaultModel: p.defaultModel(),
      })),
    });
  } catch (error) {
    console.error("vera getConfig error:", error);
    return res.status(500).json({ success: false, message: "Failed to load assistant settings" });
  }
};

// ── PUT /api/vera/config ─────────────────────────────────────────────────────
export const updateConfig = async (req, res) => {
  try {
    const b = req.body || {};
    const errors = [];
    const next = {};

    const bool = (k) => {
      if (b[k] !== undefined) next[k] = Boolean(b[k]);
    };
    const num = (k, min, max) => {
      if (b[k] === undefined) return;
      const n = Number(b[k]);
      if (!Number.isFinite(n)) return errors.push(`vera.${k} must be a number`);
      if (n < min || n > max) return errors.push(`vera.${k} must be between ${min} and ${max}`);
      next[k] = n;
    };

    bool("enabled");
    bool("showLauncher");
    bool("sendPageContext");
    bool("developerMode");
    bool("publicEnabled");
    num("maxTokens", 64, 8192);
    num("temperature", 0, 1);
    num("requestTimeoutMs", 5000, 120000);
    num("perUserDailyLimit", 0, 10000);

    if (b.provider !== undefined) {
      if (!provider.PROVIDERS[b.provider]) {
        errors.push("vera.provider must be one of: anthropic, gemini");
      } else {
        next.provider = b.provider;
      }
    }
    if (b.model !== undefined) next.model = String(b.model).trim().slice(0, 120);
    if (b.welcomeMessage !== undefined) {
      next.welcomeMessage = String(b.welcomeMessage).trim().slice(0, 600);
    }
    if (b.publicWelcomeMessage !== undefined) {
      next.publicWelcomeMessage = String(b.publicWelcomeMessage).trim().slice(0, 600);
    }

    // A UI-supplied key is refused outright rather than silently dropped, so
    // nobody is left believing a key was saved. VERA reads keys from the server
    // environment only.
    if (b.apiKey) {
      return res.status(400).json({
        success: false,
        message:
          "The assistant API key is not configurable here. Set it in the server environment " +
          `(${provider.PROVIDERS[next.provider || provider.resolveProvider(b)].envKey}) and restart the server.`,
      });
    }

    if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

    next.updatedAt = new Date();

    const before = (await loadConfig()).cfg;
    const updated = await Settings.findOneAndUpdate(
      { singleton: "singleton" },
      { $set: Object.fromEntries(Object.entries(next).map(([k, v]) => [`vera.${k}`, v])) },
      { new: true, upsert: true, runValidators: true }
    );
    try {
      setSettings(updated);
    } catch {
      /* cache refresh is best-effort */
    }

    await recordAudit("vera:settings:updated", req, {
      changedKeys: Object.keys(next).filter((k) => k !== "updatedAt"),
      enabledBefore: !!before?.enabled,
      enabledAfter: !!updated?.vera?.enabled,
    });

    const cfg = updated?.vera?.toObject ? updated.vera.toObject() : updated?.vera || {};
    return res.json({ success: true, status: provider.safeStatus(cfg) });
  } catch (error) {
    console.error("vera updateConfig error:", error);
    return res.status(500).json({ success: false, message: "Failed to save assistant settings" });
  }
};

// ── POST /api/vera/test ──────────────────────────────────────────────────────
// Low-token round-trip proving the environment key and model work.
export const testConnection = async (req, res) => {
  try {
    const { cfg } = await loadConfig();
    if (!provider.resolveKey(cfg).key) {
      const envVar = provider.PROVIDERS[provider.resolveProvider(cfg)].envKey;
      return res.status(400).json({
        success: false,
        code: "not_configured",
        message: `No API key found. Set ${envVar} in the server environment and restart the server.`,
      });
    }

    const result = await provider.testConnection(cfg);
    const patch = result.ok
      ? { "vera.lastSuccessfulConnectionAt": new Date(), "vera.lastError": "" }
      : { "vera.lastError": result.message, "vera.lastErrorAt": new Date() };
    await Settings.updateOne({ singleton: "singleton" }, { $set: patch }).catch(() => {});

    await recordAudit("vera:test", req, {
      ok: result.ok,
      provider: result.provider || provider.resolveProvider(cfg),
      model: result.model || provider.resolveModel(cfg),
      code: result.code || "",
      durationMs: result.durationMs,
    });

    if (!result.ok) {
      return res.status(502).json({ success: false, code: result.code, message: result.message });
    }
    return res.json({
      success: true,
      provider: result.provider,
      model: result.model,
      reply: result.text,
      durationMs: result.durationMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });
  } catch (error) {
    const safe = provider.sanitizeError(error, error?.status);
    console.error("vera testConnection error:", safe.code, error?.message);
    return res.status(502).json({ success: false, code: safe.code, message: safe.message });
  }
};

// ── GET /api/vera/usage ──────────────────────────────────────────────────────
// Administration view of assistant usage. Metadata only — no message content is
// stored anywhere, so none can be reported.
export const getUsage = async (req, res) => {
  try {
    const since = startOfToday();
    const [today, total, byRole, lastErrors] = await Promise.all([
      AuditLog.countDocuments({ action: "vera:chat", createdAt: { $gte: since } }),
      AuditLog.countDocuments({ action: "vera:chat" }),
      AuditLog.aggregate([
        { $match: { action: "vera:chat", createdAt: { $gte: since } } },
        { $group: { _id: "$details.role", count: { $sum: 1 } } },
      ]),
      AuditLog.find({ action: "vera:test", "details.ok": false })
        .sort({ createdAt: -1 })
        .limit(5)
        .select("details createdAt performedByName")
        .lean(),
    ]);

    const tokens = await AuditLog.aggregate([
      { $match: { action: "vera:chat", createdAt: { $gte: since } } },
      {
        $group: {
          _id: null,
          inputTokens: { $sum: "$details.inputTokens" },
          outputTokens: { $sum: "$details.outputTokens" },
          modelAnswers: { $sum: { $cond: ["$details.usedModel", 1, 0] } },
        },
      },
    ]);

    return res.json({
      success: true,
      data: {
        messagesToday: today,
        messagesTotal: total,
        byRole: byRole.reduce((m, r) => ({ ...m, [r._id || "unknown"]: r.count }), {}),
        modelAnswersToday: tokens[0]?.modelAnswers || 0,
        inputTokensToday: tokens[0]?.inputTokens || 0,
        outputTokensToday: tokens[0]?.outputTokens || 0,
        recentFailures: lastErrors.map((e) => ({
          at: e.createdAt,
          by: e.performedByName,
          code: e.details?.code || "",
        })),
      },
    });
  } catch (error) {
    console.error("vera getUsage error:", error);
    return res.status(500).json({ success: false, message: "Failed to load assistant usage" });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// PUBLIC PORTAL (employee request portal — NO authentication)
// ────────────────────────────────────────────────────────────────────────────
/**
 * The portal realm is the narrowest in the system: the visitor is neither
 * signed in nor identified, so VERA has no account, no record and no data of
 * any kind here. It explains how to submit a payslip / DTR request and what to
 * expect. Every lookup, every internal-system topic and every credential is
 * refused deterministically inside the assistant, before a vendor is reached.
 *
 * Because there is no user to attribute a quota to, this surface is limited by
 * IP with a small in-process token bucket.
 */

/**
 * In-memory IP rate limiter. Deliberately process-local: it exists to stop a
 * single browser or script from running up model cost, not as a distributed
 * quota. Behind multiple server processes each keeps its own window, which is
 * acceptable for that purpose — the per-window ceiling is small either way.
 */
const publicBuckets = new Map();
const PUBLIC_WINDOW_MS = 60_000;

const publicRateLimit = () => Number(process.env.VERA_PUBLIC_RATE_MAX) || 8;
const publicDailyLimit = () => Number(process.env.VERA_PUBLIC_DAILY_MAX) || 60;

/** Drop expired buckets so the map cannot grow without bound. */
function sweepPublicBuckets(now) {
  if (publicBuckets.size < 500) return;
  for (const [ip, b] of publicBuckets) {
    if (now - b.windowStart > PUBLIC_WINDOW_MS && now - b.dayStart > 86_400_000) {
      publicBuckets.delete(ip);
    }
  }
}

/**
 * @returns {{ok: true} | {ok: false, code: string, retryAfter: number}}
 */
function checkPublicRate(ip) {
  const now = Date.now();
  sweepPublicBuckets(now);
  let b = publicBuckets.get(ip);
  if (!b) {
    b = { windowStart: now, count: 0, dayStart: now, dayCount: 0 };
    publicBuckets.set(ip, b);
  }
  if (now - b.windowStart >= PUBLIC_WINDOW_MS) {
    b.windowStart = now;
    b.count = 0;
  }
  if (now - b.dayStart >= 86_400_000) {
    b.dayStart = now;
    b.dayCount = 0;
  }
  if (b.dayCount >= publicDailyLimit()) {
    return { ok: false, code: "daily_limit", retryAfter: 3600 };
  }
  if (b.count >= publicRateLimit()) {
    return {
      ok: false,
      code: "rate_limit",
      retryAfter: Math.ceil((PUBLIC_WINDOW_MS - (now - b.windowStart)) / 1000),
    };
  }
  b.count += 1;
  b.dayCount += 1;
  return { ok: true };
}

/** Client IP, honouring the reverse proxy this app is deployed behind. */
function clientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || req.ip || req.socket?.remoteAddress || "unknown";
}

/** Is the public assistant switched on? Requires VERA enabled AND the portal flag. */
function publicEnabled(cfg) {
  return cfg?.enabled !== false && cfg?.publicEnabled === true;
}

// ── GET /api/vera/public-status ──────────────────────────────────────────────
export const getPublicStatus = async (req, res) => {
  try {
    const { cfg } = await loadConfig();
    // The page decides which greeting and starter chips come back — the sign-in
    // page and the request portal ask different questions of the same realm.
    const ctx = vera.contextFor("public", req.query?.page);
    if (!publicEnabled(cfg)) {
      return res.json({ success: true, available: false, showLauncher: false });
    }
    return res.json({
      success: true,
      name: ASSISTANT_NAME,
      fullName: ASSISTANT_FULL_NAME,
      available: true,
      showLauncher: cfg?.showLauncher !== false,
      modelAvailable: provider.isOperational(cfg),
      role: "public",
      starters: ctx.starters,
      welcomeMessage: cfg?.publicWelcomeMessage?.trim() || ctx.greeting,
      maxInputChars: vera.MAX_INPUT_CHARS,
      // The portal never sends page data — only the page name, and only for
      // tailoring the wording of navigation guidance.
      sendPageContext: true,
    });
  } catch (error) {
    console.error("vera getPublicStatus error:", error);
    // An optional feature must never break a public page.
    return res.json({ success: true, available: false, showLauncher: false });
  }
};

// ── POST /api/vera/public-chat ───────────────────────────────────────────────
export const publicChat = async (req, res) => {
  const message = vera.sanitizeInput(String(req.body?.message || ""));
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res
      .status(400)
      .json({ success: false, code: "empty", message: `Please type a question for ${ASSISTANT_NAME}.` });
  }

  let cfg;
  try {
    ({ cfg } = await loadConfig());
  } catch {
    cfg = {};
  }

  if (!publicEnabled(cfg)) {
    return res.status(404).json({
      success: false,
      code: "disabled",
      message: "The assistant is not available on this page.",
    });
  }

  const ip = clientIp(req);
  const gate = checkPublicRate(ip);
  if (!gate.ok) {
    res.set("Retry-After", String(gate.retryAfter));
    return res.status(429).json({
      success: false,
      code: gate.code,
      message:
        gate.code === "daily_limit"
          ? "The assistant has reached today's limit for this connection. Please contact the HR office directly."
          : "You're sending messages very quickly. Please wait a moment and try again.",
    });
  }

  const page = String(req.body?.page || "").slice(0, 60);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), provider.resolveTimeoutMs(cfg) + 2000);
  const started = Date.now();

  try {
    const result = await vera.answer({
      message,
      history,
      page,
      config: cfg,
      role: "public",
      signal: controller.signal,
    });

    // Metadata only, and no user to attribute it to — the IP is NOT stored, so
    // the log cannot be used to profile a visitor. Only that a public message
    // happened, what it matched, and what it cost.
    recordAudit("vera:public-chat", req, {
      source: result.source,
      usedModel: result.usedModel,
      hitIds: result.hitIds,
      page,
      role: "public",
      chars: message.length,
      inputTokens: result.inputTokens || 0,
      outputTokens: result.outputTokens || 0,
      durationMs: Date.now() - started,
    });

    return res.json({
      success: true,
      answer: result.answer,
      source: result.source,
      usedModel: result.usedModel,
    });
  } catch (error) {
    const safe = provider.sanitizeError(error, error?.status);
    console.error("vera publicChat error:", safe.code, error?.message);
    // Fall back to the help library rather than showing a visitor an error.
    return res.json({
      success: true,
      answer: vera.fallbackFor(message, "public"),
      source: "fallback",
      usedModel: false,
    });
  } finally {
    clearTimeout(timer);
  }
};

// ────────────────────────────────────────────────────────────────────────────
// LOGS (administration)
// ────────────────────────────────────────────────────────────────────────────

/** Audit actions that belong to VERA, with a friendly label for the UI. */
const VERA_ACTIONS = Object.freeze({
  "vera:chat": "Chat (staff)",
  "vera:public-chat": "Chat (portal)",
  "vera:test": "Connection test",
  "vera:settings:updated": "Settings changed",
});

// ── GET /api/vera/logs ──────────────────────────────────────────────────────
/**
 * VERA activity log. METADATA ONLY — the question and the answer are never
 * stored anywhere, so they cannot be listed here. What each row carries is: when,
 * which action, which role, which page, which knowledge articles matched,
 * whether the model answered, token cost and duration.
 */
export const getLogs = async (req, res) => {
  try {
    // `page` here is the PAGE THE USER WAS ON (a log field), not pagination —
    // pagination uses `pageNum` so the two cannot be confused.
    const {
      action,
      role,
      source,
      usedModel,
      page: pageFilter,
      dateFrom,
      dateTo,
      search,
      pageNum,
      pageSize,
    } = req.query;

    const q = { action: { $in: Object.keys(VERA_ACTIONS) } };

    if (action) {
      const wanted = String(action)
        .split(",")
        .map((a) => a.trim())
        .filter((a) => VERA_ACTIONS[a]);
      if (wanted.length) q.action = { $in: wanted };
    }
    if (role) q["details.role"] = role;
    if (source) q["details.source"] = source;
    if (usedModel === "true") q["details.usedModel"] = true;
    if (usedModel === "false") q["details.usedModel"] = { $ne: true };
    if (pageFilter) q["details.page"] = pageFilter;
    if (dateFrom || dateTo) {
      q.createdAt = {};
      if (dateFrom) q.createdAt.$gte = new Date(dateFrom);
      if (dateTo) q.createdAt.$lte = new Date(dateTo);
    }
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      // Searchable on WHO and WHAT MATCHED — never on message content, because
      // none is stored.
      q.$or = [{ performedByName: rx }, { "details.hitIds": rx }, { "details.page": rx }];
    }

    const size = Math.min(200, Math.max(1, Number(pageSize) || 25));
    const current = Math.max(1, Number(pageNum) || 1);

    const [rows, total] = await Promise.all([
      AuditLog.find(q)
        .sort({ createdAt: -1 })
        .skip((current - 1) * size)
        .limit(size)
        .select("action performedBy performedByName details createdAt")
        .lean(),
      AuditLog.countDocuments(q),
    ]);

    return res.json({
      success: true,
      data: rows.map((r) => ({
        id: String(r._id),
        at: r.createdAt,
        action: r.action,
        actionLabel: VERA_ACTIONS[r.action] || r.action,
        // A portal message has no user; say so rather than showing "system".
        user: r.action === "vera:public-chat" ? "Portal visitor" : r.performedByName || "—",
        role: r.details?.role || "",
        page: r.details?.page || "",
        source: r.details?.source || "",
        usedModel: !!r.details?.usedModel,
        hitIds: r.details?.hitIds || [],
        chars: r.details?.chars ?? null,
        inputTokens: r.details?.inputTokens || 0,
        outputTokens: r.details?.outputTokens || 0,
        durationMs: r.details?.durationMs ?? null,
        // Settings/test rows carry their own detail instead of chat metadata.
        ok: r.details?.ok,
        code: r.details?.code || "",
        changedKeys: r.details?.changedKeys || [],
      })),
      pagination: { page: current, pageSize: size, total, pages: Math.ceil(total / size) || 1 },
      actions: Object.entries(VERA_ACTIONS).map(([value, label]) => ({ value, label })),
    });
  } catch (error) {
    console.error("vera getLogs error:", error);
    return res.status(500).json({ success: false, message: "Failed to load assistant logs" });
  }
};
