import DTRLog from "../models/DTRLog.js";
import Employee from "../models/Employee.js";
import Settings from "../models/Settings.js";
import DTRData from "../models/DTRData.js";
import Training from "../models/Training.js";
import DTRResolution from "../models/DTRResolution.js";
import LocalHoliday from "../models/LocalHoliday.js";
import Suspension from "../models/Suspension.js";
import { fetchNationalHolidays } from "../utils/nationalHolidays.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import {
  computeDay,
  resolveTimekeepingSettings,
} from "../utils/payrollEngine.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

/**
 * How far back to look when deciding whether the biometric scanner covers an
 * employee at all. Wide enough that somebody away for a whole cut-off still
 * counts as enrolled; narrow enough that a long-gone id stops inflating the
 * attendance population.
 */
const ENROLMENT_LOOKBACK_DAYS = 180;

/**
 * ATTENDANCE SUMMARY — GET /api/attendance/summary
 * ===============================================
 * One request returns a day-by-day attendance picture for a whole cut-off, plus
 * the per-employee grid the heatmap needs.
 *
 * WHY THIS IS SERVER-SIDE
 * -----------------------
 * The dashboard used to build this in the browser: for each day it paged through
 * `/dtrlogs/merged` (up to 25 pages of 500), and that endpoint runs
 * `Employee.find()` on every page. Two days of data already cost dozens of
 * round-trips; a fifteen-day cut-off would have been hundreds. Aggregating here
 * is one query over the range plus one employee read.
 *
 * WHY IT USES THE PAYROLL ENGINE
 * ------------------------------
 * "Late" and "Absent" are payroll judgements — they depend on the flexi window,
 * the grace period, the lunch break and the required hours, all configurable.
 * Re-deriving them from punch times in the dashboard would produce a second
 * definition that drifts from the payroll register. So each day goes through the
 * same `computeDay()` the payroll engine uses, and the dashboard reports what
 * payroll would say.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It reports what was SCANNED. It does not apply holidays, suspensions, leave,
 * CTO or Flash Fill — those belong to payroll, which is the authority on what is
 * paid. A day with no punch is therefore reported as "no record", and the
 * response says as much in `basis`.
 */

/** Digits-only employee key, so "2019-045", "2019045" and "045" agree. */
const normalizeDigits = (v) =>
  v ? String(v).replace(/\D/g, "").replace(/^0+/, "") : "";

/** Resolve the four punches from a day's logs by chronological position. */
function resolvePunches(times) {
  const sorted = [...times].sort((a, b) => a - b);
  if (!sorted.length) return {};
  if (sorted.length === 1) return { timeIn: sorted[0] };
  if (sorted.length === 2) return { timeIn: sorted[0], timeOut: sorted[1] };
  if (sorted.length === 3) {
    return { timeIn: sorted[0], breakOut: sorted[1], timeOut: sorted[2] };
  }
  // Four or more: first and last bracket the day, the two nearest noon are the
  // break. More than four scans in a day is common (people scan twice), so the
  // middle pair is chosen by proximity to midday rather than by position.
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const middle = sorted.slice(1, -1);
  const noon = 12 * 60;
  const minutesOf = (d) => dayjs(d).tz(LOCAL_TZ).hour() * 60 + dayjs(d).tz(LOCAL_TZ).minute();
  const byNoon = [...middle].sort(
    (a, b) => Math.abs(minutesOf(a) - noon) - Math.abs(minutesOf(b) - noon)
  );
  const pair = byNoon.slice(0, 2).sort((a, b) => a - b);
  return { timeIn: first, breakOut: pair[0], breakIn: pair[1], timeOut: last };
}

/**
 * A saved resolution time ("7:15 AM", "07:15") as a Date on that day, or null.
 *
 * The components are read with a regex and applied to the day in Manila rather
 * than handed to a format parser — `dayjs.tz` takes a single format string, and
 * feeding it a list silently produced the wrong hour.
 */
