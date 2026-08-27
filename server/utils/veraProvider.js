/**
 * VERA MODEL PROVIDER
 * ===================
 * The single place VERA talks to a language model. Ported from the EMB Region III
 * ESWMP portal's provider layer and adapted to this codebase.
 *
 * Deliberately dependency-free: both vendors are called over their documented
 * REST endpoints with the platform's global `fetch` (Node 18+), so enabling VERA
 * needs no `npm install` and no vendor SDK in the deployment image.
 *
 * SECURITY MODEL
 * --------------
 *   • The API key is read ONLY from the server environment
 *     (ANTHROPIC_API_KEY / GEMINI_API_KEY). It is never stored in the database,
 *     never returned to any caller, and never written to a log.
 *   • `safeStatus()` is the only thing that leaves this module for the UI, and it
 *     reports booleans plus the ENV VAR NAME — never the value.
 *   • The browser never calls a model vendor directly; only this module does.
 *   • Errors are mapped to a small set of safe codes; if a key somehow appears in
 *     a vendor message it is redacted before the message is returned.
 */

/** Per-provider metadata: env var, endpoint, default model. */
export const PROVIDERS = Object.freeze({
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    envKey: "ANTHROPIC_API_KEY",
    defaultModel: () => (process.env.ANTHROPIC_MODEL || "claude-sonnet-5").trim(),
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    envKey: "GEMINI_API_KEY",
    defaultModel: () => (process.env.GEMINI_MODEL || "gemini-2.0-flash").trim(),
  },
});

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const GEMINI_URL = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

/** Environment fallbacks. Stored settings win when present. */
export const ENV = {
  anthropicKey: () => (process.env.ANTHROPIC_API_KEY || "").trim(),
  geminiKey: () => (process.env.GEMINI_API_KEY || "").trim(),
  maxTokens: () => Number(process.env.VERA_MAX_TOKENS) || 1024,
  temperature: () =>
    process.env.VERA_TEMPERATURE != null && process.env.VERA_TEMPERATURE !== ""
      ? Number(process.env.VERA_TEMPERATURE)
      : 0.2,
  timeoutMs: () => Number(process.env.VERA_TIMEOUT_MS) || 30000,
  // Master switch. VERA cannot make a model call unless this is true, whatever
  // the database says — so a mis-click in the UI can never start spending.
  masterEnabled: () => String(process.env.VERA_ENABLED ?? "").toLowerCase() === "true",
  userDailyLimit: () => Number(process.env.VERA_USER_DAILY_LIMIT) || 100,
};

/** Which provider a config selects. Defaults to Anthropic. */
export function resolveProvider(cfg) {
  const p = String(cfg?.provider || "").trim().toLowerCase();
  return p === "gemini" ? "gemini" : "anthropic";
}

/**
 * The effective API key for the selected provider, and where it came from.
 * Env only — there is intentionally no database fallback for VERA.
 * @returns {{key: string, source: "env" | ""}}
 */
export function resolveKey(cfg) {
  const provider = resolveProvider(cfg);
  const key = provider === "gemini" ? ENV.geminiKey() : ENV.anthropicKey();
  return key ? { key, source: "env" } : { key: "", source: "" };
}

export const resolveModel = (cfg) =>
  String(cfg?.model || "").trim() || PROVIDERS[resolveProvider(cfg)].defaultModel();

export const resolveMaxTokens = (cfg) => Number(cfg?.maxTokens) || ENV.maxTokens();

export const resolveTemperature = (cfg) =>
  cfg?.temperature == null || cfg.temperature === "" ? ENV.temperature() : Number(cfg.temperature);

export const resolveTimeoutMs = (cfg) => Number(cfg?.requestTimeoutMs) || ENV.timeoutMs();

export const resolveUserDailyLimit = (cfg) =>
  cfg?.perUserDailyLimit == null || cfg.perUserDailyLimit === ""
    ? ENV.userDailyLimit()
    : Number(cfg.perUserDailyLimit);

/**
 * Can VERA make a real model call right now?
 * Requires BOTH the environment master switch and the stored toggle, plus a key.
 */
export function isOperational(cfg) {
  return ENV.masterEnabled() && !!cfg?.enabled && !!resolveKey(cfg).key;
}

/** UI-safe status. Never includes the key itself. */
export function safeStatus(cfg) {
  const provider = resolveProvider(cfg);
  const { key, source } = resolveKey(cfg);
  return {
    provider,
    providerLabel: PROVIDERS[provider].label,
    keyEnvVar: PROVIDERS[provider].envKey,
    keyConfigured: !!key,
    keySource: source,
    // Deliberately not the key or any part of it — only that the server has one.
    keyHint: key ? "configured via the server environment" : "",
    masterEnabled: ENV.masterEnabled(),
    enabled: !!cfg?.enabled,
    operational: isOperational(cfg),
    model: resolveModel(cfg),
    maxTokens: resolveMaxTokens(cfg),
    temperature: resolveTemperature(cfg),
    requestTimeoutMs: resolveTimeoutMs(cfg),
    perUserDailyLimit: resolveUserDailyLimit(cfg),
    lastSuccessfulConnectionAt: cfg?.lastSuccessfulConnectionAt || null,
    lastError: cfg?.lastError || "",
    lastErrorAt: cfg?.lastErrorAt || null,
  };
}

