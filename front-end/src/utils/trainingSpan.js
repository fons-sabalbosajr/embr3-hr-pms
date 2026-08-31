/**
 * THE DAYS A TRAINING COVERS
 * ==========================
 * `Training.trainingDate` is documented as "a single date or a range", and in
 * practice it holds three different shapes:
 *
 *   [day]                     a one-day training
 *   [start, end]              a range
 *   [day, day, day, …]        every attended day, listed
 *
 * Reading `trainingDate[1]` as the end therefore worked only for the middle
 * shape: it was `undefined` for a one-day training (so the training was dropped
 * entirely) and it was the SECOND day of a listed multi-day training (so a
 * three-day training stopped naming itself on its third day).
 *
 * The span is the minimum and the maximum of the array, whichever shape it is.
 * Every screen that asks "does this training cover this day" goes through here,
 * so they cannot disagree.
 */

/**
 * @param {{trainingDate?: Array}} training
 * @returns {{first: *, last: *}|null} raw boundary values, for the caller to
 *   parse in its own timezone helper, or null when there are no usable dates.
 */
export function trainingSpan(training) {
  const dates = Array.isArray(training?.trainingDate) ? training.trainingDate : [];
  const usable = dates.filter((d) => d !== null && d !== undefined && d !== "");
  if (!usable.length) return null;
  if (usable.length === 1) return { first: usable[0], last: usable[0] };

  // Sorted by instant rather than by string, so an ISO list and a Date list
  // both order correctly.
  const sorted = [...usable].sort((a, b) => new Date(a) - new Date(b));
  return { first: sorted[0], last: sorted[sorted.length - 1] };
}

/**
 * True when `training` covers `day`, using this employee's own attendance dates
 * when they were recorded and the whole span when they were not.
 *
 * @param {object} training
 * @param {object} day            a dayjs instance for the day in question
 * @param {(v:*)=>object} parse   parses a stored date into a dayjs instance
 * @param {Set<string>} [ownIds]  the employee's ids, to pick their participant row
 */
export function trainingCoversDay(training, day, parse, ownIds) {
  const participant = ownIds
    ? (training?.participants || []).find((p) =>
        ownIds.has(String(p?.empId || "").trim())
      )
    : null;

  // Per-participant attendance is the more precise answer: a multi-day training
  // should only mark the days this person actually attended.
  if (participant?.attendanceDates?.length) {
    return participant.attendanceDates.some((ad) => parse(ad).isSame(day, "day"));
  }
  if (Array.isArray(training?.attendanceDates) && training.attendanceDates.length) {
    return training.attendanceDates.some((ad) => parse(ad).isSame(day, "day"));
  }

  const span = trainingSpan(training);
  if (!span) return false;
  const first = parse(span.first);
  const last = parse(span.last);
  if (!first.isValid() || !last.isValid()) return false;
  return !day.isBefore(first, "day") && !day.isAfter(last, "day");
}

/**
 * True when `day` falls inside the training's SPAN, ignoring whether this
 * employee was marked as having attended.
 *
 * `trainingCoversDay` deliberately narrows to a participant's recorded
 * `attendanceDates` — a multi-day training should not claim days somebody did
 * not attend. But when those dates are recorded only partially, the remaining
 * days go completely silent: the DTR shows an ordinary blank row and there is
 * nothing to distinguish "no training that day" from "the training is there,
 * this person was never ticked off for it". This is what lets the screen say
 * the difference out loud.
 */
export function trainingScheduledForDay(training, day, parse) {
  const span = trainingSpan(training);
  if (!span) return false;
  const first = parse(span.first);
  const last = parse(span.last);
  if (!first.isValid() || !last.isValid()) return false;
  return !day.isBefore(first, "day") && !day.isAfter(last, "day");
}

export default trainingSpan;