function parseResolutionTime(dateKey, value) {
  const m = String(value || "")
    .trim()
    .match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = (m[3] || "").toUpperCase();
  if (ap === "PM" && h < 12) h += 12;
  else if (ap === "AM" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  const d = dayjs.tz(dateKey, LOCAL_TZ).hour(h).minute(min).second(0).millisecond(0);
  return d.isValid() ? d.toDate() : null;
}

/**
 * Overlay a saved Flash Fill / manual correction on a day's biometric punches.
 *
 * Flash Fill writes the punches it recovers into DTRResolution, and DTR ›
 * View Daily Time Record and the printed form both apply them with override
 * semantics. The dashboard read only raw scans, so a day HR had already filled
 * still showed as incomplete or as no record — the heatmap kept flagging work
 * that was done. This applies the same overlay.
 *
 * A `blank` resolution is HR deliberately clearing the day for the employee to
 * hand-write, so it clears the times rather than filling them.
 */
function applyResolution(resolved, resolution, dateKey) {
  if (!resolution) return resolved;
  if (resolution.blank) return { blank: true };

  const next = { ...resolved };
  const fields = [
    ["timeIn", resolution.timeIn],
    ["breakOut", resolution.breakOut],
    ["breakIn", resolution.breakIn],
    ["timeOut", resolution.timeOut],
  ];
  let filled = false;
  for (const [field, value] of fields) {
    const parsed = parseResolutionTime(dateKey, value);
    if (parsed) {
      next[field] = parsed;
      filled = true;
    }
  }
  if (filled) next.filledSource = resolution.source || "manual";
  return next;
}

/**
 * Supply the standard lunch punches the generated DTR form already assumes.
 *
 * `utils/generateDTRpdf.js` prints Break Out as the lunch start whenever there
 * is a Time In, and Break In as the lunch end whenever there is a Time Out — so
 * an employee who scanned in and out but not for lunch prints a complete
 * four-punch day. The dashboard judged the same day "incomplete", which is why
 * the heatmap and the printed form disagreed about who still needed fixing.
 *
 * Only the LUNCH pair is inferred, and only when both ends of the day exist.
 * A day missing a Time In or a Time Out is genuinely incomplete and stays so.
 */
function applyLunchAutoFill(resolved, dateKey, tk) {
  if (!resolved.timeIn || !resolved.timeOut) return resolved;
  if (resolved.breakOut && resolved.breakIn) return resolved;

  const at = (hm, fallback) => {
    const m = String(hm || "").match(/^(\d{1,2}):(\d{2})$/);
    const [h, min] = m ? [Number(m[1]), Number(m[2])] : fallback;
    return dayjs.tz(dateKey, LOCAL_TZ).hour(h).minute(min).second(0).millisecond(0).toDate();
  };
  const lunchOut = at(tk?.lunchStart, [12, 0]);
  const lunchIn = at(tk?.lunchEnd, [13, 0]);

  // A punch that already exists is never overwritten, and the inferred pair
  // must sit inside the day the employee actually worked.
  const next = { ...resolved };
  if (!next.breakOut && resolved.timeIn < lunchOut && lunchOut < resolved.timeOut) {
    next.breakOut = lunchOut;
    next.breakOutInferred = true;
  }
  if (!next.breakIn && resolved.timeIn < lunchIn && lunchIn < resolved.timeOut) {
    next.breakIn = lunchIn;
    next.breakInInferred = true;
  }
  return next;
}

/**
 * The cut-off the dashboard should display.
 *
 * The developer override in Settings › DTR is authoritative when enabled — it is
 * what "preview this cut-off" means, and every dashboard figure has to describe
 * the same period the rest of the app is previewing. Otherwise the most recent
 * imported biometric record's own cut-off is used, which is the period HR is
 * actually working on.
 */
async function resolveDisplayCutoff(query) {
  // An explicit range wins, so a caller can ask for a specific period.
  if (query?.startDate && query?.endDate) {
    const s = dayjs.tz(String(query.startDate), LOCAL_TZ);
    const e = dayjs.tz(String(query.endDate), LOCAL_TZ);
    if (s.isValid() && e.isValid() && !e.isBefore(s)) {
      return { start: s.startOf("day"), end: e.endOf("day"), label: "", source: "explicit" };
    }
  }

  const settings = await Settings.getSingleton();
  const override = settings?.dtr?.overrideCutoff;
  if (override?.enabled && override.startDate && override.endDate) {
    return {
      start: dayjs(override.startDate).tz(LOCAL_TZ).startOf("day"),
      end: dayjs(override.endDate).tz(LOCAL_TZ).endOf("day"),
      label: "Preview cut-off",
      source: "override",
      settings,
    };
  }

  const latest = await DTRData.findOne({})
    .sort({ "DTR_Cut_Off.end": -1 })
    .select("DTR_Record_Name DTR_Cut_Off")
    .lean();
  if (latest?.DTR_Cut_Off?.start && latest?.DTR_Cut_Off?.end) {
    return {
      start: dayjs(latest.DTR_Cut_Off.start).tz(LOCAL_TZ).startOf("day"),
      end: dayjs(latest.DTR_Cut_Off.end).tz(LOCAL_TZ).endOf("day"),
      label: latest.DTR_Record_Name || "",
      source: "latest-record",
      settings,
    };
  }
  return { start: null, end: null, label: "", source: "none", settings };
}

/**
 * Short-lived cache of the built summary, keyed by the resolved cut-off.
 *
 * The dashboard re-requests this on every mount, and the answer only changes
 * when biometrics are imported, an employee changes, or the preview cut-off
 * moves. Rebuilding it meant ~1.6s of Atlas round-trips each time; a cached hit
 * returns in single-digit milliseconds.
 *
 * The TTL is the safety net rather than the mechanism — `invalidateAttendanceSummary()`
 * is what keeps it honest after a write. It is deliberately per-process: this is
 * a read cache for a dashboard, not a source of truth, and a stale entry costs
 * at most one minute of a figure that is itself a snapshot.
 */
const SUMMARY_TTL_MS = 60_000;
const summaryCache = new Map(); // cacheKey -> { expires, payload }

export const invalidateAttendanceSummary = () => summaryCache.clear();

export const getAttendanceSummary = async (req, res) => {
  try {
    const cutoff = await resolveDisplayCutoff(req.query);
    if (!cutoff.start || !cutoff.end) {
      return res.json({
        success: true,
        data: {
          cutoff: null,
          days: [],
          employees: [],
          totals: null,
          basis: "No biometric records have been imported yet.",
        },
      });
    }

    const settings = cutoff.settings || (await Settings.getSingleton());
    const tk = resolveTimekeepingSettings(settings);
    const workingDays = new Set(tk.workingDays || [1, 2, 3, 4, 5]);

    // A very wide range would build a grid too large to send; 62 days covers any
    // real cut-off (monthly at the longest) with room to spare.
    const spanDays = cutoff.end.diff(cutoff.start, "day") + 1;
    if (spanDays > 62) {
      return res.status(400).json({
        success: false,
        message: "The requested period is longer than 62 days.",
      });
    }

    const cacheKey = `${cutoff.start.toISOString()}|${cutoff.end.toISOString()}`;
    const cached = summaryCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      return res.json({ success: true, data: cached.payload, cached: true });
    }

    // These two reads are independent, and running them one after the other was
    // costing a full round-trip for nothing. Against the live Atlas cluster the
    // pair measured 2354 ms sequentially and 1607 ms together — the queries
    // themselves execute in single-digit milliseconds, so nearly all of that is
    // network latency that overlaps cleanly.
    // Every biometric id seen in the last six months. Used only to decide who
    // the scanner covers — see the enrolment filter below.
    const enrolmentFrom = cutoff.end
      .subtract(ENROLMENT_LOOKBACK_DAYS, "day")
      .startOf("day")
      .toDate();

    const [
      employees,
      logs,
      trainings,
      enrolledAc,
      enrolledLegacyAc,
      resolutions,
      localHolidays,
      suspensions,
      nationalHolidaysStart,
      nationalHolidaysEnd,
    ] = await Promise.all([
      Employee.find({ isResigned: { $ne: true } })
        .select("empId empNo name empType division sectionOrUnit alternateEmpIds acNo")
        .sort({ name: 1 })
        .lean(),
      DTRLog.find({
        Time: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() },
        hidden: { $ne: true },
      })
        .select("AC-No normalizedAcNo Time")
        .lean(),
      // Trainings overlapping the cut-off. `trainingDate` is an array holding
      // either a single day or the ends of a range, so an overlap test is just
      // "some element falls inside the window" for the single-day case plus a
      // span check for ranges — both covered by comparing min and max below.
      Training.find({
        trainingDate: {
          $elemMatch: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() },
        },
      })
        .select("name trainingDate participants.empId")
        .lean(),
      // Distinct ids, so these return a few hundred short strings rather than
      // every log row. `normalizedAcNo` is the current field; older imports
      // only carry "AC-No", so both are read and merged.
      DTRLog.distinct("normalizedAcNo", {
        Time: { $gte: enrolmentFrom, $lte: cutoff.end.toDate() },
      }),
      DTRLog.distinct("AC-No", {
        Time: { $gte: enrolmentFrom, $lte: cutoff.end.toDate() },
      }),
      // Days already completed by Flash Fill or corrected by hand. Matched on
      // the date range rather than on a DTRData id, so the dashboard applies
      // them whether it is showing the latest imported record or a preview
      // cut-off that has no record of its own.
      DTRResolution.find({
        dateKey: {
          $gte: cutoff.start.format("YYYY-MM-DD"),
          $lte: cutoff.end.format("YYYY-MM-DD"),
        },
      })
        .select("empId dateKey timeIn breakOut breakIn timeOut blank source updatedAt")
        .sort({ updatedAt: 1 })
        .lean(),
      // Encoded local holidays and suspensions overlapping the period. Without
      // these the grid reported a day nobody was required to work as "No
      // record" for the entire office.
      LocalHoliday.find({
        $or: [
          { date: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() } },
          { endDate: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() } },
          { date: { $lte: cutoff.start.toDate() }, endDate: { $gte: cutoff.end.toDate() } },
        ],
      })
        .select("name date endDate")
        .lean(),
      Suspension.find({
        active: { $ne: false },
        $or: [
          { date: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() } },
          { endDate: { $gte: cutoff.start.toDate(), $lte: cutoff.end.toDate() } },
          { date: { $lte: cutoff.start.toDate() }, endDate: { $gte: cutoff.end.toDate() } },
        ],
      })
        .select("title date endDate referenceType referenceNo")
        .lean(),
      // National holidays come from the same upstream calendar the browser
      // uses. It fails soft: an unreachable calendar leaves the day unlabelled
      // rather than failing the whole dashboard.
      fetchNationalHolidays(cutoff.start.year()),
      // A cut-off can straddle New Year, so the closing year is read too.
      cutoff.end.year() !== cutoff.start.year()
        ? fetchNationalHolidays(cutoff.end.year())
        : Promise.resolve([]),
    ]);

    const enrolmentIds = [...(enrolledAc || []), ...(enrolledLegacyAc || [])];

    // employeeKey -> dateKey -> resolution. Sorted oldest-first above, so a
    // later save simply overwrites an earlier one for the same day.
    const resolutionsByEmp = new Map();

    // ── Office-wide special days ──────────────────────────────────────────────
    // dateKey -> { type: "suspension" | "holiday", label }. The same precedence
    // the payroll engine uses when days overlap: a suspension outranks a
    // national holiday, which outranks an encoded local one.
    const specialDays = new Map();
    const SPECIAL_RANK = { suspension: 1, holiday: 2 };
    // The national calendar covers a whole year and a filing can span past the
    // cut-off, so everything is clipped to the displayed period — otherwise the
    // payload would carry days the grid does not show.
    const periodStartKey = cutoff.start.format("YYYY-MM-DD");
    const periodEndKey = cutoff.end.format("YYYY-MM-DD");
    const setSpecial = (dateKey, type, label) => {
      if (dateKey < periodStartKey || dateKey > periodEndKey) return;
      const cur = specialDays.get(dateKey);
      if (!cur || SPECIAL_RANK[type] < SPECIAL_RANK[cur.type]) {
        specialDays.set(dateKey, { type, label });
      }
    };
    const expandSpecial = (from, to, cb) => {
      let d = dayjs(from).tz(LOCAL_TZ).startOf("day");
      const last = dayjs(to || from).tz(LOCAL_TZ).startOf("day");
      // A malformed range must not spin; a cut-off is at most 62 days.
      for (let i = 0; i <= 400 && !d.isAfter(last); i++) {
        cb(d.format("YYYY-MM-DD"));
        d = d.add(1, "day");
      }
    };

    for (const h of localHolidays || []) {
      expandSpecial(h.date, h.endDate, (dk) => setSpecial(dk, "holiday", h.name || "Local Holiday"));
    }
    for (const nh of [...(nationalHolidaysStart || []), ...(nationalHolidaysEnd || [])]) {
      setSpecial(nh.date, "holiday", nh.name);
    }
    for (const s of suspensions || []) {
      // Prefer the official authority (RSO / Memorandum No.) when there is one —
      // it is what HR cites — and fall back to the title.
      const label = s.referenceNo
        ? `${s.referenceType ? `${s.referenceType} ` : ""}No. ${s.referenceNo}`
        : s.title || "Suspension of work";
      expandSpecial(s.date, s.endDate, (dk) => setSpecial(dk, "suspension", label));
    }

    // digits -> employee, covering every id an import might carry.
    const byDigits = new Map();
    for (const e of employees) {
      for (const cand of [e.empId, e.empNo, e.acNo, ...(e.alternateEmpIds || [])]) {
        const d = normalizeDigits(cand);
        if (d && !byDigits.has(d)) byDigits.set(d, e);
      }
    }

    // ── Who the scanner actually covers ───────────────────────────────────────
    // An employee whose ids never appear in the biometric log source cannot
    // produce a punch, so counting them here put them in "No record" on every
    // single working day — inflating the status donut's total to the full
    // headcount and the absent tally with it. Enrolment is judged over a wide
    // lookback, not just this cut-off, so somebody who was genuinely away for
    // the whole period still counts as covered.
    const enrolledDigits = new Set();
    for (const raw of enrolmentIds) {
      const d = normalizeDigits(raw);
      if (d) enrolledDigits.add(d);
    }
    const isEnrolled = (e) =>
      [e.empId, e.empNo, e.acNo, ...(e.alternateEmpIds || [])].some((cand) => {
        const d = normalizeDigits(cand);
        return d && enrolledDigits.has(d);
      });
    // With no logs at all there is nothing to judge enrolment against, so the
    // whole roster stands rather than reporting an empty dashboard.
    const trackedEmployees = enrolledDigits.size
      ? employees.filter(isEnrolled)
      : employees;
    const unenrolledCount = employees.length - trackedEmployees.length;

    // employeeKey -> dateKey -> [Date]
    const punches = new Map();
    for (const log of logs) {
      const digits = normalizeDigits(log.normalizedAcNo || log["AC-No"]);
      const emp = digits ? byDigits.get(digits) : null;
      if (!emp) continue; // a scan with no matching employee is not attendance
      const key = String(emp._id);
      const dateKey = dayjs(log.Time).tz(LOCAL_TZ).format("YYYY-MM-DD");
      if (!punches.has(key)) punches.set(key, new Map());
      const perDay = punches.get(key);
      if (!perDay.has(dateKey)) perDay.set(dateKey, []);
      perDay.get(dateKey).push(new Date(log.Time));
    }

    // ── Training days ─────────────────────────────────────────────────────────
    // employeeKey -> dateKey -> training name. A training explains a day with no
    // scan, which the grid would otherwise report as an unexplained gap.
    //
    // `trainingDate` holds either one date or the two ends of a range, so the
    // span between the earliest and latest entry is filled in — a three-day
    // training stored as [start, end] must mark all three days, not just two.
    const empByAnyId = new Map();
    for (const e of employees) {
      for (const cand of [e.empId, e.empNo, e.acNo, ...(e.alternateEmpIds || [])]) {
        const k = String(cand || "").trim().toLowerCase();
        if (k && !empByAnyId.has(k)) empByAnyId.set(k, e);
      }
    }

    // Index the saved fills now that ids can be resolved to employees.
    for (const r of resolutions || []) {
      const emp = empByAnyId.get(String(r.empId || "").trim().toLowerCase());
      if (!emp) continue;
      const key = String(emp._id);
      if (!resolutionsByEmp.has(key)) resolutionsByEmp.set(key, new Map());
      resolutionsByEmp.get(key).set(r.dateKey, r);
    }

    const trainingDays = new Map();
    for (const t of trainings) {
      const dates = (t.trainingDate || [])
        .map((d) => dayjs(d).tz(LOCAL_TZ))
        .filter((d) => d.isValid())
        .sort((a, b) => a.valueOf() - b.valueOf());
      if (!dates.length) continue;

      const spanKeys = [];
      let cursor = dates[0].startOf("day");
      const last = dates[dates.length - 1].startOf("day");
      // Guard against a malformed range producing an unbounded loop.
      for (let i = 0; i <= 62 && !cursor.isAfter(last); i++) {
        spanKeys.push(cursor.format("YYYY-MM-DD"));
        cursor = cursor.add(1, "day");
      }

      for (const p of t.participants || []) {
        const emp = empByAnyId.get(String(p.empId || "").trim().toLowerCase());
        if (!emp) continue;
        const key = String(emp._id);
        if (!trainingDays.has(key)) trainingDays.set(key, new Map());
        const perEmp = trainingDays.get(key);
        for (const dk of spanKeys) {
          if (!perEmp.has(dk)) perEmp.set(dk, t.name || "Training");
        }
      }
    }

    // ── Walk the range day by day ─────────────────────────────────────────────
    const dayKeys = [];
    for (let i = 0; i < spanDays; i++) {
      dayKeys.push(cutoff.start.add(i, "day").format("YYYY-MM-DD"));
    }

    const days = [];
    const grid = new Map(); // employeeId -> { [dateKey]: status }

    // employeeId -> { [dateKey]: { in, breakOut, breakIn, out, rendered, late, scans } }
    // Feeds the heatmap's hover card. Only days that actually recorded a scan
    // get an entry — a day with no punches has nothing to show, and skipping
    // those keeps this map to roughly the working days that hold data rather
    // than every employee × every day in the cut-off.
    const detail = new Map();
    const fmtTime = (d) => (d ? dayjs(d).tz(LOCAL_TZ).format("h:mm A") : null);
    const recordDetail = (key, dateKey, resolved, times, day, special = null) => {
      if (!detail.has(key)) detail.set(key, {});
      detail.get(key)[dateKey] = {
        // Named even when the employee worked, so hovering a scan on a holiday
        // or a suspended day still explains what the day was.
        specialType: special?.type || null,
        specialLabel: special?.label || null,
        in: fmtTime(resolved.timeIn),
        breakOut: fmtTime(resolved.breakOut),
        breakIn: fmtTime(resolved.breakIn),
        out: fmtTime(resolved.timeOut),
        // Flags the lunch punches the form supplies rather than the scanner, so
        // the hover card can say so instead of implying a scan that never was.
        breakOutInferred: !!resolved.breakOutInferred,
        breakInInferred: !!resolved.breakInInferred,
        // "biometric" = recovered by Flash Fill, "manual" = typed by HR.
        filledSource: resolved.filledSource || null,
        blank: !!resolved.blank,
        scans: times.length,
        rendered: day ? day.renderedMinutes : 0,
        late: day ? day.tardinessMinutes : 0,
        training: trainingDays.get(key)?.get(dateKey) || null,
      };
    };

    // A day with no scan that is nonetheless accounted for — a training, a
    // holiday, a suspension — still deserves a hover card, because the
    // explanation is the whole point of hovering it.
    const recordExplainedDay = (key, dateKey, { training = null, special = null } = {}) => {
      if (!detail.has(key)) detail.set(key, {});
      detail.get(key)[dateKey] = {
        in: null,
        breakOut: null,
        breakIn: null,
        out: null,
        scans: 0,
        rendered: 0,
        late: 0,
        training,
        specialType: special?.type || null,
        specialLabel: special?.label || null,
      };
    };

    for (const dateKey of dayKeys) {
      const dow = dayjs.tz(dateKey, LOCAL_TZ).day();
      const isWorkingDay = workingDays.has(dow);
      const bucket = {
        date: dateKey,
        isWorkingDay,
        present: 0,
        complete: 0,
        incomplete: 0,
        late: 0,
        // Late AND otherwise complete. `late` alone overlaps `incomplete` — a
        // record can be both — so a panel slicing the day by `late` double-counts
        // those employees. This is the disjoint figure.
        lateComplete: 0,
        absent: 0,
        training: 0,
        // Nobody was required to report, so these are not absences.
        holiday: 0,
        suspension: 0,
        totalLateMinutes: 0,
        totalRenderedMinutes: 0,
      };
      const special = isWorkingDay ? specialDays.get(dateKey) || null : null;
      if (special) {
        bucket.specialType = special.type;
        bucket.specialLabel = special.label;
      }

      for (const emp of trackedEmployees) {
        const key = String(emp._id);
        const times = punches.get(key)?.get(dateKey) || [];
        const resolution = resolutionsByEmp.get(key)?.get(dateKey) || null;
        // A fill can complete a day that has no raw scan at all, so the
        // "nothing here" branch below has to know about it.
        const resolutionHasTimes =
          !!resolution &&
          !resolution.blank &&
          !!(resolution.timeIn || resolution.breakOut || resolution.breakIn || resolution.timeOut);
        if (!grid.has(key)) grid.set(key, {});

        if (!isWorkingDay) {
          // A rest day is not an absence and must not be counted as one.
          grid.get(key)[dateKey] = times.length ? "restDayWorked" : "restDay";
          if (times.length) {
            bucket.present += 1;
            // Rest-day work is not run through computeDay — the day's required
            // hours don't apply — but the scans themselves are still worth
            // showing on hover.
            recordDetail(key, dateKey, resolvePunches(times), times, null);
          }
          continue;
        }

        if (!times.length && !resolutionHasTimes) {
          // A recorded training accounts for the missing scans, so the day is
          // reported as training rather than counted against the absent tally.
          // Attendance rates read against "no record" would otherwise punish a
          // whole cohort for attending a training the office sent them to.
          const trainingName = trainingDays.get(key)?.get(dateKey);
          if (trainingName) {
            bucket.training += 1;
            grid.get(key)[dateKey] = "training";
            recordExplainedDay(key, dateKey, { training: trainingName, special });
            continue;
          }
          // A holiday or a suspension of work is the same kind of statement: no
          // one was required to report, so a missing scan is not an absence.
          if (special) {
            bucket[special.type] += 1;
            grid.get(key)[dateKey] = special.type;
            recordExplainedDay(key, dateKey, { special });
            continue;
          }
          bucket.absent += 1;
          grid.get(key)[dateKey] = "absent";
          continue;
        }

        // Same computation the payroll engine performs, so "late" here and
        // "late" on the payroll register are the same judgement — with the
        // saved Flash Fill / manual corrections and the generated DTR form's
        // lunch auto-fill applied first, so the heatmap, View Daily Time Record
        // and the printed form agree on which days still need fixing.
        const withFills = applyResolution(resolvePunches(times), resolution, dateKey);
        if (withFills.blank) {
          // HR deliberately cleared this day for the employee to hand-write.
          // It carries no times, so it stays "no record" — which is what payroll
          // deducts for too — unless the day was a holiday or a suspension, in
          // which case that is the better explanation.
          if (special) {
            bucket[special.type] += 1;
            grid.get(key)[dateKey] = special.type;
          } else {
            bucket.absent += 1;
            grid.get(key)[dateKey] = "absent";
          }
          recordDetail(key, dateKey, { blank: true }, [], null, special);
          continue;
        }
        const resolved = applyLunchAutoFill(withFills, dateKey, tk);
        const day = computeDay(resolved, tk);
        recordDetail(key, dateKey, resolved, times, day, special);
        bucket.present += 1;
        bucket.totalRenderedMinutes += day.renderedMinutes;

        const isLate = day.tardinessMinutes > 0;
        if (isLate) {
          bucket.late += 1;
          bucket.totalLateMinutes += day.tardinessMinutes;
        }
        if (day.incomplete) bucket.incomplete += 1;
        else {
          bucket.complete += 1;
          if (isLate) bucket.lateComplete += 1;
        }

        // The heatmap shows the single most important thing about the day, so
        // an incomplete record outranks lateness — it is the one that blocks
        // payroll until somebody fixes it.
        grid.get(key)[dateKey] = day.incomplete
          ? "incomplete"
          : isLate
            ? "late"
            : "present";
      }

      days.push(bucket);
    }

    const workingDayCount = days.filter((d) => d.isWorkingDay).length;
    const daysWithData = days.filter((d) => d.present > 0).length;

    // Period totals, counted per employee-day across working days only.
    const totals = days.reduce(
      (acc, d) => {
        if (!d.isWorkingDay) return acc;
        acc.present += d.present;
        acc.late += d.late;
        acc.lateComplete += d.lateComplete || 0;
        acc.absent += d.absent;
        acc.incomplete += d.incomplete;
        acc.complete += d.complete;
        acc.training += d.training || 0;
        acc.holiday += d.holiday || 0;
        acc.suspension += d.suspension || 0;
        return acc;
      },
      {
        present: 0,
        late: 0,
        lateComplete: 0,
        absent: 0,
        incomplete: 0,
        complete: 0,
        training: 0,
        holiday: 0,
        suspension: 0,
      }
    );
    const expected = trackedEmployees.length * workingDayCount;
    totals.expected = expected;
    totals.presentRate = expected
      ? Number(((totals.present / expected) * 100).toFixed(1))
      : 0;

    // The latest working day that actually has scans — what an "as of" figure
    // should describe. A cut-off usually extends past the last import.
    const latestWithData = [...days].reverse().find((d) => d.isWorkingDay && d.present > 0);

    const payload = {
        cutoff: {
          start: cutoff.start.toISOString(),
          end: cutoff.end.toISOString(),
          label: cutoff.label,
          source: cutoff.source,
          isOverride: cutoff.source === "override",
        },
        days,
        latestDate: latestWithData?.date || null,
        latest: latestWithData || null,
        employees: trackedEmployees.map((e) => ({
          employeeId: String(e._id),
          empId: e.empId || e.empNo || "",
          name: e.name || "",
          empType: e.empType || "",
          division: e.division || "",
          sectionOrUnit: e.sectionOrUnit || "",
          statuses: grid.get(String(e._id)) || {},
          details: detail.get(String(e._id)) || {},
        })),
        totals,
        workingDayCount,
        daysWithData,
        // The active roster, and the part of it the scanner actually covers.
        // Every attendance figure above is counted against the latter.
        totalEmployees: employees.length,
        trackedEmployees: trackedEmployees.length,
        unenrolledEmployees: unenrolledCount,
        // The office-wide holidays and suspensions inside the period, so the UI
        // can label them without re-deriving the calendar.
        specialDays: [...specialDays.entries()]
          .map(([date, s]) => ({ date, type: s.type, label: s.label }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        rules: {
          standardStart: tk.standardStart,
          gracePeriodMinutes: tk.gracePeriodMinutes,
          requiredHoursPerDay: tk.requiredHoursPerDay,
          workingDays: [...workingDays],
        },
        basis:
          "Derived from biometric scans using the configured timekeeping rules, with " +
          "saved Flash Fill / manual corrections applied and holidays, suspensions and " +
          "trainings shown as themselves rather than as absences. Leave and CTO are NOT " +
          "applied here — payroll is the authority on what is paid, so a day with no scan " +
          "and no other explanation is reported as having no record rather than as an " +
          "unpaid absence.",
    };

    summaryCache.set(cacheKey, { expires: Date.now() + SUMMARY_TTL_MS, payload });
    return res.json({ success: true, data: payload, cached: false });
  } catch (error) {
    console.error("getAttendanceSummary error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to build the attendance summary" });
  }
};

export default { getAttendanceSummary };
