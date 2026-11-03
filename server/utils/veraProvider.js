/**
 * VERA MODEL PROVIDER
 * ===================
 * The single place VERA talks to a language model. Ported from embr3-ucds
 * (services/vera/provider.js): three providers and a model router.
 *
 *   groq       Groq's OpenAI-compatible API — OpenAI's open-weight GPT-OSS
 *              models on a free tier (no card). GROQ_API_KEY.
 *   gemini     Google Gemini over REST. GEMINI_API_KEY.
 *   anthropic  Claude over the Messages API. ANTHROPIC_API_KEY.
 *
 * Deliberately dependency-free: every vendor is called over its documented
 * REST endpoint with the platform's global `fetch` (Node 18+), so enabling VERA
 * needs no `npm install` and no vendor SDK in the deployment image.
 *
 * SECURITY MODEL
 * --------------
 *   • API keys are read ONLY from the server environment. They are never
 *     stored in the database, never returned to a caller, never logged.
 *   • `safeStatus()` / `routerStatus()` are the only things that leave this
 *     module for the UI: booleans, model NAMES and the ENV VAR NAME — never a
 *     key or any part of one.
 *   • The browser never calls a model vendor; only this module does.
 *   • Vendor failures are mapped to a few safe codes; a key that somehow
 *     appears in a vendor message is redacted.
 *   • Guardrails (veraGuardrails) fence the system prompt and screen every
 *     answer; the semantic cache (veraSemanticCache) answers a repeated
 *     question without a model call.
 *
 * Environment (server/.env):
 *   VERA_ENABLED=true                     master switch — no model call without it
 *   GROQ_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY
 *   GROQ_MODEL, GROQ_LIGHT_MODEL          default openai/gpt-oss-120b, -20b
 *   GEMINI_MODEL, GEMINI_LIGHT_MODEL, GEMINI_FALLBACK_MODEL
 *   ANTHROPIC_MODEL, ANTHROPIC_LIGHT_MODEL
 *   VERA_MAX_TOKENS, VERA_TEMPERATURE, VERA_TIMEOUT_MS
 *   VERA_USER_DAILY_LIMIT, VERA_DAILY_LIMIT
 *   VERA_MODEL_ROUTING=false              always start at the selected model
 *   VERA_CROSS_PROVIDER_FALLBACK=false    never fall over to another provider
 */
import * as usage from "./veraModelUsage.js";
import * as guardrails from "./veraGuardrails.js";
import * as memo from "./veraSemanticCache.js";

const env = (...names) => {
  for (const n of names) {
    const v = process.env[n];
    if (v !== undefined && String(v).trim() !== "") return String(v).trim();
  }
  return "";
};
const num = (v, fallback) => (v === "" || v == null || !Number.isFinite(Number(v)) ? fallback : Number(v));

/** Per-provider metadata: env var, default model. */
export const PROVIDERS = Object.freeze({
  groq: {
    id: "groq",
    label: "Groq (GPT-OSS, free tier)",
    envKey: "GROQ_API_KEY",
    defaultModel: () => env("GROQ_MODEL") || "openai/gpt-oss-120b",
    prefix: "GROQ",
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    envKey: "GEMINI_API_KEY",
    defaultModel: () => env("GEMINI_MODEL") || "gemini-2.5-flash",
    prefix: "GEMINI",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    envKey: "ANTHROPIC_API_KEY",
    defaultModel: () => env("ANTHROPIC_MODEL") || "claude-sonnet-5-5",
    prefix: "ANTHROPIC",
  },
});

// The other providers, free before paid.
const FALLBACK_ORDER = ["groq", "gemini", "anthropic"];

export const ENV = {
  key: (provider) => env(PROVIDERS[provider].envKey),
  // Master switch. No model call is made unless this is "true", whatever the
  // stored settings say — so a mis-click in the UI can never start spending.
  masterEnabled: () => env("VERA_ENABLED").toLowerCase() === "true",
  maxTokens: (p) => num(env("VERA_MAX_TOKENS", `${PROVIDERS[p].prefix}_MAX_TOKENS`), 1024),
  temperature: (p) => num(env("VERA_TEMPERATURE", `${PROVIDERS[p].prefix}_TEMPERATURE`), 0.2),
  timeoutMs: (p) => num(env("VERA_TIMEOUT_MS", `${PROVIDERS[p].prefix}_TIMEOUT_MS`), 45000),
  userDailyLimit: () => num(env("VERA_USER_DAILY_LIMIT"), 100),
  dailyLimit: () => num(env("VERA_DAILY_LIMIT"), 0),
};

