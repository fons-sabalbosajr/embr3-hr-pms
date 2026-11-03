import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

const toDateKey = (v) => (v ? dayjs(v).tz(LOCAL_TZ).format("YYYY-MM-DD") : null);

/**
 * Whether an employee's HR-approved attendance exemption covers a given day.
 *
 * The exemption only waives the late / undertime DEDUCTION, in payroll. It
 * never changes the recorded punches, never changes what the printed DTR form
 * shows (its Undertime column is always the actual figure), and never turns a
 * day without any record into a present day. The payroll engine only asks this
 * question for days the employee actually reported for.
 *
 * @param {object} employee  Employee doc (lean or hydrated)
 * @param {string} dateKey   "YYYY-MM-DD" in Asia/Manila
 */
export function isAttendanceExemptOn(employee, dateKey) {
  const ex = employee?.attendanceExemption;
  if (!ex?.enabled || !dateKey) return false;
  const from = toDateKey(ex.effectiveFrom);
  const to = toDateKey(ex.effectiveTo);
  if (from && dateKey < from) return false;
  if (to && dateKey > to) return false;
  return true;
}

/** One-line citation shown on the payroll day breakdown, e.g. "HR Memo 2026-14". */
export function attendanceExemptionLabel(employee) {
  const ref = employee?.attendanceExemption?.reference?.trim();
  return ref
    ? `Late/undertime waived per ${ref}`
    : "Late/undertime waived per HR-approved attendance exemption";
}
