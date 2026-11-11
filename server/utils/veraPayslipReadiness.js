/**
 * VERA — payslip readiness check for self-service downloads.
 *
 * Decides whether an employee's payslip for a month can be produced without HR
 * touching it. "Ready" means every input the payroll engine needs is already
 * encoded on the employee's record:
 *
 *   salary      a usable monthly rate on the salary record
 *   deductions  at least one deduction encoded for the employee
 *               (Deductions page, or the legacy list on the salary record)
 *   timeRecords uploaded DTR cut-offs cover the whole month
 *
 * Identity is checked separately (`emailOnRecord`): the address a requester
 * types must already be one of the employee's addresses, because the download
 * code is sent there. It is never reported to the requester, only used to
 * decide whether self-service is offered.
 *
 * This is a rule check, not a model call: it must give the same answer every
 * time and cost nothing, and it never leaves the server.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import DTRData from "../models/DTRData.js";
import EmployeeSalary from "../models/EmployeeSalary.js";
import EmployeeDeduction from "../models/EmployeeDeduction.js";
import { resolveMonthlyRate } from "./payrollEngine.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const LOCAL_TZ = "Asia/Manila";

/** "2026-05" → { start, end } as Dates spanning the whole month in Manila time. */
export function monthCutoff(period) {
  const m = dayjs.tz(`${period}-01`, "YYYY-MM-DD", LOCAL_TZ);
  return {
    start: m.startOf("month").toDate(),
    end: m.endOf("month").toDate(),
    label: m.format("MMMM YYYY"),
    dtrDataId: null,
  };
}

/**
 * The month as the two pay periods the official payslip form prints:
 * 1st–15th and 16th–end of month. `startDate` / `endDate` are local YYYY-MM-DD.
 */
export function halfMonthCutoffs(period) {
  const m = dayjs.tz(`${period}-01`, "YYYY-MM-DD", LOCAL_TZ);
  const mid = m.date(15);
  const second = m.date(16);
  return [
    {
      start: m.startOf("month").toDate(),
      end: mid.endOf("day").toDate(),
      startDate: m.format("YYYY-MM-DD"),
      endDate: mid.format("YYYY-MM-DD"),
      label: `${m.format("MMM")} 1–15, ${m.format("YYYY")}`,
      dtrDataId: null,
    },
    {
      start: second.startOf("day").toDate(),
      end: m.endOf("month").toDate(),
      startDate: second.format("YYYY-MM-DD"),
      endDate: m.endOf("month").format("YYYY-MM-DD"),
      label: `${m.format("MMM")} 16–${m.daysInMonth()}, ${m.format("YYYY")}`,
      dtrDataId: null,
    },
  ];
}

/** Do uploaded DTR cut-offs cover [start, end] without a gap? */
export async function monthHasTimeRecords(period) {
  const { start, end } = monthCutoff(period);
  const records = await DTRData.find({
    "DTR_Cut_Off.start": { $lte: end },
    "DTR_Cut_Off.end": { $gte: start },
  })
    .sort({ "DTR_Cut_Off.start": 1 })
    .lean();
  const s = dayjs(start).tz(LOCAL_TZ).startOf("day");
  const e = dayjs(end).tz(LOCAL_TZ).endOf("day");
  let coveredUntil = null;
  for (const r of records) {
    const rs = dayjs(r.DTR_Cut_Off.start).tz(LOCAL_TZ).startOf("day");
    const re = dayjs(r.DTR_Cut_Off.end).tz(LOCAL_TZ).endOf("day");
    if (coveredUntil === null) {
      if (rs.isAfter(s)) return false;
      coveredUntil = re;
    } else {
      if (rs.isAfter(coveredUntil.add(1, "day"))) return false;
      if (re.isAfter(coveredUntil)) coveredUntil = re;
    }
    if (!coveredUntil.isBefore(e)) return true;
  }
  return false;
}

export const emailOnRecord = (employee, email) => {
  const want = String(email || "").trim().toLowerCase();
  if (!want) return false;
  const known = [employee?.email, ...(employee?.emails || [])]
    .filter(Boolean)
    .map((x) => String(x).trim().toLowerCase());
  return known.includes(want);
};

/**
 * @returns {Promise<{ ready: boolean, checks: Array<{key,label,ok,fix}>, missing: string[] }>}
 *   `missing` holds the HR-facing instruction for every failed check.
 */
export async function checkPayslipReadiness(employee, period, { timeRecordsCovered } = {}) {
  // Coverage is per month, not per employee — a report over many employees
  // passes it in instead of re-querying it for each one.
  const [salary, deductionCount, covered] = await Promise.all([
    EmployeeSalary.findOne({ employeeId: employee._id }).lean(),
    EmployeeDeduction.countDocuments({ employeeId: employee._id, active: { $ne: false } }),
    typeof timeRecordsCovered === "boolean" ? timeRecordsCovered : monthHasTimeRecords(period),
  ]);

  const legacyDeductions = (salary?.deductions || []).filter((d) => d && d.name).length;
  const checks = [
    {
      key: "salary",
      label: "Salary rate encoded",
      ok: !!resolveMonthlyRate(salary),
      fix: "Encode the monthly rate in Salary Information",
    },
    {
      key: "deductions",
      label: "Deductions encoded",
      ok: deductionCount + legacyDeductions > 0,
      fix: "Encode the employee's deductions (Settings › Deductions)",
    },
    {
      key: "timeRecords",
      label: `Time records for ${monthCutoff(period).label}`,
      ok: covered,
      fix: `Upload the biometric DTR cut-offs covering all of ${monthCutoff(period).label}`,
    },
  ];
  return {
    ready: checks.every((c) => c.ok),
    checks,
    missing: checks.filter((c) => !c.ok).map((c) => c.fix),
  };
}