/** The provider the settings name, whether or not it has a key. */
const configuredProvider = (cfg) => {
  const p = String(cfg?.provider || "").trim().toLowerCase();
  return PROVIDERS[p] ? p : "groq";
};

/**
 * The provider VERA uses: the one selected in settings when the server has its
 * key, otherwise the first provider that does (free before paid). A deployment
 * that only sets GROQ_API_KEY therefore works without anyone first finding the
 * provider dropdown.
 */
export function resolveProvider(cfg) {
  const chosen = configuredProvider(cfg);
  if (ENV.key(chosen)) return chosen;
  return FALLBACK_ORDER.find((p) => ENV.key(p)) || chosen;
}

/** The key for the effective provider. Environment only — no database fallback. */
export function resolveKey(cfg) {
  const key = ENV.key(resolveProvider(cfg));
  return key ? { key, source: "env" } : { key: "", source: "" };
}

/** The stored model applies only to the provider it was chosen for. */
export const resolveModel = (cfg) => {
  const p = resolveProvider(cfg);
  const stored = p === configuredProvider(cfg) ? String(cfg?.model || "").trim() : "";
  return stored || PROVIDERS[p].defaultModel();
};
export const resolveMaxTokens = (cfg) => num(cfg?.maxTokens, ENV.maxTokens(resolveProvider(cfg)));
export const resolveTemperature = (cfg) =>
  cfg?.temperature == null || cfg.temperature === "" ? ENV.temperature(resolveProvider(cfg)) : Number(cfg.temperature);
// Never below 45 s for a reasoning model: it thinks before it answers.
export const resolveTimeoutMs = (cfg) => {
  const ms = num(cfg?.requestTimeoutMs, ENV.timeoutMs(resolveProvider(cfg)));
  return thinksByDefault(resolveModel(cfg)) || /gpt-oss/.test(resolveModel(cfg)) ? Math.max(ms, 45000) : ms;
};
export const resolveUserDailyLimit = (cfg) =>
  cfg?.perUserDailyLimit == null || cfg.perUserDailyLimit === "" ? ENV.userDailyLimit() : Number(cfg.perUserDailyLimit);
export const resolveDailyLimit = (cfg) =>
  cfg?.dailyLimit == null || cfg.dailyLimit === "" ? ENV.dailyLimit() : Number(cfg.dailyLimit);

/** Can VERA make a real model call right now? Master switch AND stored toggle AND a key. */
export function isOperational(cfg) {
  return ENV.masterEnabled() && cfg?.enabled !== false && Boolean(resolveKey(cfg).key);
}

/** UI-safe status. Never the key, never any part of it. */
export function safeStatus(cfg) {
  const provider = resolveProvider(cfg);
  const { key, source } = resolveKey(cfg);
  return {
    provider,
    providerLabel: PROVIDERS[provider].label,
    configuredProvider: configuredProvider(cfg),
    keyEnvVar: PROVIDERS[provider].envKey,
    keyConfigured: Boolean(key),
    keySource: source,
    keyHint: key ? "configured via the server environment" : "",
    keys: Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, Boolean(ENV.key(p))])),
    masterEnabled: ENV.masterEnabled(),
    enabled: cfg?.enabled !== false,
    operational: isOperational(cfg),
    model: resolveModel(cfg),
    maxTokens: resolveMaxTokens(cfg),
    temperature: resolveTemperature(cfg),
    requestTimeoutMs: resolveTimeoutMs(cfg),
    perUserDailyLimit: resolveUserDailyLimit(cfg),
    dailyLimit: resolveDailyLimit(cfg),
    lastSuccessfulConnectionAt: cfg?.lastSuccessfulConnectionAt || null,
    lastError: cfg?.lastError || "",
    lastErrorAt: cfg?.lastErrorAt || null,
    router: routerStatus(cfg),
    cache: memo.stats(),
  };
}

// ── What each Claude model accepts ───────────────────────────────────────────
// The current generation rejects a sampling temperature and thinks by default
// (so it needs room in max_tokens); older models and Haiku 4.5 still take one.
const isCurrentGen = (m) => /claude-(opus-(4-[78]|5)|sonnet-5|haiku-5|fable|mythos)/.test(m);
const acceptsSampling = (m) => !isCurrentGen(m);
const acceptsEffort = (m) => /claude-(opus-(4-[5-8]|5)|sonnet-(4-6|5)|haiku-5|fable|mythos)/.test(m);
const thinksByDefault = (m) => /claude-(opus-5|sonnet-5|haiku-5|fable|mythos)/.test(m);

