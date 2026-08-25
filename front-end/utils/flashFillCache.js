/**
 * Flash Fill cache utility.
 *
 * The Generate DTR page auto-suggests running Flash Fill (bulk auto-fill of
 * missing time records from biometric DTR data) every time a cut-off record is
 * selected. Once HR has already Flash-Filled a given record/cut-off, re-running
 * automatically is wasteful (it re-queries biometrics for every employee).
 *
 * This utility persists a lightweight "already flash-filled" marker in
 * localStorage, scoped by:
 *   • DTR record id
 *   • cut-off start / end (date range)
 *   • an optional settings signature (timekeeping windows)
 *
 * Because the cache KEY embeds all of those, any change to the employee record,
 * date range, cut-off, or settings naturally produces a different key — so a
 * stale marker can never be matched. HR can still manually re-run or clear the
 * cache at any time.
 */

const PREFIX = "dtrms:flashfill:";

const keyOf = ({ recordId, start, end, signature } = {}) =>
  `${PREFIX}${recordId || ""}|${start || ""}|${end || ""}|${signature || ""}`;

const hasStorage = () => {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
};

/** Returns the stored marker for this context, or null. */
export function getFlashFillMarker(ctx) {
  if (!hasStorage() || !ctx?.recordId) return null;
  try {
    const raw = localStorage.getItem(keyOf(ctx));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** True when Flash Fill has already been run for this exact context. */
export function isFlashFillDone(ctx) {
  return !!getFlashFillMarker(ctx);
}

/** Record that Flash Fill has been completed for this context. */
export function markFlashFillDone(ctx, meta = {}) {
  if (!hasStorage() || !ctx?.recordId) return;
  try {
    localStorage.setItem(
      keyOf(ctx),
      JSON.stringify({ at: Date.now(), ...meta })
    );
  } catch {
    /* storage full / disabled — non-fatal */
  }
}

/** Clear the marker for a single context so the next run is treated as fresh. */
export function clearFlashFillDone(ctx) {
  if (!hasStorage() || !ctx?.recordId) return;
  try {
    localStorage.removeItem(keyOf(ctx));
  } catch {
    /* non-fatal */
  }
}

/** Clear every Flash Fill marker (e.g. after a global settings change). */
export function clearAllFlashFill() {
  if (!hasStorage()) return;
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* non-fatal */
  }
}
