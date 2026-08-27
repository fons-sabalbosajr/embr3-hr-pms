/**
 * VERA PAYROLL CALCULATOR
 *
 * The point of these tests is the cross-check at the bottom: whatever VERA tells
 * an HR user a figure should be, the payroll engine must produce the same number
 * for the same inputs. If the payroll pipeline changes and the calculator drifts,
 * that test fails rather than VERA quietly quoting a stale formula.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import {
  wantsCalculation,
  extractFigures,
  computeScenario,
  buildCalculation,
  scenarioToPromptBlock,
  scenarioToUserSummary,
} from "../utils/veraCalculator.js";
import {
  resolveTimekeepingSettings,
  computeEmployeePayroll,
} from "../utils/payrollEngine.js";
import { resolvePayrollSettings } from "../utils/payrollSettings.js";
import { answer, buildSystemPrompt, contextFor, retrieve } from "../utils/veraAssistant.js";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Asia/Manila";

/** Workbook standards: 7:00–19:00 window, 12:00–13:00 break, 10-hour day. */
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

const rules = resolvePayrollSettings({
  payroll: {
    salaryComputationMethod: "fixed-cutoff",
    taxEnabled: true,
    taxRatePercent: 3,
    taxBase: "net-after-attendance",
  },
});

describe("intent detection", () => {
  test.each([
    "Compute this: monthly rate 24,304, 17 working days, 51 late minutes",
    "how much is the late deduction for monthly 24304 with 51 minutes?",
    "what would the net pay be for a monthly rate of 45,000 with 85 late minutes",
    "check this figure: monthly 24,304 and 3 absent days",
    "can you calculate monthly rate 20,000 with 30 minutes late",
    "verify: monthly salary 24304, 18 working days, 3 absences",
  ])('treats "%s" as a computation request', (q) => {
    expect(wantsCalculation(q)).toBe(true);
  });

  test.each([
    // Asks what the RULE is — must be answered by the knowledge article, not a
    // calculator with no figures to work from.
    "how are late and absence deductions computed?",
    "how is withholding tax computed?",
    "what is the formula for the daily rate?",
    // No numbers at all.
    "can you compute a payroll figure for me?",
    // Numbers but no arithmetic intent.
    "I uploaded 3 biometric files today",
  ])('does not treat "%s" as a computation request', (q) => {
    expect(buildCalculation(q, tk, rules)).toBeNull();
  });
});

describe("figure extraction", () => {
  it("reads a full scenario in the order HR writes it", () => {
    const { figures } = extractFigures(
      "monthly rate 24,304, 17 working days, 51 late minutes, 2 absent days"
    );
    expect(figures).toMatchObject({
      monthlyRate: 24304,
      workingDaysPerMonth: 17,
      lateMinutes: 51,
      absentDays: 2,
    });
  });

  it("reads a peso sign, decimals and the reverse word order", () => {
    const { figures } = extractFigures(
      "the employee earns ₱45,000.00 a month and was late 85 mins over 18 working days"
    );
    expect(figures.monthlyRate).toBe(45000);
    expect(figures.lateMinutes).toBe(85);
    expect(figures.workingDaysPerMonth).toBe(18);
  });

  it("reads the optional figures", () => {
    const { figures } = extractFigures(
      "monthly 30,000, 10 hours a day, 5% tax, premium of 1,200, SSS 750"
    );
    expect(figures.requiredHoursPerDay).toBe(10);
    expect(figures.taxRatePercent).toBe(5);
    expect(figures.premium).toBe(1200);
    expect(figures.otherDeductions).toBe(750);
  });

  it("distinguishes a full month from a cut-off", () => {
    expect(extractFigures("monthly 24,304 for the full month").figures.periodScope).toBe("month");
    expect(extractFigures("monthly 24,304 for the cut-off").figures.periodScope).toBe("cutoff");
    expect(extractFigures("monthly 24,304 for 1-15").figures.periodScope).toBe("cutoff");
  });

  it("refuses an implausible monthly rate rather than poisoning the result", () => {
    // "17 days a month" can also read as a monthly figure to a loose pattern; a
    // rate that small would corrupt every derived number, so it is dropped.
    const { figures } = extractFigures("17 days a month");
    expect(figures.monthlyRate).toBeUndefined();
  });

  it("ignores out-of-range values", () => {
    expect(extractFigures("400 working days a month").figures.workingDaysPerMonth).toBeUndefined();
    expect(extractFigures("monthly 24304 with 900% tax").figures.taxRatePercent).toBeUndefined();
  });
});

