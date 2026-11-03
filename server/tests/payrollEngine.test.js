/**
 * EXCEL-TO-SYSTEM VERIFICATION
 * ============================
 * Every expectation below is a value taken directly from
 * `feature/payroll computation.xlsx`. If the engine drifts from the workbook's
 * business rules, these tests fail.
 *
 * Sheets covered: DTR, SUMMARY, PREMIUM, Fund 101 / ERF.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import {
  computeDay,
  computeEmployeePayroll,
  computeSalaryEquivalence,
  computePremiumAccrual,
  resolveTimekeepingSettings,
  applyPayrollOverrides,
} from "../utils/payrollEngine.js";
import { resolvePayrollSettings, normalizeDayStatus } from "../utils/payrollSettings.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Asia/Manila";

// Workbook standards: 7:00-19:00 creditable window, 12:00-13:00 lunch, 10-hour day.
const tk = resolveTimekeepingSettings({
  timekeeping: {
    requiredHoursPerDay: 10,
    flexiWindowStart: "07:00",
    flexiWindowEnd: "19:00",
    lunchStart: "12:00",
    lunchEnd: "13:00",
    standardStart: "07:00",
    workingDays: [1, 2, 3, 4, 5],
    workingDaysPerMonth: 17,
    cutoffType: "semi-monthly",
    incompletePunchAsAbsent: true,
  },
});

const pr = resolvePayrollSettings({
  payroll: {
    salaryComputationMethod: "fixed-cutoff",
    taxEnabled: true,
    taxRatePercent: 3,
    taxBase: "net-after-attendance",
  },
});

/** Build a punch Date at a local "H:mm" time on `dateKey`. */
const at = (dateKey, hm) =>
  hm ? dayjs.tz(`${dateKey} ${hm}`, "YYYY-MM-DD H:mm", TZ).toDate() : null;

const punches = (dateKey, tIn, bOut, bIn, tOut) => ({
  timeIn: at(dateKey, tIn),
  breakOut: at(dateKey, bOut),
  breakIn: at(dateKey, bIn),
  timeOut: at(dateKey, tOut),
});