// ── Failure classification ───────────────────────────────────────────────────
const overloaded = (err) =>
  err?.status === 503 || err?.status === 500 || err?.status === 529 ||
  /high demand|overloaded|unavailable|try again later/i.test(String(err?.message || ""));
const timedOut = (err) =>
  err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted|timed out/i.test(String(err?.message || ""));
// 413: Groq's "request too large" for the tokens-per-minute budget.
const rateLimited = (err) =>
  err?.status === 429 || err?.status === 413 || /resource[_\s-]?exhausted|quota|rate limit reached/i.test(String(err?.message || ""));
function isDailyQuota(err) {
  if (!rateLimited(err)) return false;
  if (err?.perDay) return true;
  return /per\s?day|daily|free_tier/i.test(String(err?.message || "")) || (err?.retryAfterMs || 0) > 30 * 60 * 1000;
}
const noCredit = (err) => /credit balance|billing|insufficient[_\s-]?(funds|quota)/i.test(String(err?.message || ""));
const keyRejected = (err) => err?.status === 401 || err?.status === 403;

/** "20h44m58.7s" (Gemini's wording) or "75898s" (its RetryInfo) as milliseconds. */
export function parseRetryDelay(text) {
  const s = String(text || "");
  const m = /retry in\s+((?:\d+h)?\s*(?:\d+m)?\s*(?:[\d.]+s)?)/i.exec(s) || /^\s*([\d.]+s)\s*$/.exec(s);
  if (!m) return 0;
  const part = (re) => Number((re.exec(m[1]) || [0, 0])[1]) || 0;
  return Math.round((part(/(\d+)h/) * 3600 + part(/(\d+)m(?!s)/) * 60 + part(/([\d.]+)s/)) * 1000);
}

const formatResume = (until) =>
  new Date(until).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

/**
 * Map a failure to a safe, provider-neutral shape. Never the key, the URL or
 * the raw vendor payload.
 * @returns {{code: string, message: string}}
 */
export function sanitizeError(err, status) {
  if (err?.sanitized) return { code: err.code, message: err.message };
  const code = status || err?.status;
  const e = code && !err?.status ? { ...err, status: code, message: err?.message } : err;
  const raw = String(err?.message || err || "");
  let out = { code: "unknown", message: "The assistant request failed. Please try again." };

  if (err?.code === "all_resting") {
    const reasons = err.reasons || [];
    const allQuota = reasons.length > 0 && reasons.every((r) => /quota/.test(r));
    const until = err.until && Number.isFinite(err.until) ? ` Trying again from about ${formatResume(err.until)}.` : "";
    out = {
      code: allQuota ? "quota_exhausted" : "no_model",
      message: `No AI model VERA may use is answering${reasons.length ? ` (${reasons.join("; ")})` : ""}.${until} VERA answers from the help library meanwhile.`,
    };
  } else if (err?.code === "not_configured") {
    out = { code: "not_configured", message: "No API key is configured on the server for VERA's model provider." };
  } else if (err?.code === "injection") {
    out = { code: "injection", message: guardrails.INJECTION_REPLY };
  } else if (err?.code === "guardrail") {
    out = { code: "guardrail", message: "The model's answer was withheld by VERA's guardrails." };
  } else if (isDailyQuota(e)) {
    out = {
      code: "quota_exhausted",
      message: "The AI model's daily quota (the provider's free tier) is used up. VERA moves to another model when one is available, and answers from the help library otherwise.",
    };
  } else if (keyRejected(e) || /invalid[_\s-]?api[_\s-]?key|unauthenticated/i.test(raw)) {
    out = { code: "auth_failed", message: "The assistant's API key was rejected. Ask a developer to check the server configuration." };
  } else if (e?.status === 404) {
    out = { code: "model_unavailable", message: "The configured assistant model is not available for this API key." };
  } else if (rateLimited(e)) {
    out = { code: "rate_limited", message: "The assistant is rate limited right now. Please wait a moment and try again." };
  } else if (noCredit(e)) {
    out = { code: "no_credit", message: "The model account behind this key has no credit left. Add credit in the provider console, or switch VERA to another provider." };
  } else if (e?.status === 400) {
    out = { code: "bad_request", message: "The assistant could not process that request." };
  } else if (err?.code === "refused") {
    out = { code: "refused", message: "The model declined to answer that." };
  } else if (timedOut(e) || /ETIMEDOUT|ECONNRESET|fetch failed|ENOTFOUND/i.test(raw)) {
    out = { code: "timeout", message: "The assistant did not respond in time. Please try again." };
  } else if (overloaded(e)) {
    out = { code: "overloaded", message: "The AI model is overloaded right now (the provider reports high demand). Try again shortly." };
  } else if (e?.status >= 500) {
    out = { code: "provider_error", message: "The model provider had a problem. Please try again shortly." };
  }

  for (const p of Object.keys(PROVIDERS)) {
    const k = ENV.key(p);
    if (k) out.message = out.message.split(k).join("****");
  }
  return out;
}