describe("computation", () => {
  it("reproduces the workbook's Catua row from chat figures", () => {
    // SUMMARY row 3: 24,304 / 17 working days / 51 late minutes.
    const calc = buildCalculation(
      "compute: monthly rate 24,304, 17 working days, 51 late minutes",
      tk,
      rules
    );
    expect(calc).toBeTruthy();
    const { rates, result } = calc.scenario;

    expect(rates.dailyRate).toBe(1429.65); // 24,304 / 17
    expect(result.baseSalary).toBe(12152); // SUMMARY!D
    expect(result.lateDeduction).toBe(121.52); // SUMMARY!G
    expect(result.absenceDeduction).toBe(0); // SUMMARY!H
    expect(result.netBeforeStatutory).toBe(12030.48); // SUMMARY!J
    expect(result.taxAmount).toBe(360.91); // SUMMARY!K
    expect(result.netPay).toBe(11669.57); // SUMMARY!L
  });

  it("reproduces the workbook's absence row", () => {
    // SUMMARY row 6: 24,304 / 18 working days / 3 absent days.
    const calc = buildCalculation(
      "how much is the deduction for monthly 24,304, 18 working days, 3 absent days?",
      tk,
      rules
    );
    expect(calc.scenario.result.absenceDeduction).toBe(4050.67);
    expect(calc.scenario.result.netBeforeStatutory).toBe(8101.33);
    expect(calc.scenario.result.netPay).toBe(7858.29);
  });

  it("uses the per-minute rate from the CONFIGURED daily hours", () => {
    const calc = buildCalculation("compute monthly 24,304 with 17 working days", tk, rules);
    // hourly = daily / 10 required hours, not a hard-coded 8.
    expect(calc.scenario.rates.hourlyRate).toBe(142.96);
    expect(calc.scenario.rates.minuteRate).toBeCloseTo(24304 / 17 / 10 / 60, 4);
  });

  it("fills missing inputs from settings and says so", () => {
    const calc = buildCalculation("how much is the net pay for monthly 24,000?", tk, rules);
    // 17 working days and 10 hours come from the settings above.
    expect(calc.scenario.inputs.workingDaysPerMonth).toBe(17);
    expect(calc.scenario.inputs.requiredHoursPerDay).toBe(10);
    expect(calc.scenario.assumptions.length).toBeGreaterThan(0);
    expect(calc.scenario.assumptions.join(" ")).toMatch(/Payroll Settings/);
    // The assumptions must reach both renderings — an unstated assumption is how
    // a "verified" figure becomes wrong.
    expect(calc.prompt).toMatch(/Assumed because the user did not supply them/);
    expect(calc.summary).toMatch(/I assumed/);
  });

  it("pays a full monthly rate for a full-month scope", () => {
    const cutoff = buildCalculation("compute monthly 24,304 for the cut-off", tk, rules);
    const month = buildCalculation("compute monthly 24,304 for the full month", tk, rules);
    expect(cutoff.scenario.result.baseSalary).toBe(12152);
    expect(month.scenario.result.baseSalary).toBe(24304);
  });

  it("honours a tax rate the user supplies over the configured one", () => {
    const calc = buildCalculation("compute monthly 24,000, 18 working days, 0% tax", tk, rules);
    expect(calc.scenario.result.taxAmount).toBe(0);
    expect(calc.scenario.result.netPay).toBe(12000);
  });

  it("applies premium and other deductions", () => {
    const calc = buildCalculation(
      "compute monthly 24,000, 18 working days, premium of 1,000, SSS 750",
      tk,
      rules
    );
    const r = calc.scenario.result;
    expect(r.premium).toBe(1000);
    expect(r.grossPay).toBe(13000);
    expect(r.otherDeductions).toBe(750);
    expect(r.netPay).toBe(money(13000 - r.taxAmount - 750));
  });

  it("returns nothing without a monthly rate", () => {
    expect(buildCalculation("how much is the deduction for 51 late minutes?", tk, rules)).toBeNull();
    expect(computeScenario({ lateMinutes: 51 }, tk, rules)).toBeNull();
  });

  it("respects the proportional salary method", () => {
    const proportional = resolvePayrollSettings({
      payroll: { salaryComputationMethod: "proportional-days", taxRatePercent: 3 },
    });
    const calc = buildCalculation("compute monthly 22,000 with 22 working days", tk, proportional);
    // 22,000 / 22 = 1,000 daily x 11 days in a semi-monthly cut-off.
    expect(calc.scenario.result.baseSalary).toBe(11000);
  });
});

