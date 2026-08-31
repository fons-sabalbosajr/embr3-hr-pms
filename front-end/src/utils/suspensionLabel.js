/**
 * HOW A SUSPENSION NAMES ITSELF ON A DTR
 * ======================================
 * A suspension may carry a `startTime` ("HH:mm", 24-hour) recording the moment
 * work was actually suspended — the office is often released at noon or at 3 PM
 * rather than closed for the whole day. Without it a half day of real work read
 * on the DTR exactly like a day nobody reported at all.
 *
 * Two screens render this label — View Daily Time Record and the printed CS Form
 * 48 — and they must not disagree about what a given day says, so both come
 * through here.
 *
 * The time applies to the FIRST day of a multi-day suspension only. A suspension
 * that begins at 3 PM on Monday and runs to Wednesday suspended Monday afternoon
 * and then Tuesday and Wednesday in full, so only Monday is labelled "from
 * 3:00 PM"; the later days read as ordinary whole-day suspensions.
 */

/** "15:00" -> "3:00 PM". Returns "" for anything unreadable. */
export function formatSuspensionTime(startTime) {
  if (!startTime) return "";
  const m = String(startTime).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return "";
  const hour24 = Number(m[1]);
  const minute = m[2];
  if (hour24 < 0 || hour24 > 23 || Number(minute) > 59) return "";
  const meridiem = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${meridiem}`;
}

/**
 * Whether `dateKey` is the day the suspension's start time applies to.
 *
 * @param {{date?: string, startTime?: string}} suspension  `date` as YYYY-MM-DD
 * @param {string} dateKey  the day being rendered, YYYY-MM-DD
 */
export function suspensionStartsOn(suspension, dateKey) {
  if (!suspension?.startTime) return false;
  const first = String(suspension.date || "").slice(0, 10);
  return !!first && first === String(dateKey).slice(0, 10);
}

/**
 * The label a suspension prints on one day of a DTR.
 *
 * @param {{name?: string, title?: string, date?: string, startTime?: string}} suspension
 * @param {string} dateKey  the day being rendered, YYYY-MM-DD
 * @returns {string} e.g. "Suspension: Typhoon Egay (from 3:00 PM)"
 */
export function suspensionLabel(suspension, dateKey) {
  const name = suspension?.name || suspension?.title || "";
  const base = `Suspension: ${name}`.trim();
  if (!suspensionStartsOn(suspension, dateKey)) return base;
  const time = formatSuspensionTime(suspension.startTime);
  return time ? `${base} (from ${time})` : base;
}

export default suspensionLabel;