// ── The model router ─────────────────────────────────────────────────────────
// Every call is offered to an ordered list of models, not one. A model that
// fails in a way the next one would not (its quota spent, overloaded, slow,
// not on this key) is rested for a while and the next is tried, so one
// exhausted free tier no longer turns VERA into the help library for a day.
//
// Order for a "main" call:
//   1. the selected model        3. the provider's light model
//   2. GEMINI_FALLBACK_MODEL     4. the other providers' models, when their
//      (Gemini only)                key is set (VERA_CROSS_PROVIDER_FALLBACK=false
//                                   keeps to one)
// A "light" call — a short help question — starts at the light model instead
// (VERA_MODEL_ROUTING=false turns that off).
const GEMINI_FALLBACK = () => env("GEMINI_FALLBACK_MODEL") || "gemini-2.5-flash";
const LIGHT_MODELS = {
  groq: () => env("GROQ_LIGHT_MODEL") || "openai/gpt-oss-20b",
  gemini: () => env("GEMINI_LIGHT_MODEL") || "gemini-2.5-flash-lite",
  anthropic: () => env("ANTHROPIC_LIGHT_MODEL") || "claude-haiku-5-5",
};
const flagOff = (...names) => env(...names).toLowerCase() === "false";
const routingOn = (cfg) => cfg?.modelRouting !== false && !flagOff("VERA_MODEL_ROUTING");
const crossProviderOn = (cfg) => cfg?.crossProviderFallback !== false && !flagOff("VERA_CROSS_PROVIDER_FALLBACK");

// provider:model -> { until, reason }. Process-local: a restart forgets, and
// the first call after it learns again in one request.
const resting = new Map();
const restKey = (p, m) => `${p}:${m}`;
const MIN = 60 * 1000;

function retryAfterHeader(err) {
  const h = err?.headers;
  const v = typeof h?.get === "function" ? h.get("retry-after") : h?.["retry-after"];
  const s = Number(v);
  return Number.isFinite(s) && s > 0 ? s * 1000 : 0;
}

function restFor(err) {
  if (err && !err.retryAfterMs) err.retryAfterMs = retryAfterHeader(err);
  // At most an hour, whatever the provider's retry time says: one failed call
  // an hour is the price of noticing a model is back early.
  if (isDailyQuota(err)) return { ms: Math.min(err.retryAfterMs || 60 * MIN, 60 * MIN), reason: "daily quota used up" };
  if (rateLimited(err)) return { ms: Math.min(Math.max(err.retryAfterMs || MIN, 15 * 1000), 30 * MIN), reason: "rate limited" };
  if (noCredit(err)) return { ms: 60 * MIN, reason: "no credit on the account", wholeProvider: true };
  if (keyRejected(err)) return { ms: 10 * MIN, reason: "API key rejected", wholeProvider: true };
  if (err?.status === 404) return { ms: 60 * MIN, reason: "model not available to this key" };
  if (overloaded(err)) return { ms: 10 * MIN, reason: "overloaded" };
  if (timedOut(err)) return { ms: 10 * MIN, reason: "too slow" };
  return null;
}

function rest(candidate, err) {
  const r = restFor(err);
  if (!r) return false;
  const until = Date.now() + r.ms;
  resting.set(r.wholeProvider ? restKey(candidate.provider, "*") : restKey(candidate.provider, candidate.model), { until, reason: r.reason });
  return true;
}

const restingUntil = (c) => {
  const now = Date.now();
  const hits = [resting.get(restKey(c.provider, c.model)), resting.get(restKey(c.provider, "*"))].filter((r) => r && r.until > now);
  return hits.length ? Math.max(...hits.map((r) => r.until)) : 0;
};

