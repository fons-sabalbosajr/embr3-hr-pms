/**
 * THE TIME A SUSPENSION TOOK EFFECT
 * =================================
 * A work suspension is not always a whole day. The office is often released at
 * noon or at 3 PM, and until now the record could only say "this date was
 * suspended" — so a half day of actual work read on the DTR exactly like a day
 * nobody reported at all.
 *
 * `Suspension.startTime` stores that moment as "HH:mm" on a 24-hour clock.
 *
 *   ""       the whole day was suspended (how every record behaved before this
 *            field existed, and still the default)
 *   "12:00"  work was suspended from noon
 *
 * On a suspension spanning several dates the time applies to the FIRST date
 * only: a suspension that begins at 3 PM on Monday and runs to Wednesday
 * suspends Monday afternoon and then Tuesday and Wednesday in full.
 */

/** Accepts "15:00", "3:00 PM", "3 PM", "1500"; returns "HH:mm" or "". */
export function normalizeSuspensionStartTime(value) {
  if (value === null || value === undefined) return "";
  const raw = String(value).trim();
  if (!raw) return "";

  // "1500" / "0900" — a bare 24-hour clock reading, common in pasted CSV.
  const bare = raw.match(/^(\d{2})(\d{2})$/);
  if (bare) return clamp(Number(bare[1]), Number(bare[2]));

  const m = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
  if (!m) return "";

  let hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const meridiem = m[3] ? m[3].toLowerCase() : null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return "";
    if (meridiem === "pm" && hour !== 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
  }
  return clamp(hour, minute);
}

function clamp(hour, minute) {
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return "";
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "";
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** True when `value` is empty or a valid "HH:mm". Used as a schema validator. */
export function isValidSuspensionStartTime(value) {
  if (value === null || value === undefined || value === "") return true;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value));
}

export default normalizeSuspensionStartTime;
