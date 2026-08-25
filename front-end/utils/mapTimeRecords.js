import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";

dayjs.extend(customParseFormat);

/**
 * Centralized biometric/time-record → DTR field mapper.
 *
 * Used by Auto Fill, Flash Fill (Fill Time Records), DTR preview, Find Time
 * Record pre-population and batch printing so every surface classifies punches
 * the same way.
 *
 * Strategy:
 *   1. Prefer the explicit biometric record type (State field) when present.
 *   2. Fall back to configurable time windows from Timekeeping settings.
 *   3. Flag ambiguous / multiple candidates with warnings + confidence.
 *   4. Never overwrite an existing manual entry.
 */

const TIME_FORMATS = ["h:mm A", "hh:mm A", "HH:mm", "H:mm"];

const parseTime = (v) => {
  if (!v) return null;
  if (v instanceof Date) {
    const d = dayjs(v);
    return d.isValid() ? d : null;
  }
  const s = String(v).trim();
  const strict = dayjs(s, TIME_FORMATS, true);
  if (strict.isValid()) return strict;
  const loose = dayjs(s);
  return loose.isValid() ? loose : null;
};

const toMin = (d) => d.hour() * 60 + d.minute();
const fmt = (d) => d.format("h:mm A");

// Convert an "HH:mm" settings string to minutes-of-day, with a fallback.
const hmToMin = (s, fallback) => {
  if (typeof s !== "string") return fallback;
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
};

/**
 * Map a raw biometric State value to a canonical DTR field.
 * Bare "in"/"out" text is treated as ambiguous (returns null) so the
 * time-window fallback decides; numeric 0/1 and check-in/out variants are trusted.
 */
export const fieldFromState = (state) => {
  const s = String(state || "").trim().toLowerCase();
  if (!s) return null;
  if (/(overtime|ot)\s*in/.test(s)) return "otIn";
  if (/(overtime|ot)\s*out/.test(s)) return "otOut";
  if (/break\s*out/.test(s)) return "breakOut";
  if (/break\s*in|out\s*back/.test(s)) return "breakIn";
  if (/check.?in|c\s*\/\s*in|time.?in|^0$/.test(s)) return "timeIn";
  if (/check.?out|c\s*\/\s*out|time.?out|^1$/.test(s)) return "timeOut";
  return null;
};

const earliest = (arr) => (arr.length ? arr.reduce((m, x) => (x.min < m.min ? x : m)) : null);
const latest = (arr) => (arr.length ? arr.reduce((m, x) => (x.min > m.min ? x : m)) : null);

/**
 * @param {object} params
 * @param {Array} params.records - [{ time|Time|time24, state|State }]
 * @param {object} [params.timekeepingSettings] - settings.timekeeping (lunchStart/lunchEnd/... in "HH:mm")
 * @param {object} [params.existingManualEntries] - { timeIn, breakOut, breakIn, timeOut } strings that must not be overwritten
 * @returns {{ timeIn:string|null, breakOut:string|null, breakIn:string|null, timeOut:string|null,
 *            warnings:string[], confidence:{[field]:'high'|'medium'|'low'|'manual'|'missing'} }}
 */