function restReason(c) {
  const r = resting.get(restKey(c.provider, c.model)) || resting.get(restKey(c.provider, "*"));
  return r && r.until > Date.now() ? r.reason : "not tried";
}

/** The models a call may use, in order. */
export function routeFor(cfg, tier = "main") {
  const primary = resolveProvider(cfg);
  const list = [];
  const add = (provider, model) => {
    if (!model || list.some((c) => c.provider === provider && c.model === model)) return;
    list.push({ provider, model });
  };
  const light = tier === "light" && routingOn(cfg);
  if (light) add(primary, LIGHT_MODELS[primary]());
  add(primary, resolveModel(cfg));
  if (primary === "gemini") add("gemini", GEMINI_FALLBACK());
  add(primary, LIGHT_MODELS[primary]());
  if (crossProviderOn(cfg)) {
    for (const other of FALLBACK_ORDER.filter((p) => p !== primary && ENV.key(p))) {
      if (light) add(other, LIGHT_MODELS[other]());
      add(other, PROVIDERS[other].defaultModel());
      add(other, LIGHT_MODELS[other]());
    }
  }
  return list;
}

/** What a model is in VERA's route, in a few words, for the Models tab. */
function roleOf(cfg, c, position) {
  const primary = resolveProvider(cfg);
  if (position === 0) return "Selected model";
  if (c.provider !== primary) return "Other provider";
  if (c.model === LIGHT_MODELS[primary]()) return "Light model (short questions)";
  return "Fallback";
}

/** For the settings screen: which models are in the route and which are resting. Names only. */
export function routerStatus(cfg) {
  return {
    routing: routingOn(cfg),
    crossProvider: crossProviderOn(cfg),
    lightModel: LIGHT_MODELS[resolveProvider(cfg)](),
    route: routeFor(cfg, "main").map((c, i) => {
      const until = restingUntil(c);
      return {
        provider: c.provider,
        model: c.model,
        role: roleOf(cfg, c, i),
        restingUntil: until ? new Date(until).toISOString() : null,
        reason: until ? restReason(c) : "",
      };
    }),
  };
}

// ── Vendor adapters ──────────────────────────────────────────────────────────

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_URL = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

const withTimeout = (signal, ms) => {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
};

/** Groq's rate-limit headers: requests per DAY and tokens per MINUTE. */
function groqLimits(headers) {
  const n = (h) => {
    const v = Number(headers.get(h));
    return Number.isFinite(v) && headers.get(h) !== null ? v : null;
  };
  return {
    requestsPerDay: n("x-ratelimit-limit-requests"),
    requestsLeft: n("x-ratelimit-remaining-requests"),
    requestsReset: headers.get("x-ratelimit-reset-requests"),
    tokensPerMinute: n("x-ratelimit-limit-tokens"),
    tokensLeft: n("x-ratelimit-remaining-tokens"),
    tokensReset: headers.get("x-ratelimit-reset-tokens"),
  };
}

/**
 * One call to Groq. The GPT-OSS models reason before they answer; the
 * reasoning is not returned, and its tokens come out of the same budget, so
 * room is left for it.
 */
async function groqOnce({ key, model, maxTokens, temperature, timeoutMs, system, prompt, signal }) {
  const reasoning = /gpt-oss/.test(model);
  const res = await fetch(GROQ_URL, {
    method: "POST",
    signal: withTimeout(signal, timeoutMs),
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: String(prompt || "") }],
      max_completion_tokens: reasoning ? maxTokens + 512 : maxTokens,
      temperature,
      ...(reasoning ? { reasoning_effort: "low", include_reasoning: false } : {}),
    }),
  });
  usage.limits("groq", model, groqLimits(res.headers));
  const body = await readJson(res);
  if (!res.ok) {
    const e = new Error(body?.error?.message || `HTTP ${res.status}`);
    e.status = res.status;
    const after = Number(res.headers.get("retry-after"));
    if (Number.isFinite(after) && after > 0) e.retryAfterMs = after * 1000;
    // "Rate limit reached … on requests per day (RPD)": the day's quota.
    e.perDay = /per day|\(RPD\)|\(TPD\)/i.test(e.message) || groqLimits(res.headers).requestsLeft === 0;
    throw e;
  }
  const choice = body?.choices?.[0];
  return {
    provider: "groq",
    model: body?.model || model,
    text: String(choice?.message?.content || "").trim(),
    inputTokens: body?.usage?.prompt_tokens || 0,
    outputTokens: body?.usage?.completion_tokens || 0,
    stopReason: choice?.finish_reason || "",
  };
}

