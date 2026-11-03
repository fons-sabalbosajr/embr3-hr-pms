/**
 * VERA SEMANTIC CACHE — the same question, answered once.
 * =======================================================
 * Ported from embr3-ucds (services/vera/semanticCache.js).
 *
 * HR asks the same few things in many wordings ("how do I upload biometrics",
 * "how to upload the biometric file?"). A model answer is kept and handed to
 * the next person who asks something close enough, so the second asking costs
 * no request and no tokens — which matters on a free tier.
 *
 * "Close enough" is Jaccard similarity over the question's stems (the same
 * tokenizer retrieval uses) AND the help articles retrieved for it must be the
 * same ones — two questions that pull different articles get different answers.
 *
 * Never cached, so nothing personal or live is ever shared:
 *   - an answer built on a payroll computation (it carries the asker's figures)
 *   - an answer to a follow-up (it depends on that conversation)
 *   - anything but a model answer (guards and the help library cost nothing)
 * and every entry is partitioned by realm, role and page, so a developer's
 * answer never reaches an HR user. The caller decides what is cacheable.
 *
 * Process memory only: nothing about a question is written anywhere.
 *   VERA_SEMANTIC_CACHE=false   off
 *   VERA_CACHE_TTL_MS           how long an answer is kept (default 12 h)
 *   VERA_CACHE_MAX              entries kept (default 500, oldest dropped)
 *   VERA_CACHE_SIMILARITY       0.5..1, default 0.8
 */
import crypto from "crypto";

const num = (v, fallback) => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? fallback : Number(v));
const TTL_MS = () => num(process.env.VERA_CACHE_TTL_MS, 12 * 60 * 60 * 1000);
const MAX_ENTRIES = () => num(process.env.VERA_CACHE_MAX, 500);
const THRESHOLD = () => Math.min(1, Math.max(0.5, num(process.env.VERA_CACHE_SIMILARITY, 0.8)));

export const enabled = (cfg) =>
  cfg?.semanticCache !== false && String(process.env.VERA_SEMANTIC_CACHE || "").toLowerCase() !== "false";

// "Can I delete it" and "can't I delete it" share every stem but one; a
// negation on one side only is never a match.
export const NEGATION_RE = /\b(not|no|never|cannot|can'?t|don'?t|doesn'?t|won'?t|isn'?t|aren'?t|wasn'?t|without|hindi|wala)\b/i;

/** partition -> Map(id -> entry). Insertion order doubles as age. */
const store = new Map();
let size = 0;
let hits = 0;
let misses = 0;

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common += 1;
  return common / (a.size + b.size - common);
}

const sameHits = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

function prune(now) {
  for (const [key, entries] of store) {
    for (const [id, e] of entries) {
      if (e.expires <= now) {
        entries.delete(id);
        size -= 1;
      }
    }
    if (!entries.size) store.delete(key);
  }
  while (size > MAX_ENTRIES()) {
    const [key, entries] = store.entries().next().value;
    const [oldest] = entries.keys();
    entries.delete(oldest);
    size -= 1;
    if (!entries.size) store.delete(key);
  }
}

/**
 * A cached answer for this query, or null.
 * @param {{partition: string, stems: Set<string>, negated: boolean, hitIds: string[]}} q
 */
export function lookup(q) {
  const entries = store.get(q.partition);
  const now = Date.now();
  let best = null;
  let bestScore = 0;
  if (entries) {
    for (const e of entries.values()) {
      if (e.expires <= now || e.negated !== q.negated || !sameHits(e.hitIds, q.hitIds)) continue;
      const score = jaccard(e.stems, q.stems);
      if (score > bestScore) {
        best = e;
        bestScore = score;
      }
    }
  }
  if (best && bestScore >= THRESHOLD()) {
    hits += 1;
    best.uses += 1;
    return { answer: best.answer, similarity: bestScore };
  }
  misses += 1;
  return null;
}

export function remember(q, answer) {
  if (!answer || !q.stems.size) return;
  const now = Date.now();
  let entries = store.get(q.partition);
  if (!entries) {
    entries = new Map();
    store.set(q.partition, entries);
  }
  const id = `${[...q.stems].sort().join(" ")}|${q.hitIds.join(",")}`;
  if (!entries.has(id)) size += 1;
  entries.set(id, { stems: q.stems, negated: q.negated, hitIds: q.hitIds.slice(), answer, expires: now + TTL_MS(), uses: 0 });
  prune(now);
}

const digest = (...parts) => crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/**
 * The cache query for one model call (veraProvider.complete).
 * `semantic`: { stems, question, partition, context } — the stems of the words
 * a person typed (tokenized by the caller), who may see the answer, and the
 * rest of the call that must match exactly (retrieved article ids, page).
 * Without `semantic` the whole call is matched exactly.
 */
export function modelQuery(cfg, { feature, tier, system, prompt, maxTokens, semantic }) {
  const stamp = cfg?.updatedAt ? new Date(cfg.updatedAt).getTime() : "";
  if (semantic?.stems?.length) {
    return {
      partition: ["chat", feature, tier, semantic.partition || "", stamp].join("|"),
      stems: new Set(semantic.stems),
      negated: NEGATION_RE.test(String(semantic.question || "")),
      hitIds: [digest(semantic.context ?? "", maxTokens)],
    };
  }
  return {
    partition: ["model", feature, tier, stamp].join("|"),
    stems: new Set([digest(system, prompt, maxTokens)]),
    negated: false,
    hitIds: [],
  };
}

export function clear() {
  store.clear();
  size = 0;
  hits = 0;
  misses = 0;
}

/** Counts only — never a question or an answer — for the settings screen. */
export const stats = () => ({ entries: size, hits, misses });
