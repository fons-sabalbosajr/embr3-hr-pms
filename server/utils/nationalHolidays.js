/**
 * PHILIPPINE NATIONAL HOLIDAYS
 * ============================
 * The same upstream calendar the browser uses (Nager.Date), read here so the
 * dashboard summary can classify a holiday without the client having to send
 * one along with every request.
 *
 * Three deliberate properties:
 *
 *   • It NEVER throws and never blocks for long. A holiday calendar is context,
 *     not the answer — if the lookup fails the dashboard still reports the day,
 *     it just does not name it as a holiday. Encoded local holidays and
 *     suspensions live in our own database and are unaffected.
 *   • Results are cached per year for a day, because this is a fixed calendar
 *     and the summary is requested on every dashboard mount.
 *   • Chinese New Year is dropped, matching `front-end/src/api/holidayPH.js` —
 *     the upstream source lists it for PH, where it is not an official
 *     non-working day, and the two surfaces must not disagree.
 */

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 4000;

const cache = new Map(); // year -> { expires, holidays }

/** Clears the cached calendars. Exposed for tests. */
export const clearNationalHolidayCache = () => cache.clear();

/**
 * @param {number} year
 * @returns {Promise<Array<{date: string, name: string}>>} possibly empty
 */
export async function fetchNationalHolidays(year) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 1900 || y > 2200) return [];

  const hit = cache.get(y);
  if (hit && hit.expires > Date.now()) return hit.holidays;

  // An offline server (or a test run) must not stall the dashboard.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/PH`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const raw = await res.json();
    const holidays = (Array.isArray(raw) ? raw : [])
      .filter((h) => !/\bchinese\s+new\s+year\b/i.test(String(h?.name || h?.localName || "")))
      .map((h) => ({
        date: String(h?.date || "").slice(0, 10),
        name: h?.name || h?.localName || "National Holiday",
      }))
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date));

    cache.set(y, { expires: Date.now() + CACHE_TTL_MS, holidays });
    return holidays;
  } catch {
    // Network failure, timeout, or a malformed payload — all the same to a
    // caller that only wanted to label a day.
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export default fetchNationalHolidays;