async function geminiOnce({ key, model, maxTokens, temperature, timeoutMs, system, prompt, signal }) {
  const res = await fetch(GEMINI_URL(model), {
    method: "POST",
    signal: withTimeout(signal, timeoutMs),
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: String(prompt || "") }] }],
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      generationConfig: {
        maxOutputTokens: maxTokens,
        temperature,
        // Flash models think by default out of the same budget — a short
        // help answer came back empty. Off for those.
        ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    }),
  });
  const body = await readJson(res);
  if (!res.ok) {
    const e = new Error(body?.error?.message || `HTTP ${res.status}`);
    e.status = res.status;
    const details = Array.isArray(body?.error?.details) ? body.error.details : [];
    const retryInfo = details.find((d) => /RetryInfo/.test(d?.["@type"] || ""));
    e.retryAfterMs = parseRetryDelay(retryInfo?.retryDelay) || parseRetryDelay(e.message);
    e.perDay = details.some((d) => (d?.violations || []).some((v) => /PerDay/i.test(v?.quotaId || "")));
    throw e;
  }
  const parts = body?.candidates?.[0]?.content?.parts || [];
  return {
    provider: "gemini",
    model,
    text: parts.map((p) => p?.text || "").join("").trim(),
    inputTokens: body?.usageMetadata?.promptTokenCount || 0,
    outputTokens: body?.usageMetadata?.candidatesTokenCount || 0,
    stopReason: body?.candidates?.[0]?.finishReason || "",
  };
}

async function anthropicOnce({ key, model, maxTokens, temperature, timeoutMs, system, prompt, signal }) {
  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    signal: withTimeout(signal, timeoutMs),
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
    body: JSON.stringify({
      model,
      // A model that thinks by default spends part of the budget thinking.
      max_tokens: thinksByDefault(model) ? Math.max(maxTokens, 2048) : maxTokens,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: String(prompt || "") }],
      ...(acceptsSampling(model) ? { temperature } : {}),
      ...(acceptsEffort(model) ? { output_config: { effort: "low" } } : {}),
    }),
  });
  const body = await readJson(res);
  if (!res.ok) {
    const e = new Error(body?.error?.message || `HTTP ${res.status}`);
    e.status = res.status;
    e.headers = res.headers;
    throw e;
  }
  if (body?.stop_reason === "refusal") {
    const e = new Error("refused");
    e.code = "refused";
    throw e;
  }
  return {
    provider: "anthropic",
    model: body?.model || model,
    text: (body?.content || []).filter((b) => b?.type === "text").map((b) => b.text).join("\n").trim(),
    inputTokens: body?.usage?.input_tokens || 0,
    outputTokens: body?.usage?.output_tokens || 0,
    stopReason: body?.stop_reason || "",
  };
}

const ADAPTERS = { groq: groqOnce, gemini: geminiOnce, anthropic: anthropicOnce };

/** The error a caller of complete() sees: mapped, with the vendor's text gone. */
function toSafe(err) {
  const safe = sanitizeError(err);
  const e = new Error(safe.message);
  e.code = safe.code;
  e.sanitized = true;
  if (err?.status) e.status = err.status;
  if (err?.name === "AbortError") e.name = "AbortError";
  return e;
}

/**
 * One completion, the same shape from any vendor.
 *
 *   tier       "main" (default) or "light" — see the router above
 *   prefer     { provider, model } chosen in the chat: tried first when it is in
 *              the route and not resting; the rest of the route still answers
 *   guard      (default on) data fence on the system prompt, the answer screened
 *   cache      (default on) an answer to the same call is given from memory
 *   semantic   { stems, question, partition, context } — match a chat question
 *              by meaning (veraSemanticCache.modelQuery)
 *   configuredOnly / ignoreRest / exclude — for the connection test
 *
 * @returns {Promise<{text, inputTokens, outputTokens, stopReason, provider, model, cached?}>}
 */