/**
 * Map a vendor/HTTP failure to a safe, provider-agnostic shape.
 * Never leaks the key, the URL, or the raw vendor payload.
 * @returns {{code: string, message: string}}
 */
export function sanitizeError(err, status) {
  const raw = String(err?.message || err || "");
  const code = status || err?.status;
  let out = { code: "unknown", message: "The assistant request failed. Please try again." };

  if (code === 401 || code === 403 || /api key|unauthenticated|permission|invalid[_\s-]?api/i.test(raw)) {
    out = {
      code: "auth_failed",
      message: "The assistant's API key was rejected. Ask a developer to check the server configuration.",
    };
  } else if (code === 404 || /not[_\s-]?found|model/i.test(raw)) {
    out = {
      code: "model_unavailable",
      message: "The configured assistant model is not available for this API key.",
    };
  } else if (code === 429 || /rate[_\s-]?limit|quota|resource[_\s-]?exhausted|overloaded/i.test(raw)) {
    out = {
      code: "rate_limited",
      message: "The assistant is rate limited right now. Please wait a moment and try again.",
    };
  } else if (code === 400 || /invalid[_\s-]?request/i.test(raw)) {
    out = { code: "bad_request", message: "The assistant could not process that request." };
  } else if (/abort|timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed|ENOTFOUND/i.test(raw)) {
    out = { code: "timeout", message: "The assistant did not respond in time. Please try again." };
  }

  // Belt and braces: redact the key if it ever appears in a vendor message.
  for (const k of [ENV.anthropicKey(), ENV.geminiKey()]) {
    if (k) out.message = out.message.split(k).join("****");
  }
  return out;
}

/** Read a JSON body without throwing on an empty/HTML error response. */
async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * One completion, normalized across vendors.
 * @param {object} cfg resolved VERA settings
 * @param {{system?: string, prompt: string, maxTokens?: number, signal?: AbortSignal}} args
 * @returns {Promise<{text, inputTokens, outputTokens, stopReason, provider, model}>}
 */
export async function complete(cfg, { system, prompt, maxTokens, signal } = {}) {
  const provider = resolveProvider(cfg);
  const model = resolveModel(cfg);
  const tokens = Number(maxTokens) || resolveMaxTokens(cfg);
  const temperature = resolveTemperature(cfg);
  const { key } = resolveKey(cfg);
  if (!key) {
    const err = new Error("not_configured");
    err.code = "not_configured";
    throw err;
  }

  if (provider === "gemini") {
    const res = await fetch(GEMINI_URL(model), {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: String(prompt || "") }] }],
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: { maxOutputTokens: tokens, temperature },
      }),
    });
    const body = await readJson(res);
    if (!res.ok) {
      const e = new Error(body?.error?.message || `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    const parts = body?.candidates?.[0]?.content?.parts || [];
    const usage = body?.usageMetadata || {};
    return {
      provider,
      model,
      text: parts.map((p) => p?.text || "").join("").trim(),
      inputTokens: usage.promptTokenCount || 0,
      outputTokens: usage.candidatesTokenCount || 0,
      stopReason: body?.candidates?.[0]?.finishReason || "",
    };
  }

  // Anthropic Messages API
  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model,
      max_tokens: tokens,
      temperature,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: String(prompt || "") }],
    }),
  });
  const body = await readJson(res);
  if (!res.ok) {
    const e = new Error(body?.error?.message || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return {
    provider,
    model,
    text: (body?.content || [])
      .filter((b) => b?.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim(),
    inputTokens: body?.usage?.input_tokens || 0,
    outputTokens: body?.usage?.output_tokens || 0,
    stopReason: body?.stop_reason || "",
  };
}

/**
 * Minimal round-trip that proves the key and model work, for the settings page.
 * Uses a tiny token budget so a connection test costs almost nothing.
 */
export async function testConnection(cfg) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), resolveTimeoutMs(cfg) + 2000);
  const started = Date.now();
  try {
    const out = await complete(cfg, {
      prompt: "Reply with the single word: OK",
      maxTokens: 16,
      signal: controller.signal,
    });
    return { ok: true, ...out, durationMs: Date.now() - started };
  } catch (err) {
    return { ok: false, ...sanitizeError(err, err?.status), durationMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}
