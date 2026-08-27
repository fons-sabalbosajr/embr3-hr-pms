/**
 * ORGANISATION ACRONYMS
 * =====================
 * Division, section/unit and position acronyms come from the front-end
 * environment (`front-end/.env`):
 *
 *   VITE_DIVISION_ACRONYMS         {"Finance and Administrative Division": "FAD", …}
 *   VITE_SECTION_OR_UNIT_ACRONYMS  {"Manila Bay Unit": "MBU", …}
 *   VITE_POSITION_ACRONYMS         {"ENVIRONMENTAL MANAGEMENT SPECIALIST I": "EMS I", …}
 *
 * These are the OFFICIAL abbreviations the office uses. Two screens already
 * parsed them independently (Generate DTR and Payroll Signatories); this module
 * exists so every screen resolves them the same way instead of each rolling its
 * own — Payroll Management in particular was deriving initials mechanically and
 * producing labels the office does not use ("Finance and Administrative
 * Division" → "FAD" is correct, but "Provincial Environmental Management Unit —
 * Bataan" became "PEMUB" rather than "PEMU").
 *
 * Lookup order for a name:
 *   1. exact match in the env map;
 *   2. case/whitespace-insensitive match;
 *   3. longest mapped name the value STARTS WITH — so a suffixed unit
 *      ("Provincial Environmental Management Unit - Bataan") still resolves to
 *      its parent's acronym, with the suffix appended;
 *   4. the name itself, unchanged.
 *
 * Step 4 is deliberately NOT "derive initials". An unmapped value is one the
 * office has not given an abbreviation for, so any acronym we synthesise is
 * invented — which is the defect this module was written to remove. The rest of
 * the app (Generate DTR, the dashboard pie chart) already resolves these as
 * `map[name] || name`; this matches. To abbreviate a new unit, add it to the
 * env map.
 */

/** Parse a JSON env value, tolerating absence and malformed content. */
const parseEnvJson = (raw) => {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    // A malformed map must degrade to generic initials, never break the page.
    return {};
  }
};

const DIVISION_MAP = parseEnvJson(import.meta.env?.VITE_DIVISION_ACRONYMS);
const SECTION_MAP = parseEnvJson(import.meta.env?.VITE_SECTION_OR_UNIT_ACRONYMS);
const POSITION_MAP = parseEnvJson(import.meta.env?.VITE_POSITION_ACRONYMS);

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

/** Pre-build normalised indexes once, plus a longest-first prefix list. */
const buildIndex = (map) => {
  const byNorm = new Map();
  for (const [key, value] of Object.entries(map)) {
    if (!key || !value) continue;
    byNorm.set(norm(key), String(value).trim());
  }
  // Longest first so "Ecological Solid Waste Management Section" wins over
  // "Ecological Solid Waste Management Unit" when both could prefix-match.
  const prefixes = [...byNorm.entries()].sort((a, b) => b[0].length - a[0].length);
  return { byNorm, prefixes };
};

const DIVISION_IDX = buildIndex(DIVISION_MAP);
const SECTION_IDX = buildIndex(SECTION_MAP);
const POSITION_IDX = buildIndex(POSITION_MAP);

/**
 * Resolve one name against an index, returning the name unchanged when the
 * office has not mapped it.
 * @param {string} name
 * @param {{byNorm: Map, prefixes: Array}} idx
 */
function resolve(name, idx) {
  const raw = String(name || "").trim();
  if (!raw) return "";

  const n = norm(raw);
  const exact = idx.byNorm.get(n);
  if (exact) return exact;

  // A suffixed unit keeps its suffix: "PEMU - Bataan" rather than a bare "PEMU",
  // because the suffix is what distinguishes one provincial unit from another.
  // The separator is normalised to " - " so records that used an en/em dash and
  // records that used a hyphen render identically.
  for (const [key, value] of idx.prefixes) {
    if (n.length > key.length && n.startsWith(key)) {
      const suffix = raw.slice(key.length).replace(/^[\s\-–—,:/]+/, "").trim();
      return suffix ? `${value} - ${suffix}` : value;
    }
  }

  return raw;
}

/** Official acronym for a division, e.g. "Finance and Administrative Division" → "FAD". */
export const divisionAcronym = (name) => resolve(name, DIVISION_IDX);

/** Official acronym for a section or unit, e.g. "Manila Bay Unit" → "MBU". */
export const sectionAcronym = (name) => resolve(name, SECTION_IDX);

/** Official acronym for a position, e.g. "Administrative Assistant III" → "ADAS III". */
export const positionAcronym = (name) => resolve(name, POSITION_IDX);

/** True when the acronym differs from the name, i.e. a tooltip is worth showing. */
export const isAbbreviated = (name, acronym) =>
  !!name && !!acronym && norm(name) !== norm(acronym);

/** Were any acronym maps configured at all? Useful for a settings diagnostic. */
export const hasAcronymConfig = () =>
  DIVISION_IDX.byNorm.size > 0 || SECTION_IDX.byNorm.size > 0 || POSITION_IDX.byNorm.size > 0;