export async function complete(cfg, {
  system, prompt, maxTokens, signal, tier = "main", configuredOnly = false, timeoutMs: budgetMs,
  ignoreRest = false, exclude = [], feature = "chat", guard = true, cache = true, semantic = null,
  prefer = null, realm = "", support = "",
} = {}) {
  if (!resolveKey(cfg).key) throw toSafe({ code: "not_configured" });
  if (guard && semantic?.question && guardrails.looksLikeInjection(semantic.question)) throw toSafe({ code: "injection" });
  if (guard) system = [system, guardrails.DATA_FENCE].filter(Boolean).join("\n\n");

  const q = cache && !configuredOnly && !ignoreRest && memo.enabled(cfg)
    ? memo.modelQuery(cfg, { feature, tier, system, prompt, maxTokens, semantic })
    : null;
  const remembered = q && memo.lookup(q);
  if (remembered) return { ...remembered.answer, inputTokens: 0, outputTokens: 0, cached: true };

  /** The answer as it may be used: screened, and remembered when whole. */
  const finish = (out) => {
    if (!guard) return out;
    const screened = guardrails.screenOutput(out.text, { realm, support });
    if (screened.leaked) throw toSafe({ code: "guardrail" });
    const text = screened.text.trim();
    const cut = /^(max_tokens|length|MAX_TOKENS)$/.test(String(out.stopReason || ""));
    if (q && text && !cut && !screened.redactions) {
      memo.remember(q, { provider: out.provider, model: out.model, text, stopReason: out.stopReason });
    }
    return { ...out, text, ...(screened.redactions ? { redactions: screened.redactions } : {}) };
  };

  let route = configuredOnly
    ? [{ provider: resolveProvider(cfg), model: resolveModel(cfg) }]
    : routeFor(cfg, tier).filter((c) => ENV.key(c.provider) && !exclude.some((x) => x.provider === c.provider && x.model === c.model));
  const chosen = prefer && !configuredOnly ? route.findIndex((c) => c.provider === prefer.provider && c.model === prefer.model) : -1;
  if (chosen > 0) route = [route[chosen], ...route.slice(0, chosen), ...route.slice(chosen + 1)];
  if (!route.length) throw toSafe({ code: "all_resting", reasons: [] });
  if (configuredOnly) resting.delete(restKey(route[0].provider, route[0].model));
  const ready = ignoreRest ? route : route.filter((c) => !restingUntil(c));
  if (!ready.length) {
    // Every model is resting: answer at once rather than spend a request that
    // is certain to be refused — and say why each one is.
    throw toSafe({ code: "all_resting", until: Math.min(...route.map(restingUntil)), reasons: route.map((c) => `${c.model}: ${restReason(c)}`) });
  }

  const timeoutMs = budgetMs || resolveTimeoutMs(cfg);
  const started = Date.now();
  let lastErr = null;
  const failures = [];
  for (let i = 0; i < ready.length; i += 1) {
    const c = ready[i];
    // Rested during this very call (a rejected key rests the whole provider):
    // never spend a request certain to fail the same way.
    if (i > 0 && !ignoreRest && restingUntil(c)) continue;
    const left = timeoutMs - (Date.now() - started);
    if (i > 0 && left < 5000) break;
    // The first try gets a share of the time when others could follow, so a
    // slow model leaves the next one room; the last gets what is left.
    const share = i === 0 && ready.length > 1 ? Math.max(8000, Math.round(timeoutMs * 0.45)) : left;
    const own = c.provider === resolveProvider(cfg);
    const args = {
      key: ENV.key(c.provider),
      model: c.model,
      maxTokens: num(maxTokens, own ? resolveMaxTokens(cfg) : ENV.maxTokens(c.provider)),
      temperature: own ? resolveTemperature(cfg) : ENV.temperature(c.provider),
      timeoutMs: Math.min(share, left),
      system,
      prompt,
      signal,
    };
    const at = Date.now();
    let out;
    try {
      out = await ADAPTERS[c.provider](args);
      resting.delete(restKey(c.provider, c.model));
      usage.record({ provider: c.provider, model: c.model, ok: true, inputTokens: out.inputTokens, outputTokens: out.outputTokens, ms: Date.now() - at, feature });
    } catch (err) {
      lastErr = err;
      const code = sanitizeError(err).code;
      const limit = Number((/\blimit:?\s*(\d+)/i.exec(String(err?.message || "")) || [])[1]) || null;
      if (!signal?.aborted) {
        usage.record({ provider: c.provider, model: c.model, ok: false, code, ms: Date.now() - at, feature, limit: isDailyQuota(err) ? limit : null });
      }
      failures.push(`${c.model}: ${restFor(err)?.reason || code}`);
      // The caller's own cancel, or a request no model would take (a bad
      // request, a refusal): stop rather than try the same on the next.
      if (signal?.aborted || !rest(c, err)) break;
      continue;
    }
    // Outside the try: a withheld answer is not the model failing.
    return finish(out);
  }
  if (failures.length > 1 && !signal?.aborted) throw toSafe({ code: "all_resting", reasons: failures });
  throw toSafe(lastErr);
}

