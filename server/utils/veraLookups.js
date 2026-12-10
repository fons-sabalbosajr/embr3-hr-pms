/*!
 * DTRMS lookups for VERA · plugin v1.4.0
 * Copied into embr3-hr-pms by integrations/vera-plugin/install.mjs (VERA repo). Edit it there.
 *
 * The read-only figures the central VERA may ask DTRMS for (POST /api/vera-plugin/lookup, signed by VERA;
 * see server/vera-plugin/veraLookup.cjs). Each one runs only when both sides allow it:
 *   - VERA's clearance for the user: "counts" (EMB employees: numbers, no names) or "records" (VERA's
 *     sensitive-data users, e.g. developers);
 *   - the user's own DTRMS permissions, checked here exactly as DTRMS's routes check them
 *     (requirePermissions: developers and admin bypass, co-admins by their flags).
 *
 *   attendance-summary  counts   canViewDTR | canProcessDTR | canViewEmployees | canViewPayroll (as GET /api/attendance/summary)
 *   employee-attendance records  canViewDTR | canProcessDTR
 *   leave-credits       records  canViewPayroll (credits, on the salary record) | canViewDTR (leaves filed); each part needs its own
 *   employee-summary    records  canViewEmployees
 *
 * Attendance comes from the same computation as the dashboard (attendanceSummaryController →
 * payrollEngine.computeDay), so VERA reports what DTRMS shows. Nothing here writes, and no email,
 * contact detail, biometric number or pay figure is returned.
 */
import Employee from "../models/Employee.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import LeaveOffset from "../models/LeaveOffset.js";
import { getAttendanceSummary } from "../controllers/attendanceSummaryController.js";
import { hasAdminBypass } from "./permissions.js";
import veraLookup from "../vera-plugin/veraLookup.cjs";

const { LookupError } = veraLookup;

/** DTRMS's own rule (middleware/permissionMiddleware.js requirePermissions, any: true). */
export const canAny = (user, perms) =>
  !!user && (user.userType === "developer" || hasAdminBypass(user) || perms.some((p) => Boolean(user[p])));

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SMALL = 3; // counts-level groups under this size are shown as "fewer than 3"

/** The dashboard's summary for a cut-off (default: the one DTRMS is showing), through its own controller. */
async function attendance(args = {}) {
  const query = {};
  if (args.startDate || args.endDate) {
    if (!DATE.test(String(args.startDate || "")) || !DATE.test(String(args.endDate || ""))) {
      throw new LookupError("startDate and endDate must both be YYYY-MM-DD");
    }
    query.startDate = args.startDate;
    query.endDate = args.endDate;
  }
  let status = 200;
  let body = null;
  const res = {
    status(code) { status = code; return this; },
    json(b) { body = b; return this; },
  };
  await getAttendanceSummary({ query }, res);
  if (status !== 200 || !body?.success) throw new LookupError(body?.message || "the attendance summary isn't available", status === 200 ? 400 : status);
  return body.data;
}

// The cut-off's days in Manila (its start is Manila midnight, the day before in UTC).
const cutoffOf = (d) => (d?.cutoff
  ? { start: ymd(d.cutoff.start), end: ymd(d.cutoff.end), label: d.cutoff.label || "", preview: !!d.cutoff.isOverride }
  : null);

/** One employee from a name or an employee ID; several matches come back as a list to choose from. */
async function findEmployee(text) {
  const q = String(text || "").trim().slice(0, 80);
  if (q.length < 2) throw new LookupError("give the employee's name or employee ID");
  const digits = q.replace(/\D/g, "");
  let filter;
  if (/^[\d\s-]+$/.test(q) && digits.length >= 2) {
    const rx = new RegExp(`^\\D*${digits.split("").join("\\D*")}\\D*$`);
    filter = { $or: [{ empId: rx }, { alternateEmpIds: rx }] };
  } else {
    // Names are stored as "DELA CRUZ, JUAN A." or "Juan A. Dela Cruz": every word must appear, in any order.
    const words = q.split(/[\s,.]+/).filter((w) => w.length >= 2).slice(0, 5);
    if (!words.length) throw new LookupError("give the employee's name or employee ID");
    filter = { $and: words.map((w) => ({ name: new RegExp(escapeRe(w), "i") })) };
  }
  const rows = await Employee.find(filter)
    .select("empId name empType position designation division sectionOrUnit isResigned")
    .sort({ isResigned: 1, name: 1 })
    .limit(8)
    .lean();
  if (!rows.length) return { notFound: `No employee matches "${q}".` };
  if (rows.length > 1) {
    return {
      choose: `${rows.length >= 8 ? "8 or more" : rows.length} employees match "${q}". Ask which one.`,
      matches: rows.map((e) => ({ name: e.name, empId: e.empId || "", division: e.division || "", position: e.position || "", resigned: !!e.isResigned })),
    };
  }
  return { employee: rows[0] };
}