/** Local helper mirroring the module's rounding. */
function money(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// ═══════════════════════════════════════════════════════════════════════════════
// THE CROSS-CHECK: VERA's arithmetic must equal the payroll engine's.
// ═══════════════════════════════════════════════════════════════════════════════
describe("agreement with the payroll engine", () => {
  const at = (dateKey, hm) =>
    hm ? dayjs.tz(`${dateKey} ${hm}`, "YYYY-MM-DD H:mm", TZ).toDate() : null;

  /**
   * Run a real payroll for one employee over June 1–15 2026, shortening one
   * day's time-out to inject a late shortfall and omitting days to create
   * absences — the same shape the engine tests use.
   */
  function enginePayroll({ monthlyRate, workingDaysPerMonth, lateMinutes = 0, absentDates = [] }) {
    const settings = resolveTimekeepingSettings({
      timekeeping: { ...tk, workingDaysPerMonth },
    });
    const punchesByDate = new Map();
    let first = true;
    for (
      let d = dayjs.tz("2026-06-01", TZ);
      !d.isAfter(dayjs.tz("2026-06-15", TZ));
      d = d.add(1, "day")
    ) {
      const key = d.format("YYYY-MM-DD");
      if (![1, 2, 3, 4, 5].includes(d.day())) continue;
      if (absentDates.includes(key)) continue;
      const out =
        first && lateMinutes
          ? dayjs
              .tz(`${key} 18:30`, "YYYY-MM-DD H:mm", TZ)
              .subtract(lateMinutes, "minute")
              .format("H:mm")
          : "18:30";
      punchesByDate.set(key, {
        timeIn: at(key, "7:30"),
        breakOut: at(key, "12:00"),
        breakIn: at(key, "13:00"),
        timeOut: at(key, out),
      });
      first = false;
    }

    return computeEmployeePayroll({
      employee: { _id: "e1", empId: "1", name: "Test, Employee" },
      punchesByDate,
      salary: { salaryType: "Contract of Service", ratePerMonth: monthlyRate },
      tk: settings,
      pr: rules,
      cutoff: {
        start: dayjs.tz("2026-06-01", TZ).toDate(),
        end: dayjs.tz("2026-06-15", TZ).endOf("day").toDate(),
      },
    });
  }

  const CASES = [
    { label: "Catua — 24,304 / 17 days / 51 late min", monthlyRate: 24304, workingDaysPerMonth: 17, lateMinutes: 51 },
    { label: "Sabalbosa — 45,000 / 18 days / 85 late min", monthlyRate: 45000, workingDaysPerMonth: 18, lateMinutes: 85 },
    { label: "clean cut-off — 24,500 / 18 days", monthlyRate: 24500, workingDaysPerMonth: 18 },
    { label: "small shortfall — 21,996 / 18 days / 4 late min", monthlyRate: 21996, workingDaysPerMonth: 18, lateMinutes: 4 },
    { label: "large shortfall — 45,000 / 18 days / 237 late min", monthlyRate: 45000, workingDaysPerMonth: 18, lateMinutes: 237 },
  ];

  test.each(CASES)(
    "$label — the calculator matches the engine",
    ({ monthlyRate, workingDaysPerMonth, lateMinutes }) => {
      const engine = enginePayroll({ monthlyRate, workingDaysPerMonth, lateMinutes });
      const calc = buildCalculation(
        `compute monthly rate ${monthlyRate}, ${workingDaysPerMonth} working days, ${lateMinutes} late minutes`,
        tk,
        rules
      );
      expect(calc).toBeTruthy();
      const c = calc.scenario;

      expect(c.rates.dailyRate).toBe(engine.dailyRate);
      expect(c.rates.hourlyRate).toBe(engine.hourlyRate);
      expect(c.rates.minuteRate).toBe(engine.minuteRate);
      expect(c.result.baseSalary).toBe(engine.baseSalary);
      expect(c.result.lateDeduction).toBe(engine.lateDeduction);
      expect(c.result.netBeforeStatutory).toBe(engine.netBeforeStatutory);
      expect(c.result.taxAmount).toBe(engine.taxAmount);
      expect(c.result.netPay).toBe(engine.netPay);
    }
  );

  it("matches the engine on absences too", () => {
    const engine = enginePayroll({
      monthlyRate: 24304,
      workingDaysPerMonth: 18,
      absentDates: ["2026-06-01", "2026-06-02", "2026-06-03"],
    });
    const calc = buildCalculation(
      "compute monthly rate 24304, 18 working days, 3 absent days",
      tk,
      rules
    );
    expect(engine.absentDays).toBe(3);
    expect(calc.scenario.result.absenceDeduction).toBe(engine.absenceDeduction);
    expect(calc.scenario.result.netPay).toBe(engine.netPay);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Wiring into the assistant
// ═══════════════════════════════════════════════════════════════════════════════
describe("assistant integration", () => {
  const noModel = { enabled: true };

  it("answers a computation directly when no model is configured", async () => {
    const res = await answer({
      message: "compute: monthly rate 24,304, 17 working days, 51 late minutes",
      role: "hr_user",
      config: noModel,
      tk,
      rules,
    });
    expect(res.source).toBe("calculation");
    expect(res.computed).toBe(true);
    expect(res.answer).toMatch(/121\.52/);
    expect(res.answer).toMatch(/11,669\.57/);
    expect(res.answer).toMatch(/record of truth/i);
  });

  it("a computation makes the question in scope whatever words were used", async () => {
    // No DTRMS vocabulary at all beyond the figures themselves.
    const res = await answer({
      message: "work out 24,304 a month over 17 days with 51 minutes short",
      role: "hr_user",
      config: noModel,
      tk,
      rules,
    });
    expect(res.source).toBe("calculation");
  });

  it("the portal never gets the calculator", async () => {
    const res = await answer({
      message: "compute: monthly rate 24,304, 17 working days, 51 late minutes",
      role: "public",
      config: noModel,
      tk,
      rules,
    });
    // Blocked as an internal topic long before any arithmetic.
    expect(res.source).toBe("guard");
    expect(res.answer).not.toMatch(/121\.52/);
  });

  it("without the settings it falls back to explaining the rule", async () => {
    const res = await answer({
      message: "compute: monthly rate 24,304, 17 working days, 51 late minutes",
      role: "hr_user",
      config: noModel,
      // No tk/rules supplied — the calculator cannot run.
    });
    expect(res.source).toBe("fallback");
  });

  it("the prompt forbids the model from redoing the arithmetic", () => {
    const calc = buildCalculation("compute monthly 24,304 with 17 working days", tk, rules);
    const p = buildSystemPrompt({
      page: "payroll-management",
      hits: retrieve("late deduction", contextFor("hr_user").kb),
      ctx: contextFor("hr_user"),
      calculation: calc.prompt,
    });
    expect(p).toMatch(/VERIFIED PAYROLL COMPUTATION/);
    expect(p).toMatch(/never recalculate/i);
    expect(p).toMatch(/DO NOT recalculate/);
    // And it still carries the ordinary rules.
    expect(p).toMatch(/HELP WITH COMPUTATIONS/);
    expect(p).toMatch(/SUGGEST THE NEXT STEP/);
  });

  it("still explains the rule when the user asks how, not how much", async () => {
    const res = await answer({
      message: "how are late and absence deductions computed?",
      role: "hr_user",
      config: noModel,
      tk,
      rules,
    });
    expect(res.source).toBe("fallback");
    expect(res.answer).toMatch(/monthly salary ÷ working days/);
  });
});

describe("rendering", () => {
  const calc = () =>
    buildCalculation(
      "compute monthly rate 24,304, 17 working days, 51 late minutes, 2 absent days",
      tk,
      rules
    ).scenario;

  it("the prompt block states every figure and the formula", () => {
    const p = scenarioToPromptBlock(calc());
    for (const needle of [
      "Monthly rate",
      "Working days per month",
      "Daily rate",
      "Per-minute rate",
      "Cut-off salary",
      "Late / undertime deduction",
      "Absence deduction",
      "Withholding tax",
      "NET PAY",
    ]) {
      expect(p).toContain(needle);
    }
  });

  it("the user summary is readable and carries the caveat", () => {
    const s = scenarioToUserSummary(calc());
    expect(s).toMatch(/\*\*Rates\*\*/);
    expect(s).toMatch(/\*\*Computation\*\*/);
    expect(s).toMatch(/Net pay/);
    expect(s).toMatch(/Settings › Payroll & Timekeeping/);
    expect(s).toMatch(/record of truth/i);
  });
});