/**
 * A minimal round-trip proving the key and model work, for the settings page.
 * The configured model first; when it fails, the rest of the route — so the
 * screen says both that the chosen model is not answering and which model
 * VERA is answering with instead (`degraded`).
 */
export async function testConnection(cfg) {
  const started = Date.now();
  const ping = { prompt: "Reply with the single word: OK", maxTokens: 16, feature: "test", cache: false, guard: false };
  const firstShare = Math.max(8000, Math.round(resolveTimeoutMs(cfg) * 0.45));
  let configuredError;
  try {
    const out = await complete(cfg, { ...ping, configuredOnly: true, timeoutMs: firstShare });
    return { ok: true, ...out, durationMs: Date.now() - started };
  } catch (err) {
    configuredError = sanitizeError(err);
    if (configuredError.code === "not_configured") return { ok: false, ...configuredError, durationMs: Date.now() - started };
  }
  try {
    const out = await complete(cfg, { ...ping, ignoreRest: true, exclude: [{ provider: resolveProvider(cfg), model: resolveModel(cfg) }] });
    return { ok: true, degraded: true, configuredModel: resolveModel(cfg), configuredError, ...out, durationMs: Date.now() - started };
  } catch (err) {
    const others = sanitizeError(err);
    const merged = others.code === "no_model" || others.code === "quota_exhausted" ? others : configuredError;
    return {
      ok: false,
      ...merged,
      message: `${resolveModel(cfg)}: ${configuredError.message} ${merged === others ? others.message : ""}`.trim(),
      durationMs: Date.now() - started,
    };
  }
}

// ── What each model is, from the provider ────────────────────────────────────
// For the Models tab: context window, longest answer, display name — read from
// each provider's own models endpoint, cached 12 h (a failure for 10 min).
const INFO_TTL = 12 * 60 * MIN;
const infoCache = new Map();

async function fetchInfo(provider, model) {
  const key = ENV.key(provider);
  if (!key) return null;
  const signal = AbortSignal.timeout(8000);
  if (provider === "gemini") {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { headers: { "x-goog-api-key": key }, signal });
    if (!r.ok) return null;
    const b = await r.json();
    return { displayName: b.displayName || null, contextWindow: b.inputTokenLimit || null, maxOutput: b.outputTokenLimit || null, thinking: Boolean(b.thinking) };
  }
  if (provider === "groq") {
    const r = await fetch(`https://api.groq.com/openai/v1/models/${encodeURIComponent(model)}`, { headers: { authorization: `Bearer ${key}` }, signal });
    if (!r.ok) return null;
    const b = await r.json();
    return { displayName: b.id || model, contextWindow: b.context_window || null, maxOutput: b.max_completion_tokens || null, thinking: /gpt-oss|qwen3|deepseek-r1/i.test(model) };
  }
  if (provider === "anthropic") {
    const r = await fetch(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, { headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION }, signal });
    if (!r.ok) return null;
    const b = await r.json();
    return { displayName: b.display_name || null, contextWindow: b.max_input_tokens || null, maxOutput: b.max_tokens || null, thinking: thinksByDefault(model) };
  }
  return null;
}

/** A model's details, from its provider (cached). Null when the provider will not say. */
export async function modelInfo(provider, model) {
  const k = `${provider}|${model}`;
  const hit = infoCache.get(k);
  if (hit && hit.until > Date.now()) return hit.info;
  let info = null;
  try {
    info = await fetchInfo(provider, model);
  } catch {
    info = null;
  }
  infoCache.set(k, { until: Date.now() + (info ? INFO_TTL : 10 * MIN), info });
  return info;
}

// Free-tier limits a provider itself publishes, with where and when they were read.
const PUBLISHED_LIMITS = {
  "groq|openai/gpt-oss-120b": { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200000, source: "console.groq.com/docs/rate-limits, read 28 Oct 2026" },
  "groq|openai/gpt-oss-20b": { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200000, source: "console.groq.com/docs/rate-limits, read 28 Oct 2026" },
};

/** What VERA's integration does with a model, for the Models tab. */
export const capabilitiesOf = (provider, model) => ({
  light: model === LIGHT_MODELS[provider]?.(),
  paid: provider === "anthropic",
  published: PUBLISHED_LIMITS[`${provider}|${model}`] || null,
});

/** For tests: forget which models are resting. */
export const _resetRouter = () => resting.clear();