const who = (e) => ({ name: e.name, empId: e.empId || "", division: e.division || "", position: e.position || "", empType: e.empType || "", resigned: !!e.isResigned });

/** Mon–Fri days from a leave's first to last date (half a day for a half-day filing). */
function weekdays(from, to, half) {
  const a = new Date(from);
  const b = new Date(to || from);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return 0;
  let n = 0;
  for (let d = new Date(a); d <= b && n < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    // Stored at Manila midnight (16:00 UTC the day before): read the day in Manila.
    const day = new Date(d.getTime() + 8 * 3600000).getUTCDay();
    if (day !== 0 && day !== 6) n += 1;
  }
  return half ? Math.min(n, 0.5) : n;
}
const ymd = (d) => (d ? new Date(new Date(d).getTime() + 8 * 3600000).toISOString().slice(0, 10) : "");

export const dtrmsLookups = {
  /** The office's attendance for a cut-off: totals, per day and per division. Numbers only. */
  "attendance-summary": {
    level: "counts",
    allow: (u) => canAny(u, ["canViewDTR", "canProcessDTR", "canViewEmployees", "canViewPayroll"]),
    run: async (args, { level }) => {
      const d = await attendance(args);
      if (!d.cutoff) return { note: d.basis };
      const divisions = new Map();
      for (const e of d.employees || []) {
        const key = e.division || "(no division)";
        if (args.division && !key.toLowerCase().includes(String(args.division).toLowerCase())) continue;
        const g = divisions.get(key) || { division: key, employees: 0, lateDays: 0, absentDays: 0, incompleteDays: 0, employeesLate: 0, employeesAbsent: 0 };
        const st = Object.values(e.statuses || {});
        g.employees += 1;
        const late = st.filter((s) => s === "late").length;
        const absent = st.filter((s) => s === "absent").length;
        g.lateDays += late;
        g.absentDays += absent;
        g.incompleteDays += st.filter((s) => s === "incomplete").length;
        if (late) g.employeesLate += 1;
        if (absent) g.employeesAbsent += 1;
        divisions.set(key, g);
      }
      // Counts only: a small group could point at one person.
      const hide = (n) => (level === "counts" && n > 0 && n < SMALL ? `fewer than ${SMALL}` : n);
      const byDivision = [...divisions.values()].map((g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === "number" ? hide(v) : v])));
      return {
        cutoff: cutoffOf(d),
        latestDayWithScans: d.latestDate || null,
        workingDays: d.workingDayCount,
        daysWithScans: d.daysWithData,
        employees: { active: d.totalEmployees, coveredByScanner: d.trackedEmployees, notEnrolled: d.unenrolledEmployees },
        totals: d.totals,
        days: (d.days || []).filter((x) => x.isWorkingDay).map((x) => ({ date: x.date, present: x.present, late: x.late, noRecord: x.absent, incomplete: x.incomplete, training: x.training || 0, holiday: x.holiday || 0, suspension: x.suspension || 0 })),
        byDivision,
        specialDays: d.specialDays,
        rules: d.rules,
        basis: d.basis,
      };
    },
  },

  /** One employee's days in a cut-off: status per day, times, late minutes, and the leaves filed for it. */
  "employee-attendance": {
    level: "records",
    allow: (u) => canAny(u, ["canViewDTR", "canProcessDTR"]),
    run: async (args) => {
      const f = await findEmployee(args.employee);
      if (!f.employee) return f;
      const d = await attendance(args);
      if (!d.cutoff) return { employee: who(f.employee), note: d.basis };
      const row = (d.employees || []).find((e) => String(e.employeeId) === String(f.employee._id));
      const cutoff = cutoffOf(d);
      const leaves = await LeaveOffset.find({
        employeeId: f.employee._id,
        status: { $in: ["Approved", "Pending"] },
        date: { $lte: new Date(`${cutoff.end}T23:59:59+08:00`) },
        $or: [{ endDate: { $gte: new Date(`${cutoff.start}T00:00:00+08:00`) } }, { endDate: null, date: { $gte: new Date(`${cutoff.start}T00:00:00+08:00`) } }],
      }).select("kind leaveType date endDate halfDay withPay status").sort({ date: 1 }).limit(40).lean();
      const leaveList = leaves.map((l) => ({ kind: l.kind, type: l.leaveType, from: ymd(l.date), to: ymd(l.endDate || l.date), halfDay: !!l.halfDay, withPay: l.withPay !== false, status: l.status }));
      if (!row) {
        return { employee: who(f.employee), cutoff, note: "This employee isn't covered by the biometric scanner in this period (no scans in the last 6 months), so DTRMS has no attendance for them here.", leaves: leaveList };
      }
      const counts = {};
      for (const s of Object.values(row.statuses || {})) counts[s] = (counts[s] || 0) + 1;
      const days = Object.keys(row.statuses || {}).sort().map((date) => {
        const x = row.details?.[date] || {};
        return { date, status: row.statuses[date], in: x.in || null, out: x.out || null, lateMinutes: x.late || 0, ...(x.training ? { training: x.training } : {}), ...(x.specialLabel ? { day: x.specialLabel } : {}), ...(x.filledSource ? { corrected: x.filledSource } : {}) };
      });
      return {
        employee: who(f.employee),
        cutoff,
        counts,
        lateMinutes: days.reduce((n, x) => n + (x.lateMinutes || 0), 0),
        days,
        leaves: leaveList,
        rules: d.rules,
        basis: `${d.basis} The leaves listed are the ones filed for these dates; payroll applies them.`,
      };
    },
  },

  /** An employee's leave credits (salary record) and the leaves filed this year. */
  "leave-credits": {
    level: "records",
    allow: (u) => canAny(u, ["canViewPayroll", "canViewDTR"]),
    run: async (args, { user }) => {
      const f = await findEmployee(args.employee);
      if (!f.employee) return f;
      const out = { employee: who(f.employee) };
      if (canAny(user, ["canViewPayroll"])) {
        const sal = await EmployeeSalary.findOne({ employeeId: f.employee._id }).select("leaveCredits").lean();
        out.credits = (sal?.leaveCredits || []).map((c) => ({ type: c.type, total: c.total ?? 0, used: c.used ?? 0, remaining: c.remaining ?? 0 }));
        if (!out.credits.length) out.creditsNote = "No leave credits are recorded on this employee's salary record in DTRMS.";
      } else {
        out.creditsNote = "Leave credits need the DTRMS permission to view payroll; this account doesn't have it.";
      }
      if (canAny(user, ["canViewDTR"])) {
        const year = Number(args.year) >= 2000 && Number(args.year) <= 2100 ? Number(args.year) : Number(ymd(new Date()).slice(0, 4));
        const rows = await LeaveOffset.find({
          employeeId: f.employee._id,
          date: { $gte: new Date(`${year}-01-01T00:00:00+08:00`), $lt: new Date(`${year + 1}-01-01T00:00:00+08:00`) },
          status: { $in: ["Approved", "Pending"] },
        }).select("kind leaveType date endDate halfDay withPay status").sort({ date: 1 }).limit(200).lean();
        const byType = {};
        for (const l of rows) {
          const k = `${l.kind === "offset" ? "Offset" : l.leaveType}${l.status === "Pending" ? " (pending)" : ""}`;
          byType[k] = (byType[k] || 0) + weekdays(l.date, l.endDate, l.halfDay);
        }
        out.filed = { year, weekdaysByType: byType, entries: rows.slice(-15).map((l) => ({ kind: l.kind, type: l.leaveType, from: ymd(l.date), to: ymd(l.endDate || l.date), halfDay: !!l.halfDay, withPay: l.withPay !== false, status: l.status })) };
      } else {
        out.filedNote = "The leaves filed need the DTRMS permission to view DTR; this account doesn't have it.";
      }
      return out;
    },
  },

  /** Who an employee is in DTRMS: ID, type, position, division, section, whether resigned. */
  "employee-summary": {
    level: "records",
    allow: (u) => canAny(u, ["canViewEmployees"]),
    run: async (args) => {
      const f = await findEmployee(args.employee);
      if (!f.employee) return f;
      const e = f.employee;
      return { employee: { ...who(e), designation: e.designation || "", sectionOrUnit: e.sectionOrUnit || "" } };
    },
  },
};