// ───────────────────────────────────────────────────────────────────────────────
// 1. DTR sheet — Hours Rendered (F) and Deduction minutes (G)
// ───────────────────────────────────────────────────────────────────────────────
describe("DTR sheet: rendered hours and deduction minutes", () => {
  // Rows 3-9 of the workbook's DTR sheet, with its own cached results.
  const cases = [
    { date: "2026-06-01", in: "7:30", bo: "12:00", bi: "13:00", out: "18:30", rendered: 600, deduction: 0 },
    { date: "2026-06-02", in: "8:30", bo: "12:00", bi: "13:00", out: "19:00", rendered: 570, deduction: 30 },
    { date: "2026-06-03", in: "7:30", bo: "12:00", bi: "13:00", out: "18:16", rendered: 586, deduction: 14 },
    { date: "2026-06-04", in: "7:30", bo: "12:00", bi: "13:00", out: "19:00", rendered: 630, deduction: 0 },
    { date: "2026-06-08", in: "7:30", bo: "12:00", bi: "13:00", out: "18:03", rendered: 573, deduction: 27 },
    { date: "2026-06-09", in: "7:30", bo: "12:00", bi: "13:00", out: "17:56", rendered: 566, deduction: 34 },
    { date: "2026-06-10", in: "9:20", bo: "12:00", bi: "13:00", out: "16:23", rendered: 363, deduction: 237 },
  ];

  test.each(cases)(
    "$date  in $in out $out -> rendered $rendered min, deduction $deduction min",
    ({ date, in: i, bo, bi, out, rendered, deduction }) => {
      const d = computeDay(punches(date, i, bo, bi, out), tk);
      expect(d.renderedMinutes).toBe(rendered);
      expect(d.deductionMinutes).toBe(deduction);
    }
  );

  test("the workbook's total deduction for the sample cut-off is 342 minutes", () => {
    const total = cases.reduce(
      (s, c) => s + computeDay(punches(c.date, c.in, c.bo, c.bi, c.out), tk).deductionMinutes,
      0
    );
    // DTR!G12 = SUM(G3:G11) = 342, with the ABSENT and HOLIDAY rows contributing 0.
    expect(total).toBe(342);
  });

  test("an early arrival earns no credit before the 7:00 window", () => {
    const d = computeDay(punches("2026-06-04", "6:00", "12:00", "13:00", "19:00"), tk);
    // Credit starts at the 07:00 window, not the 06:00 punch: 300 + 360 = 660.
    expect(d.renderedMinutes).toBe(660);
    expect(d.deductionMinutes).toBe(0);
    // Arriving even earlier changes nothing.
    expect(computeDay(punches("2026-06-04", "5:00", "12:00", "13:00", "19:00"), tk).renderedMinutes).toBe(660);
  });

  test("a late departure earns no credit after the 19:00 window", () => {
    const d = computeDay(punches("2026-06-04", "7:30", "12:00", "13:00", "21:00"), tk);
    expect(d.renderedMinutes).toBe(630);
  });

  test("no punches at all is a full-day (600 min) deduction", () => {
    const d = computeDay(punches("2026-06-11", null, null, null, null), tk);
    expect(d.renderedMinutes).toBe(0);
    expect(d.deductionMinutes).toBe(600);
  });

  test("a missing time-out is an incomplete day -> full-day deduction (DTR!G3 rule)", () => {
    const d = computeDay(punches("2026-06-11", "7:30", "12:00", "13:00", null), tk);
    expect(d.incomplete).toBe(true);
    expect(d.deductionMinutes).toBe(600);
  });

  test("a missing time-in is an incomplete day -> full-day deduction", () => {
    const d = computeDay(punches("2026-06-11", null, "12:00", "13:00", "18:30"), tk);
    expect(d.incomplete).toBe(true);
    expect(d.deductionMinutes).toBe(600);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 2. DTR day markers (workbook DTR!B: ABSENT / HOLIDAY / RSO / CTO)
// ───────────────────────────────────────────────────────────────────────────────
describe("DTR day markers", () => {
  test.each([
    ["ABSENT", "absent"],
    ["Holiday", "holiday"],
    ["RSO", "rso"],
    ["CTO", "cto"],
    ["Offset", "cto"],
    ["RSO No. 2026-114", "rso"],
    ["Wellness (COS)", "wellness"],
    ["", null],
    ["something else", null],
  ])('normalizes "%s" to %s', (raw, token) => {
    expect(normalizeDayStatus(raw)).toBe(token);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 3. SUMMARY sheet — the full money pipeline
// ───────────────────────────────────────────────────────────────────────────────
/**
 * Build a payroll run for one employee over a semi-monthly cut-off.
 * `lateShortfall` injects the workbook's "Late in minutes" by shortening one
 * day's time-out; `absentDates` marks whole absent days.
 */
function runPayroll({
  monthlySalary,
  workingDaysPerMonth,
  start = "2026-06-01",
  end = "2026-06-15",
  lateMinutesOnFirstDay = 0,
  absentDates = [],
  statusByDate = new Map(),
  specialByDate = new Map(),
  deductionRules = [],
  premiumAmount = 0,
  overrides = [],
  rules = pr,
  taxExempt = false,
}) {
  const settings = resolveTimekeepingSettings({
    timekeeping: { ...tk, workingDaysPerMonth },
  });

  const punchesByDate = new Map();
  let first = true;
  for (let d = dayjs.tz(start, TZ); !d.isAfter(dayjs.tz(end, TZ)); d = d.add(1, "day")) {
    const key = d.format("YYYY-MM-DD");
    if (![1, 2, 3, 4, 5].includes(d.day())) continue; // rest day
    if (absentDates.includes(key)) continue; // no record at all
    if (statusByDate.has(key)) continue; // marked day, no punches needed
    if (specialByDate.has(key)) continue; // holiday / suspension — nobody reports
    // A full 10-hour day is 07:30-12:00 + 13:00-18:30.
    const out = first && lateMinutesOnFirstDay
      ? dayjs.tz(`${key} 18:30`, "YYYY-MM-DD H:mm", TZ).subtract(lateMinutesOnFirstDay, "minute").format("H:mm")
      : "18:30";
    punchesByDate.set(key, punches(key, "7:30", "12:00", "13:00", out));
    first = false;
  }

  return computeEmployeePayroll({
    employee: { _id: "e1", empId: "1", name: "Test, Employee", position: "Tester" },
    punchesByDate,
    salary: { salaryType: "Contract of Service", ratePerMonth: monthlySalary, taxExempt },
    specialByDate,
    statusByDate,
    tk: settings,
    pr: rules,
    cutoff: { start: dayjs.tz(start, TZ).toDate(), end: dayjs.tz(end, TZ).endOf("day").toDate() },
    deductionRules,
    premiumAmount,
    overrides,
  });
}

describe("SUMMARY sheet: cut-off salary, late, absence, tax, net", () => {
  test("Catua — 24,304.00 / 17 working days / 51 late minutes (SUMMARY row 3)", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 17,
      lateMinutesOnFirstDay: 51,
    });
    // SUMMARY!D3 = C3/2
    expect(r.baseSalary).toBe(12152);
    // SUMMARY!F3
    expect(r.lateMinutes).toBe(51);
    // SUMMARY!G3 = C3/10/60/E3*F3 = 121.52
    expect(r.lateDeduction).toBe(121.52);
    // SUMMARY!H3 = C3/E3*0 = 0
    expect(r.absenceDeduction).toBe(0);
    // SUMMARY!J3 = D3-(G3+H3) = 12,030.48
    expect(r.netBeforeStatutory).toBe(12030.48);
    // SUMMARY!K3 = J3*0.03 = 360.91
    expect(r.taxAmount).toBe(360.91);
    // SUMMARY!L3 = J3-K3 = 11,669.57
    expect(r.netPay).toBe(11669.57);
  });

  test("Sabalbosa — 45,000.00 / 18 working days / 85 late minutes (SUMMARY row 7)", () => {
    const r = runPayroll({
      monthlySalary: 45000,
      workingDaysPerMonth: 18,
      lateMinutesOnFirstDay: 85,
    });
    expect(r.baseSalary).toBe(22500); // D7
    expect(r.lateDeduction).toBe(354.17); // G7 = 45000/10/60/18*85
    expect(r.netBeforeStatutory).toBe(22145.83); // J7
    // Rows 4-8 of the workbook store net-after-tax in the K column; the rule is
    // still tax = 3% of J, so net-after-tax = 21,481.46 (workbook K7).
    expect(r.taxAmount).toBe(664.37);
    expect(r.netPay).toBe(21481.46);
  });

  test.each([
    [4, 16.67], // SUMMARY row 11
    [8, 33.33], // SUMMARY row 12
    [35, 145.83], // SUMMARY row 13
    [38, 158.33], // SUMMARY row 14
  ])(
    "late deduction for 45,000 / 18 days / %i minutes = %f",
    (minutes, expected) => {
      const r = runPayroll({
        monthlySalary: 45000,
        workingDaysPerMonth: 18,
        lateMinutesOnFirstDay: minutes,
      });
      expect(r.lateMinutes).toBe(minutes);
      expect(r.lateDeduction).toBe(expected);
    }
  );

  test("Patdu — 3 absent days on 24,304 / 18 working days (SUMMARY row 6)", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      absentDates: ["2026-06-01", "2026-06-02", "2026-06-03"],
    });
    expect(r.absentDays).toBe(3);
    // SUMMARY!H6 = C6/E6*3 = 4,050.67
    expect(r.absenceDeduction).toBe(4050.67);
    expect(r.lateDeduction).toBe(0);
    // SUMMARY!J6 = 12,152.00 - 4,050.67 = 8,101.33
    expect(r.netBeforeStatutory).toBe(8101.33);
    // Workbook K6 stores net-after-tax 7,858.29 -> tax = 243.04
    expect(r.taxAmount).toBe(243.04);
    expect(r.netPay).toBe(7858.29);
  });

  test("a clean cut-off has zero deductions (SUMMARY rows 4, 5, 8)", () => {
    const r = runPayroll({ monthlySalary: 24500, workingDaysPerMonth: 18 });
    expect(r.lateMinutes).toBe(0);
    expect(r.lateDeduction).toBe(0);
    expect(r.absenceDeduction).toBe(0);
    expect(r.baseSalary).toBe(12250); // D4
    expect(r.netBeforeStatutory).toBe(12250); // J4
    expect(r.taxAmount).toBe(367.5);
    expect(r.netPay).toBe(11882.5); // workbook K4
  });

  test("cut-off salary is a fixed half-month, independent of working days in the range", () => {
    // The same monthly rate over two cut-offs with different working-day counts
    // must both pay monthly/2 (workbook SUMMARY!D).
    const a = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, start: "2026-06-01", end: "2026-06-15" });
    const b = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, start: "2026-06-16", end: "2026-06-30" });
    expect(a.baseSalary).toBe(12152);
    expect(b.baseSalary).toBe(12152);
  });

  test("a full-month range pays the full monthly rate", () => {
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, start: "2026-06-01", end: "2026-06-30" });
    expect(r.baseSalary).toBe(24304);
  });

  test("the rate ladder derives from the CONFIGURED daily hours, not a literal 8", () => {
    // This is the contract the payslip screens share (see
    // front-end/src/hooks/usePayrollRules.js): daily = monthly / workingDays,
    // hourly = daily / requiredHoursPerDay, per-minute = hourly / 60.
    // A hard-coded 8-hour divisor overstates every late deduction by 25% on the
    // compressed 10-hour schedule these rules target.
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 17 });
    expect(r.workingDaysPerMonth).toBe(17);
    expect(r.dailyRate).toBe(1429.65); // 24,304 / 17
    expect(r.hourlyRate).toBe(142.96); // ... / 10 required hours
    expect(r.minuteRate).toBeCloseTo(24304 / 17 / 10 / 60, 4);
    // An 8-hour divisor would give ~178.71/hr — materially different.
    expect(r.hourlyRate).not.toBeCloseTo(24304 / 17 / 8, 2);
  });

  test("the proportional-days method scales pay by working days instead", () => {
    const rules = resolvePayrollSettings({
      payroll: { salaryComputationMethod: "proportional-days", taxRatePercent: 3 },
    });
    const r = runPayroll({ monthlySalary: 22000, workingDaysPerMonth: 22, rules });
    // June 1-15 2026 holds 11 weekdays -> 22000/22 * 11 = 11,000.
    expect(r.numWorkingDays + r.paidExcusedDays).toBe(11);
    expect(r.baseSalary).toBe(11000);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 4. Attendance statuses (SUMMARY "In consideration" table)
// ───────────────────────────────────────────────────────────────────────────────
describe("attendance status pay treatment", () => {
  const withStatus = (token) => {
    const statusByDate = new Map([["2026-06-01", token]]);
    return runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, statusByDate });
  };

  test.each([
    ["Holiday", "holidayDays"],
    ["RSO", "rsoDays"],
    ["CTO", "ctoDays"],
  ])("%s is with pay and credits a full day", (marker, counter) => {
    const r = withStatus(marker);
    expect(r[counter]).toBe(1);
    expect(r.absenceDeduction).toBe(0);
    expect(r.lateDeduction).toBe(0);
    expect(r.baseSalary).toBe(12152);
    expect(r.netBeforeStatutory).toBe(12152);
  });

  test("ABSENT is without pay and deducts a full day", () => {
    const r = withStatus("ABSENT");
    expect(r.absentDays).toBe(1);
    // 24304 / 18 = 1,350.22
    expect(r.absenceDeduction).toBe(1350.22);
    expect(r.netBeforeStatutory).toBe(12152 - 1350.22);
  });

  test("a paid marker can be made unpaid from Payroll Settings", () => {
    const rules = resolvePayrollSettings({
      payroll: { taxRatePercent: 3, dayStatusHandling: { cto: "unpaid" } },
    });
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      statusByDate: new Map([["2026-06-01", "CTO"]]),
      rules,
    });
    expect(r.absentDays).toBe(1);
    expect(r.absenceDeduction).toBe(1350.22);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 5. Tax rules
// ───────────────────────────────────────────────────────────────────────────────
describe("tax rules", () => {
  test("tax is applied to the net after attendance deductions (SUMMARY!K)", () => {
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 17, lateMinutesOnFirstDay: 51 });
    expect(r.taxableIncome).toBe(12030.48);
    expect(r.taxAmount).toBe(360.91);
  });

  test('taxBase "gross" applies the rate to the full cut-off salary instead', () => {
    const rules = resolvePayrollSettings({ payroll: { taxRatePercent: 3, taxBase: "gross" } });
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 17,
      lateMinutesOnFirstDay: 51,
      rules,
    });
    expect(r.taxableIncome).toBe(12152);
    expect(r.taxAmount).toBe(364.56);
  });

  test("an employee with an exemption certificate is not taxed", () => {
    const r = runPayroll({ monthlySalary: 19118, workingDaysPerMonth: 18, taxExempt: true });
    expect(r.taxExempt).toBe(true);
    expect(r.taxAmount).toBe(0);
    expect(r.taxExemptReason).toMatch(/certificate/i);
  });

  test("the 250k annual threshold only applies when explicitly enabled", () => {
    const off = runPayroll({ monthlySalary: 19118, workingDaysPerMonth: 18 });
    expect(off.taxAmount).toBeGreaterThan(0); // workbook behaviour: still taxed

    const rules = resolvePayrollSettings({
      payroll: { taxRatePercent: 3, taxExemptAnnualBelow: 250000 },
    });
    const on = runPayroll({ monthlySalary: 19118, workingDaysPerMonth: 18, rules });
    expect(on.annualRate).toBe(229416); // 19,118 x 12 (ERF row 2)
    expect(on.taxExempt).toBe(true);
    expect(on.taxAmount).toBe(0);
  });

  test("tax can be disabled entirely", () => {
    const rules = resolvePayrollSettings({ payroll: { taxEnabled: false } });
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, rules });
    expect(r.taxAmount).toBe(0);
    expect(r.taxRatePercent).toBe(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 6. Other deductions / net pay
// ───────────────────────────────────────────────────────────────────────────────
describe("configured deductions", () => {
  test("zero configured deductions leaves net = base - attendance - tax", () => {
    const r = runPayroll({ monthlySalary: 24500, workingDaysPerMonth: 18 });
    expect(r.otherDeductions).toBe(0);
    expect(r.netPay).toBe(11882.5);
  });

  test("multiple deductions all reduce net pay (SUMMARY!L hand-typed constants)", () => {
    const r = runPayroll({
      monthlySalary: 21996,
      workingDaysPerMonth: 18,
      deductionRules: [
        { name: "SSS", method: "fixed", amount: 750, source: "employee" },
        { name: "Pag-IBIG", method: "fixed", amount: 200, source: "system" },
      ],
    });
    expect(r.deductions).toHaveLength(2);
    expect(r.otherDeductions).toBe(950);
    // Workbook row 5: net after tax 10,668.06, less the 750 constant = 9,918.06.
    expect(r.baseSalary).toBe(10998);
    expect(r.taxAmount).toBe(329.94);
    expect(r.netPay).toBe(10998 - 329.94 - 950);
  });

  test("a percentage deduction is applied to the cut-off salary", () => {
    const r = runPayroll({
      monthlySalary: 24000,
      workingDaysPerMonth: 18,
      deductionRules: [{ name: "PhilHealth", method: "percentage", percentage: 2.5 }],
    });
    expect(r.baseSalary).toBe(12000);
    expect(r.otherDeductions).toBe(300);
  });

  test("deductions exceeding gross pay raise an explicit exception", () => {
    const r = runPayroll({
      monthlySalary: 20000,
      workingDaysPerMonth: 18,
      deductionRules: [{ name: "Loan", method: "fixed", amount: 50000 }],
    });
    expect(r.netPay).toBeLessThan(0);
    expect(r.exceptions.some((e) => e.code === "NEGATIVE_NET_PAY")).toBe(true);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 7. Missing salary configuration — never a silent zero
// ───────────────────────────────────────────────────────────────────────────────
describe("error handling", () => {
  test("an employee with no encoded rate is disabled with a stated reason", () => {
    const r = computeEmployeePayroll({
      employee: { _id: "e2", empId: "2", name: "Dela Cruz, Juan" },
      punchesByDate: new Map(),
      salary: null,
      tk,
      pr,
      cutoff: {
        start: dayjs.tz("2026-06-01", TZ).toDate(),
        end: dayjs.tz("2026-06-15", TZ).endOf("day").toDate(),
      },
    });
    expect(r.disabled).toBe(true);
    expect(r.netPay).toBeNull();
    expect(r.exceptions[0].code).toBe("MISSING_SALARY_RATE");
    expect(r.exceptions[0].message).toContain("Dela Cruz, Juan");
    expect(r.exceptions[0].message).toContain("Missing payroll salary configuration");
  });

  test("an employee with no DTR at all is flagged, not silently zeroed", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      absentDates: [
        "2026-06-01", "2026-06-02", "2026-06-03", "2026-06-04", "2026-06-05",
        "2026-06-08", "2026-06-09", "2026-06-10", "2026-06-11", "2026-06-12",
        "2026-06-15",
      ],
    });
    expect(r.absentDays).toBe(11);
    expect(r.exceptions.some((e) => e.code === "NO_ATTENDANCE_RECORD")).toBe(true);
  });

  test("a range that is not a whole number of cut-offs is flagged", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      start: "2026-06-01",
      end: "2026-06-08",
    });
    expect(r.exceptions.some((e) => e.code === "CUTOFF_RANGE_NOT_ALIGNED")).toBe(true);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 8. HR overrides
// ───────────────────────────────────────────────────────────────────────────────
describe("HR overrides", () => {
  test("overriding the late deduction keeps the system value and re-derives tax + net", () => {
    const system = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 17,
      lateMinutesOnFirstDay: 51,
    });
    expect(system.lateDeduction).toBe(121.52);

    const overridden = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 17,
      lateMinutesOnFirstDay: 51,
      overrides: [{ field: "lateDeduction", value: 100, reason: "Approved adjustment" }],
    });

    const entry = overridden.overrides.find((o) => o.field === "lateDeduction");
    expect(entry.systemValue).toBe(121.52);
    expect(entry.overrideValue).toBe(100);
    expect(entry.finalValue).toBe(100);
    expect(entry.difference).toBe(-21.52);
    expect(entry.reason).toBe("Approved adjustment");

    // Tax and net pay must be re-derived from the override, not left stale.
    expect(overridden.netBeforeStatutory).toBe(12052);
    expect(overridden.taxAmount).toBe(361.56);
    expect(overridden.netPay).toBe(12052 - 361.56);
    expect(overridden.systemComputed.netPay).toBe(system.netPay);
  });

  test("overriding late MINUTES re-derives the peso deduction from the rate", () => {
    const r = runPayroll({
      monthlySalary: 45000,
      workingDaysPerMonth: 18,
      lateMinutesOnFirstDay: 85,
      overrides: [{ field: "lateMinutes", value: 38, reason: "Corrected from paper DTR" }],
    });
    expect(r.lateMinutes).toBe(38);
    expect(r.lateDeduction).toBe(158.33); // SUMMARY row 14
  });

  test("overriding the working-day divisor re-derives every dependent rate", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 22,
      lateMinutesOnFirstDay: 51,
      overrides: [{ field: "workingDaysPerMonth", value: 17, reason: "Actual June working days" }],
    });
    expect(r.workingDaysPerMonth).toBe(17);
    expect(r.lateDeduction).toBe(121.52); // matches SUMMARY row 3 again
  });

  test("overriding absent days re-derives the absence deduction", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [{ field: "absentDays", value: 3, reason: "Unrecorded absences" }],
    });
    expect(r.absenceDeduction).toBe(4050.67); // SUMMARY row 6
  });

  test("removing every override returns the system result", () => {
    const system = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 17, lateMinutesOnFirstDay: 51 });
    const cleared = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 17,
      lateMinutesOnFirstDay: 51,
      overrides: [],
    });
    expect(cleared.netPay).toBe(system.netPay);
    expect(cleared.hasOverrides).toBe(false);
  });

  test("an unknown or out-of-range override field is rejected by the engine", () => {
    const base = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18 });
    // `grossPay` is derived, never overridable — it stands in for "a plausible
    // field name that is nonetheless not on the list". This used to be `netPay`,
    // which is now a real overridable field in its own right.
    const bogus = applyPayrollOverrides(base, [{ field: "grossPay", value: 999999 }], {});
    expect(bogus).toBe(base); // untouched
    const negative = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [{ field: "lateDeduction", value: -50, reason: "bad" }],
    });
    expect(negative.hasOverrides).toBe(false);
  });

  // ── The final total ────────────────────────────────────────────────────────
  // Unlike every other override, this one replaces the RESULT rather than an
  // input, so the pipeline can no longer be relied on to tie out. These tests
  // pin down what it does to the surrounding figures.
  test("overriding the final total sets net pay verbatim", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [
        { field: "netPay", value: 10000, reason: "Court-ordered figure" },
      ],
    });
    expect(r.netPay).toBe(10000);
    expect(r.netCutoffSalary).toBe(10000); // the legacy alias follows it
    expect(r.finalTotalOverridden).toBe(true);
  });

  test("the machine's own total and the gap it opened are both kept", () => {
    const system = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18 });
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [{ field: "netPay", value: 10000, reason: "Manual figure" }],
    });
    expect(r.computedNetPay).toBe(system.netPay);
    expect(r.netPayAdjustment).toBe(Math.round((10000 - system.netPay) * 100) / 100);
    // The earnings and deductions either side of it are untouched — only the
    // total moved, which is precisely why the gap has to be reported.
    expect(r.grossPay).toBe(system.grossPay);
    expect(r.totalDeductions).toBe(system.totalDeductions);
  });

  test("overriding the final total raises an exception naming the difference", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [{ field: "netPay", value: 10000, reason: "Manual figure" }],
    });
    const ex = (r.exceptions || []).find((e) => e.code === "FINAL_TOTAL_OVERRIDDEN");
    expect(ex).toBeTruthy();
    expect(ex.severity).toBe("warning");
  });

  test("an ordinary row reports no final-total adjustment", () => {
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18 });
    expect(r.netPayAdjustment).toBe(0);
    expect(r.finalTotalOverridden).toBe(false);
    expect(r.computedNetPay).toBe(r.netPay);
    expect((r.exceptions || []).some((e) => e.code === "FINAL_TOTAL_OVERRIDDEN")).toBe(false);
  });

  test("the final total wins over the inputs it disagrees with", () => {
    // Overriding an input AND the total: the input still re-runs the pipeline
    // (so gross and deductions reflect it), but the total is whatever was typed.
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [
        { field: "taxAmount", value: 0, reason: "Exemption" },
        { field: "netPay", value: 5000, reason: "Manual figure" },
      ],
    });
    expect(r.taxAmount).toBe(0);
    expect(r.netPay).toBe(5000);
    expect(r.computedNetPay).toBe(r.grossPay - r.totalDeductions);
  });

  test("an override of tax is respected verbatim", () => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      overrides: [{ field: "taxAmount", value: 0, reason: "Exemption certificate on file" }],
    });
    expect(r.taxAmount).toBe(0);
    expect(r.netPay).toBe(12152);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 9. Premium (PREMIUM sheet)