export function mapTimeRecordsToDtrFields({
  records = [],
  timekeepingSettings = {},
  existingManualEntries = {},
} = {}) {
  const tk = timekeepingSettings || {};
  const lunchStart = hmToMin(tk.lunchStart, 720); // 12:00
  const lunchEnd = hmToMin(tk.lunchEnd, 780); // 13:00
  const amEnd = lunchStart; // punches before lunch start = morning
  const pmStart = Math.min(lunchEnd + 60, 14 * 60); // ~2 PM threshold for time-out
  const lunchWinStart = lunchStart - 60; // 11:00
  const lunchWinEnd = lunchEnd + 60; // 14:00

  const result = {
    timeIn: null,
    breakOut: null,
    breakIn: null,
    timeOut: null,
    warnings: [],
    confidence: {},
  };

  const parsed = records
    .map((r) => {
      const d = parseTime(r?.time ?? r?.Time ?? r?.time24 ?? r);
      if (!d) return null;
      return { d, min: toMin(d), field: fieldFromState(r?.state ?? r?.State), raw: r };
    })
    .filter(Boolean)
    .sort((a, b) => a.min - b.min);

  const used = new Set();

  // ── 1) Explicit-type buckets ──
  const explicit = { timeIn: [], breakOut: [], breakIn: [], timeOut: [] };
  parsed.forEach((p) => {
    if (p.field && explicit[p.field]) explicit[p.field].push(p);
  });

  const assign = (field, candidate, conf) => {
    if (!candidate) return;
    result[field] = fmt(candidate.d);
    result.confidence[field] = conf;
    used.add(candidate);
  };

  if (explicit.timeIn.length) {
    assign("timeIn", earliest(explicit.timeIn), "high");
    if (explicit.timeIn.length > 1) result.warnings.push("Multiple Time In records found; used the earliest.");
  }
  if (explicit.timeOut.length) {
    assign("timeOut", latest(explicit.timeOut), "high");
    if (explicit.timeOut.length > 1) result.warnings.push("Multiple Time Out records found; used the latest.");
  }
  if (explicit.breakOut.length) {
    assign("breakOut", earliest(explicit.breakOut), "high");
    if (explicit.breakOut.length > 1) result.warnings.push("Multiple Break Out records found; used the earliest.");
  }
  if (explicit.breakIn.length) {
    assign("breakIn", latest(explicit.breakIn), "high");
    if (explicit.breakIn.length > 1) result.warnings.push("Multiple Break In records found; please review.");
  }

  // ── 2) Time-window fallback for unfilled fields ──
  const free = () => parsed.filter((p) => !used.has(p));

  if (!result.timeIn) {
    assign("timeIn", earliest(free().filter((p) => p.min < amEnd)), "medium");
  }
  if (!result.timeOut) {
    assign("timeOut", latest(free().filter((p) => p.min >= pmStart)), "medium");
  }

  // Lunch-window break detection
  const lunch = free().filter((p) => p.min >= lunchWinStart && p.min <= lunchWinEnd);
  if (!result.breakOut && !result.breakIn && lunch.length >= 2) {
    assign("breakOut", earliest(lunch), "medium");
    assign("breakIn", latest(free().filter((p) => p.min >= lunchWinStart && p.min <= lunchWinEnd)), "medium");
    if (lunch.length > 2) result.warnings.push("Multiple possible lunch-break records found. Please review before saving.");
  } else if (lunch.length === 1) {
    const one = lunch[0];
    if (!result.breakOut && one.min <= lunchStart + 30) assign("breakOut", one, "low");
    else if (!result.breakIn) assign("breakIn", one, "low");
  }

  // ── 3) Default break (In + Out present, no break punches) ──
  if (result.timeIn && result.timeOut && !result.breakOut && !result.breakIn) {
    result.breakOut = dayjs().hour(Math.floor(lunchStart / 60)).minute(lunchStart % 60).second(0).format("h:mm A");
    result.breakIn = dayjs().hour(Math.floor(lunchEnd / 60)).minute(lunchEnd % 60).second(0).format("h:mm A");
    result.confidence.breakOut = "low";
    result.confidence.breakIn = "low";
  }

  // ── 4) Manual entries take precedence (never overwritten) ──
  ["timeIn", "breakOut", "breakIn", "timeOut"].forEach((f) => {
    const m = existingManualEntries?.[f];
    if (m) {
      result[f] = m;
      result.confidence[f] = "manual";
    }
  });

  // Missing flags
  ["timeIn", "breakOut", "breakIn", "timeOut"].forEach((f) => {
    if (!result[f]) result.confidence[f] = "missing";
  });

  return result;
}

export default mapTimeRecordsToDtrFields;