// ───────────────────────────────────────────────────────────────────────────────
describe("PREMIUM sheet", () => {
  test("Catua — twelve cut-offs of 12,152 at 20% (PREMIUM row 3)", () => {
    const rules = resolvePayrollSettings({
      payroll: { premiumEnabled: true, premiumRatePercent: 20, taxRatePercent: 3 },
    });
    const p = computePremiumAccrual(Array(12).fill(12152), rules);
    expect(p.accumulatedPay).toBe(145824);
    expect(p.premium).toBe(29164.8); // PREMIUM!N3 = SUM(B3:M3)*0.2
    expect(p.premiumAfterTax).toBe(28289.86); // PREMIUM!O3 = N3-(N3*0.03)
  });

  test("Alfonso — varying cut-off amounts (PREMIUM row 4)", () => {
    const rules = resolvePayrollSettings({
      payroll: { premiumEnabled: true, premiumRatePercent: 20, taxRatePercent: 3 },
    });
    const amounts = [
      20000, 20000, 20000, 20000, 20000, 20000, 20000,
      19833.33333, 15895.83333, 20000, 20000, 20000,
    ];
    const p = computePremiumAccrual(amounts, rules);
    expect(p.premium).toBeCloseTo(47145.83, 2);
    expect(p.premiumAfterTax).toBeCloseTo(45731.46, 2);
  });

  test("a premium is an earning that flows through gross, tax and net", () => {
    const rules = resolvePayrollSettings({
      payroll: { premiumEnabled: true, premiumRatePercent: 20, premiumTaxable: true, taxRatePercent: 3 },
    });
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      premiumAmount: 1000,
      rules,
    });
    expect(r.premium).toBe(1000);
    expect(r.grossPay).toBe(13152);
    expect(r.taxableIncome).toBe(13152);
    expect(r.taxAmount).toBe(394.56);
    expect(r.netPay).toBe(13152 - 394.56);
  });

  test("a premium is ignored while premium is disabled", () => {
    const r = runPayroll({ monthlySalary: 24304, workingDaysPerMonth: 18, premiumAmount: 1000 });
    expect(r.premium).toBe(0);
    expect(r.grossPay).toBe(12152);
  });

  test("a non-taxable premium is excluded from the taxable base", () => {
    const rules = resolvePayrollSettings({
      payroll: { premiumEnabled: true, premiumTaxable: false, taxRatePercent: 3 },
    });
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      premiumAmount: 1000,
      rules,
    });
    expect(r.taxableIncome).toBe(12152);
    expect(r.grossPay).toBe(13152);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 10. Fund 101 / ERF — salary equivalence
// ───────────────────────────────────────────────────────────────────────────────
describe("Fund 101 / ERF: salary equivalence", () => {
  test("Asban — current higher than proposed (Fund 101 row 7)", () => {
    const e = computeSalaryEquivalence({ currentSalary: 16543, proposedSalary: 12668 }, pr);
    expect(e.currentAnnualSalary).toBe(198516); // G7 = F7*12
    expect(e.proposedAnnualSalary).toBe(152016); // I7 = H7*12
    expect(e.annualDifference).toBe(46500); // J7 = G7-I7
    expect(e.higherValue).toBe("current"); // K7 = "2025"
    expect(e.equivalentSalary).toBe(16543); // L7 = MAX(F7,H7)
    expect(e.equivalentAnnualSalary).toBe(198516); // M7 = L7*12
  });

  test("Armildez — proposed higher than current (Fund 101 row 8)", () => {
    const e = computeSalaryEquivalence({ currentSalary: 17622, proposedSalary: 19443 }, pr);
    expect(e.currentAnnualSalary).toBe(211464);
    expect(e.proposedAnnualSalary).toBe(233316);
    expect(e.annualDifference).toBe(-21852);
    expect(e.higherValue).toBe("proposed"); // K8 = "2026"
    expect(e.equivalentSalary).toBe(19443);
    expect(e.equivalentAnnualSalary).toBe(233316);
  });

  test("Anicete — equal salaries (ERF row 8)", () => {
    const e = computeSalaryEquivalence({ currentSalary: 20172, proposedSalary: 20172 }, pr);
    expect(e.annualDifference).toBe(0);
    expect(e.equivalentSalary).toBe(20172);
    expect(e.higherValue).toBe("proposed"); // IF(current > proposed, ...) is false
  });

  test("a missing salary-table rate is reported as a data gap (ERF rows 26 / 30)", () => {
    const e = computeSalaryEquivalence({ currentSalary: 17600, proposedSalary: 0 }, pr);
    expect(e.proposedSalary).toBeNull();
    expect(e.equivalentSalary).toBe(17600);
    expect(e.dataGap).toMatch(/not meaningful/i);
  });

  test("the equivalence rule can be forced to current or proposed", () => {
    const cur = resolvePayrollSettings({ payroll: { salaryEquivalenceRule: "current" } });
    const prop = resolvePayrollSettings({ payroll: { salaryEquivalenceRule: "proposed" } });
    expect(computeSalaryEquivalence({ currentSalary: 16543, proposedSalary: 12668 }, cur).equivalentSalary).toBe(16543);
    expect(computeSalaryEquivalence({ currentSalary: 16543, proposedSalary: 12668 }, prop).equivalentSalary).toBe(12668);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// 4b. Holidays & suspensions (SUMMARY "In consideration" table + DTR!F/G)
// ───────────────────────────────────────────────────────────────────────────────
/**
 * Workbook rules pinned here:
 *   SUMMARY!A22:B22   Holiday      -> with pay
 *   SUMMARY!A26:B26   Suspensions  -> with pay
 *   DTR!F11           a row marked HOLIDAY renders TIME(10,0,0) = 600 minutes
 *   DTR!G11           ... and deducts nothing
 */
describe("holidays and suspensions", () => {
  const special = (dateKey, type, label) =>
    new Map([[dateKey, { type, label, detail: label }]]);

  const MON = "2026-06-01"; // a Monday inside the June 1-15 cut-off
  const SAT = "2026-06-06"; // a Saturday inside the same cut-off

  test.each([
    ["nationalHoliday", "Independence Day"],
    ["localHoliday", "Founding Anniversary"],
    ["suspension", "Memorandum No. 2026-11"],
  ])("%s is with pay, credits a full day and deducts nothing", (type, label) => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: special(MON, type, label),
    });

    const day = r.days.find((d) => d.date === MON);
    expect(day.type).toBe(type);
    expect(day.excused).toBe(true);
    expect(day.label).toBe(label);
    // DTR!F: a paid non-working status renders the full required day...
    expect(day.renderedMinutes).toBe(600);
    // ...and DTR!G deducts nothing.
    expect(day.deductionMinutes).toBe(0);
    expect(day.deductionAmount).toBe(0);

    // With pay: the cut-off salary is untouched.
    expect(r.baseSalary).toBe(12152);
    expect(r.absenceDeduction).toBe(0);
    expect(r.lateDeduction).toBe(0);
    expect(r.netBeforeStatutory).toBe(12152);
    expect(r.paidExcusedDays).toBe(1);
  });

  test("a declared holiday credits the same time as the equivalent DTR marker", () => {
    // Regression: the office-wide holiday path used to credit 0 rendered minutes
    // while the same day typed on the DTR as "Holiday" credited a full 600 —
    // two different answers for one real-world fact.
    const declared = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: special(MON, "localHoliday", "Founding Anniversary"),
    });
    const typed = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      statusByDate: new Map([[MON, "Holiday"]]),
    });

    expect(declared.totalRenderedMinutes).toBe(typed.totalRenderedMinutes);
    expect(declared.netPay).toBe(typed.netPay);
    expect(declared.days.find((d) => d.date === MON).renderedMinutes).toBe(600);
  });

  test("a suspension credits the same time as a CTO marker", () => {
    const suspension = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: special(MON, "suspension", "Memorandum No. 2026-11"),
    });
    const cto = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      statusByDate: new Map([[MON, "CTO"]]),
    });
    expect(suspension.totalRenderedMinutes).toBe(cto.totalRenderedMinutes);
    expect(suspension.netPay).toBe(cto.netPay);
  });

  test("a holiday clears that day's absence rather than deducting it", () => {
    // Without the holiday the employee has no record that day -> full-day absence.
    const withoutHoliday = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      absentDates: [MON],
    });
    expect(withoutHoliday.absentDays).toBe(1);
    expect(withoutHoliday.absenceDeduction).toBe(1350.22);

    const withHoliday = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: special(MON, "nationalHoliday", "Independence Day"),
    });
    expect(withHoliday.absentDays).toBe(0);
    expect(withHoliday.absenceDeduction).toBe(0);
    expect(withHoliday.holidayDays).toBe(1);
    // Paid, but no longer an attendance-required working day.
    expect(withHoliday.numWorkingDays).toBe(withoutHoliday.numWorkingDays - 1);
  });

  test.each([
    ["nationalHoliday", "holidayDays"],
    ["suspension", "suspensionDays"],
  ])("a %s on a rest day stays a rest day and does not inflate %s", (type, counter) => {
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: special(SAT, type, "Office closure"),
    });
    const day = r.days.find((d) => d.date === SAT);
    // It displaces no work, so it must not inflate the counts HR reconciles
    // against — but the label is still visible in the breakdown.
    expect(day.type).toBe("restDay");
    expect(day.remarks).toContain("Office closure");
    expect(day.renderedMinutes).toBe(0);
    expect(day.deductionMinutes).toBe(0);
    expect(r[counter]).toBe(0);
    expect(r.paidExcusedDays).toBe(0);
    // Money is unaffected either way.
    expect(r.baseSalary).toBe(12152);
    expect(r.netBeforeStatutory).toBe(12152);
  });

  test("a suspension can be made attendance-required from settings", () => {
    const strict = resolveTimekeepingSettings({
      timekeeping: { ...tk, workingDaysPerMonth: 18, suspensionHandling: "deducted" },
    });
    const r = computeEmployeePayroll({
      employee: { _id: "e1", empId: "1", name: "Test, Employee" },
      punchesByDate: new Map(),
      salary: { salaryType: "Contract of Service", ratePerMonth: 24304 },
      specialByDate: special(MON, "suspension", "Memorandum No. 2026-11"),
      tk: strict,
      pr,
      cutoff: {
        start: dayjs.tz("2026-06-01", TZ).toDate(),
        end: dayjs.tz("2026-06-15", TZ).endOf("day").toDate(),
      },
    });
    const day = r.days.find((d) => d.date === MON);
    expect(day.type).toBe("suspension");
    expect(day.excused).toBe(false);
    expect(day.deductionMinutes).toBe(600);
  });

  test("a holiday can be made attendance-required from settings", () => {
    const strict = resolveTimekeepingSettings({
      timekeeping: { ...tk, workingDaysPerMonth: 18, holidayHandling: "deducted" },
    });
    const r = computeEmployeePayroll({
      employee: { _id: "e1", empId: "1", name: "Test, Employee" },
      punchesByDate: new Map(),
      salary: { salaryType: "Contract of Service", ratePerMonth: 24304 },
      specialByDate: special(MON, "nationalHoliday", "Independence Day"),
      tk: strict,
      pr,
      cutoff: {
        start: dayjs.tz("2026-06-01", TZ).toDate(),
        end: dayjs.tz("2026-06-15", TZ).endOf("day").toDate(),
      },
    });
    const day = r.days.find((d) => d.date === MON);
    expect(day.type).toBe("nationalHoliday");
    expect(day.excused).toBe(false);
    expect(day.deductionMinutes).toBe(600);
  });

  test("a whole cut-off of holidays is still fully paid", () => {
    const all = new Map();
    for (const d of [
      "2026-06-01", "2026-06-02", "2026-06-03", "2026-06-04", "2026-06-05",
      "2026-06-08", "2026-06-09", "2026-06-10", "2026-06-11", "2026-06-12",
      "2026-06-15",
    ]) {
      all.set(d, { type: "nationalHoliday", label: "Office closure", detail: "" });
    }
    const r = runPayroll({
      monthlySalary: 24304,
      workingDaysPerMonth: 18,
      specialByDate: all,
    });
    expect(r.holidayDays).toBe(11);
    expect(r.paidExcusedDays).toBe(11);
    expect(r.numWorkingDays).toBe(0);
    expect(r.absenceDeduction).toBe(0);
    expect(r.baseSalary).toBe(12152);
    expect(r.netBeforeStatutory).toBe(12152);
    // Not a "no paid working days" case — the employee is due the full cut-off.
    expect(r.exceptions.some((e) => e.code === "NO_PAID_WORKING_DAYS")).toBe(false);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// Compressed Work Week — fixed Mon-Thu 7:00 AM-6:00 PM, Friday off
// ───────────────────────────────────────────────────────────────────────────────
describe("Compressed Work Week", () => {
  const cww = resolveTimekeepingSettings({
    timekeeping: {
      ...tk,
      compressedWorkWeek: { enabled: true, workDays: [1, 2, 3, 4], start: "07:00", end: "18:00" },
    },
  });

  test("replaces the flexi window, working days and required hours", () => {
    expect(cww.flexiWindowStart).toBe("07:00");
    expect(cww.flexiWindowEnd).toBe("18:00");
    expect(cww.standardStart).toBe("07:00");
    expect(cww.workingDays).toEqual([1, 2, 3, 4]);
    // 7:00-18:00 less the 12:00-13:00 break.
    expect(cww.requiredHoursPerDay).toBe(10);
  });

  test("is off by default and leaves the workbook flexi rules untouched", () => {
    expect(tk.compressedWorkWeek.enabled).toBe(false);
    expect(tk.flexiWindowEnd).toBe("19:00");
    expect(tk.workingDays).toEqual([1, 2, 3, 4, 5]);
  });

  // Real October 2026 time records, scored both ways.
  test.each([
    // in,     out,     flexi, cww, late
    ["7:00", "18:00", 0, 0, 0],
    ["7:36", "18:36", 0, 36, 36], // staying late no longer offsets a late arrival
    ["8:21", "19:00", 21, 81, 81],
    ["7:00", "17:30", 30, 30, 0], // early departure is undertime either way
    ["6:45", "18:30", 0, 0, 0], // nothing before 7:00 or after 18:00 is credited
  ])("in %s out %s -> flexi %i min, CWW %i min (late %i)", (tIn, tOut, flexi, fixed, late) => {
    const p = punches("2026-10-22", tIn, "12:00", "13:00", tOut);
    expect(computeDay(p, tk).deductionMinutes).toBe(flexi);
    expect(computeDay(p, cww).deductionMinutes).toBe(fixed);
    expect(computeDay(p, cww).tardinessMinutes).toBe(late);
  });

  test("an overlong break is deducted", () => {
    const d = computeDay(punches("2026-10-22", "7:00", "12:00", "13:20", "18:00"), cww);
    expect(d.deductionMinutes).toBe(20);
  });

  test("Friday is a rest day, with or without the FWA suspension", () => {
    const run = (specialByDate) =>
      computeEmployeePayroll({
        employee: { _id: "e1", empId: "1", name: "Test, Employee" },
        punchesByDate: new Map(),
        salary: { salaryType: "Contract of Service", ratePerMonth: 30000 },
        specialByDate,
        tk: cww,
        pr,
        cutoff: { start: "2026-10-23", end: "2026-10-23" }, // a Friday
      });
    const bare = run(new Map());
    expect(bare.days[0].type).toBe("restDay");
    expect(bare.absentDays).toBe(0);

    const fwa = run(
      new Map([["2026-10-23", { type: "suspension", label: "Suspension: Flexible Work Arrangement" }]])
    );
    expect(fwa.days[0].type).toBe("restDay");
    expect(fwa.days[0].deductionMinutes).toBe(0);
  });

  test("an invalid schedule disables it rather than zeroing the day", () => {
    const bad = resolveTimekeepingSettings({
      timekeeping: { ...tk, compressedWorkWeek: { enabled: true, start: "18:00", end: "07:00" } },
    });
    expect(bad.compressedWorkWeek.enabled).toBe(false);
    expect(bad.flexiWindowEnd).toBe("19:00");
  });
});
