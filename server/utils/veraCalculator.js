/**
 * VERA PAYROLL CALCULATOR
 * =======================
 * Lets VERA work through a payroll computation from figures the HR user supplies
 * in the chat — "monthly 24,304, 17 working days, 51 late minutes, how much is
 * the deduction?" — and answer with the real numbers plus the formula.
 *
 * WHY THE SERVER DOES THE ARITHMETIC
 * ----------------------------------
 * Language models are unreliable at arithmetic, and this is money. So the model
 * never computes: this module derives every figure using the payroll engine's
 * own rate ladder (`resolveCutoffBasis`), hands the model a block of ALREADY
 * COMPUTED numbers, and instructs it only to explain them. When no model is
 * configured the same block is rendered directly as the answer, so the
 * calculator works either way.
 *
 * The rates come from `payrollEngine.resolveCutoffBasis`, which is the same
 * function the payroll run uses, and the deduction / tax / net pipeline mirrors
 * `finalizePayroll` in that module. `veraCalculator.test.js` asserts the two
 * agree for identical inputs — if the payroll pipeline changes and this drifts,
 * that test fails rather than VERA quietly quoting a stale formula.
 *
 * VERA still has NO data access. Every figure here is one the user typed; the
 * calculator never looks an employee up.
 */

import { resolveCutoffBasis, resolveCutoffsPerMonth } from "./payrollEngine.js";

const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Format a peso amount the way the UI does. */
const peso = (n) =>
  `₱${money(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Intent ───────────────────────────────────────────────────────────────────

/**
 * Does this message ask for a figure to be worked out (as opposed to asking what
 * a rule IS)? Both must hold: an arithmetic intent AND at least one supplied
 * number — otherwise "how are late deductions computed?" would be answered with
 * a calculator instead of the article that explains the rule.
 */
const CALC_INTENT_RE =
  /\b(compute|computes|computed|calculate|calculates|calculation|work\s+out|figure\s+out|how\s+much|what\s+(?:is|would|will)\s+the|check\s+(?:the|this|my|a)\s+(?:figure|amount|deduction|computation)|verify|double[\s-]?check|breakdown|simulate|what\s+if|should\s+be)\b/i;

const HAS_NUMBER_RE = /\d/;

export function wantsCalculation(message) {
  const s = String(message || "");
  if (!HAS_NUMBER_RE.test(s)) return false;
  return CALC_INTENT_RE.test(s);
}

// ── Figure extraction ────────────────────────────────────────────────────────

/** "24,304.00" / "₱24,304" / "24304" -> 24304 */
const toNumber = (raw) => {
  const n = Number(String(raw).replace(/[₱,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/**
 * Each field is a list of patterns tried in order. Both word orders are covered
 * because HR writes it both ways: "monthly rate 24,304" and "24,304 monthly".
 * Capture group 1 is always the number.
 */
const FIELD_PATTERNS = {
  monthlyRate: [
    /(?:monthly\s*(?:rate|salary|pay)?|rate\s*per\s*month|basic\s*salary)\s*(?:is|of|=|:)?\s*₱?\s*([\d,]+(?:\.\d+)?)/i,
    /₱?\s*([\d,]+(?:\.\d+)?)\s*(?:a|per)?\s*month(?:ly)?\b/i,
  ],
  workingDaysPerMonth: [
    // "17 working days" — the commonest phrasing, and the number comes first.
    /([\d,]+(?:\.\d+)?)\s*(?:working|work|paid)\s*days?/i,
    // "17 days a month" / "17 days in the month"
    /([\d,]+(?:\.\d+)?)\s*days?\s*(?:per|a|in\s+(?:the|a))\s*month/i,
    // "working days: 17"
    /(?:working|work)\s*days?\s*(?:per\s*month)?\s*(?:is|of|=|:)?\s*([\d,]+)/i,
  ],
  lateMinutes: [
    // "51 late minutes" / "51 minutes late" / "51 mins short" — number first,
    // with the qualifier on either side of the unit.
    /([\d,]+(?:\.\d+)?)\s*(?:late|undertime|shortfall|tardiness)\s*(?:minutes?|mins?|min)\b/i,
    /([\d,]+(?:\.\d+)?)\s*(?:minutes?|mins?|min)\b\s*(?:of\s*)?(?:late|undertime|shortfall|tardiness|short)?/i,
    /(?:late|undertime|shortfall)\s*(?:by|of|is|=|:)?\s*([\d,]+(?:\.\d+)?)\s*(?:minutes?|mins?|min)?/i,
  ],
  absentDays: [
    /([\d,]+(?:\.\d+)?)\s*(?:days?\s*)?(?:absent|absence|absences)/i,
    /absent\s*(?:for|days?)?\s*(?:is|of|=|:)?\s*([\d,]+(?:\.\d+)?)\s*days?/i,
  ],
  requiredHoursPerDay: [
    /([\d,]+(?:\.\d+)?)\s*(?:-|\s)?hours?\s*(?:a|per)?\s*day/i,
    /(?:required|daily)\s*hours?\s*(?:is|of|=|:)?\s*([\d,]+(?:\.\d+)?)/i,
  ],
  taxRatePercent: [/([\d,]+(?:\.\d+)?)\s*%\s*(?:tax|withholding)?/i, /tax\s*(?:of|is|=|:)?\s*([\d,]+(?:\.\d+)?)\s*%/i],
  otherDeductions: [
    /(?:other\s*deductions?|sss|pag-?ibig|philhealth|loan|cash\s*advance)\s*(?:of|is|=|:)?\s*₱?\s*([\d,]+(?:\.\d+)?)/i,
  ],
  premium: [/premium\s*(?:of|is|=|:)?\s*₱?\s*([\d,]+(?:\.\d+)?)/i],
};

/** Sanity bounds — a figure outside these is a mis-parse, not a real input. */
const FIELD_BOUNDS = {
  monthlyRate: [1, 10_000_000],
  workingDaysPerMonth: [1, 31],
  lateMinutes: [0, 100_000],
  absentDays: [0, 366],
  requiredHoursPerDay: [1, 24],
  taxRatePercent: [0, 100],
  otherDeductions: [0, 10_000_000],
  premium: [0, 10_000_000],
};

/**
 * Pull whatever figures the message supplies.
 * @returns {{figures: object, found: string[]}}
 */
export function extractFigures(message) {
  const s = String(message || "");
  const figures = {};
  const found = [];

  for (const [field, patterns] of Object.entries(FIELD_PATTERNS)) {
    for (const re of patterns) {
      const m = s.match(re);
      if (!m) continue;
      const value = toNumber(m[1]);
      if (value === null) continue;
      const [min, max] = FIELD_BOUNDS[field];
      if (value < min || value > max) continue;
      figures[field] = value;
      found.push(field);
      break;
    }
  }

  // A "monthly rate" that is really the working-day count (e.g. "17 days a
  // month" also matching the loose ₱-less monthly pattern) would poison every
  // downstream figure, so drop an implausibly small rate rather than use it.
  if (figures.monthlyRate != null && figures.monthlyRate < 1000) {
    delete figures.monthlyRate;
    const i = found.indexOf("monthlyRate");
    if (i >= 0) found.splice(i, 1);
  }

  // Full-month vs one cut-off.
  if (/\bfull\s*month\b|\bwhole\s*month\b|\bentire\s*month\b/i.test(s)) figures.periodScope = "month";
  else if (/\bcut-?\s?off\b|\bhalf\s*month\b|\bsemi-?monthly\b|\b1-?15\b|\b16-?(?:30|31)\b/i.test(s)) {
    figures.periodScope = "cutoff";
  }

  return { figures, found };
}

// ── Computation ──────────────────────────────────────────────────────────────

/**
 * Work out a payroll scenario from supplied figures, filling anything missing
 * from the deployment's own settings so the answer matches what payroll would do.
 *
 * @param {object} figures  from `extractFigures`
 * @param {object} tk       resolved timekeeping settings
 * @param {object} rules    resolved payroll rules
 * @returns {object|null}   null when there is not enough to compute
 */
export function computeScenario(figures, tk, rules) {
  const monthlyRate = Number(figures.monthlyRate);
  if (!Number.isFinite(monthlyRate) || monthlyRate <= 0) return null;

  // Assumptions are recorded so the answer can state exactly what it filled in —
  // an unstated assumption is how a "verified" figure becomes wrong.
  const assumptions = [];

  const requiredHoursPerDay =
    figures.requiredHoursPerDay ?? Number(tk.requiredHoursPerDay) ?? 8;
  if (figures.requiredHoursPerDay == null) {
    assumptions.push(`${requiredHoursPerDay} required hours per day (from Payroll Settings)`);
  }

  const workingDaysPerMonth =
    figures.workingDaysPerMonth ?? Number(tk.workingDaysPerMonth) ?? 22;
  if (figures.workingDaysPerMonth == null) {
    assumptions.push(`${workingDaysPerMonth} working days per month (from Payroll Settings)`);
  }

  const effectiveTk = { ...tk, requiredHoursPerDay, workingDaysPerMonth };
  const cutoffsPerMonth = resolveCutoffsPerMonth(effectiveTk);

  // The rate ladder comes from the payroll engine itself — the same function the
  // payroll run uses — so the per-day and per-minute rates cannot diverge.
  const basis = resolveCutoffBasis(
    { salaryType: "Contract of Service", ratePerMonth: monthlyRate },
    effectiveTk,
    { workingDaysPerMonth }
  );
  if (!basis) return null;

  const periodScope = figures.periodScope || "cutoff";
  const cutoffUnits = periodScope === "month" ? cutoffsPerMonth : 1;
  const baseSalary =
    rules.salaryComputationMethod === "proportional-days"
      ? // Without a real date range there are no actual working days to count, so
        // the proportional method is expressed over a whole period.
        basis.dailyRate * (workingDaysPerMonth / cutoffsPerMonth) * cutoffUnits
      : basis.grossCutOffPay * cutoffUnits;
  if (!figures.periodScope) {
    assumptions.push(`one ${cutoffsPerMonth === 2 ? "semi-monthly " : ""}cut-off`);
  }

  const lateMinutes = Number(figures.lateMinutes) || 0;
  const absentDays = Number(figures.absentDays) || 0;
  const premium = Number(figures.premium) || 0;
  const otherDeductions = Number(figures.otherDeductions) || 0;

  // SUMMARY!G — monthly ÷ hours ÷ 60 ÷ working days × late minutes
  const lateDeduction = basis.minuteRate * lateMinutes;
  // SUMMARY!H — monthly ÷ working days × absent days
  const absenceDeduction = basis.dailyRate * absentDays;
  const attendanceDeduction = lateDeduction + absenceDeduction;

  const grossPay = baseSalary + premium;
  const netBeforeStatutory = baseSalary - attendanceDeduction; // SUMMARY!J
  const taxablePremium = rules.premiumTaxable ? premium : 0;
  const taxableIncome =
    rules.taxBase === "gross"
      ? baseSalary + taxablePremium
      : netBeforeStatutory + taxablePremium;

  const taxRatePercent = figures.taxRatePercent ?? (rules.taxEnabled ? Number(rules.taxRatePercent) || 0 : 0);
  if (figures.taxRatePercent == null && taxRatePercent > 0) {
    assumptions.push(`${taxRatePercent}% withholding tax on the ${rules.taxBase === "gross" ? "gross" : "net after attendance deductions"} (from Payroll Settings)`);
  }
  const taxAmount = Math.max(0, taxableIncome) * (taxRatePercent / 100);

  const totalDeductions = attendanceDeduction + taxAmount + otherDeductions;
  const netPay = grossPay - totalDeductions;

  return {
    inputs: {
      monthlyRate,
      workingDaysPerMonth,
      requiredHoursPerDay,
      cutoffsPerMonth,
      periodScope,
      lateMinutes,
      absentDays,
      premium,
      otherDeductions,
      taxRatePercent,
      taxBase: rules.taxBase,
      salaryComputationMethod: rules.salaryComputationMethod,
    },
    rates: {
      annualRate: money(monthlyRate * (Number(rules.annualSalaryMultiplier) || 12)),
      dailyRate: money(basis.dailyRate),
      hourlyRate: money(basis.hourlyRate),
      minuteRate: Math.round(basis.minuteRate * 10000) / 10000,
    },
    result: {
      baseSalary: money(baseSalary),
      premium: money(premium),
      grossPay: money(grossPay),
      lateDeduction: money(lateDeduction),
      absenceDeduction: money(absenceDeduction),
      attendanceDeduction: money(attendanceDeduction),
      netBeforeStatutory: money(netBeforeStatutory),
      taxableIncome: money(Math.max(0, taxableIncome)),
      taxAmount: money(taxAmount),
      otherDeductions: money(otherDeductions),
      totalDeductions: money(totalDeductions),
      netPay: money(netPay),
    },
    assumptions,
  };
}

// ── Rendering ────────────────────────────────────────────────────────────────

/**
 * The verified figures, formatted for the MODEL. It is told these are already
 * computed and must not be recalculated — the one instruction that keeps the
 * model from "helpfully" redoing the arithmetic and getting it wrong.
 */
export function scenarioToPromptBlock(s) {
  const { inputs: i, rates: r, result: x } = s;
  const lines = [
    "VERIFIED PAYROLL COMPUTATION (already computed by the payroll engine — DO NOT recalculate, restate or round these figures; explain them):",
    "",
    "Supplied / assumed inputs:",
    `  Monthly rate: ${peso(i.monthlyRate)}`,
    `  Working days per month: ${i.workingDaysPerMonth}`,
    `  Required hours per day: ${i.requiredHoursPerDay}`,
    `  Period: ${i.periodScope === "month" ? "one full month" : "one cut-off"} (${i.cutoffsPerMonth} cut-offs per month)`,
    `  Late / undertime minutes: ${i.lateMinutes}`,
    `  Absent days: ${i.absentDays}`,
    i.premium ? `  Premium: ${peso(i.premium)}` : null,
    i.otherDeductions ? `  Other deductions: ${peso(i.otherDeductions)}` : null,
    `  Tax: ${i.taxRatePercent}% of the ${i.taxBase === "gross" ? "gross" : "net after attendance deductions"}`,
    "",
    "Derived rates:",
    `  Daily rate = monthly ÷ working days = ${peso(r.dailyRate)}`,
    `  Hourly rate = daily ÷ required hours = ${peso(r.hourlyRate)}`,
    `  Per-minute rate = hourly ÷ 60 = ${peso(r.minuteRate)}`,
    "",
    "Result:",
    `  Cut-off salary = ${peso(x.baseSalary)}`,
    x.premium ? `  + Premium = ${peso(x.premium)}` : null,
    `  Gross pay = ${peso(x.grossPay)}`,
    `  − Late / undertime deduction (per-minute rate × ${i.lateMinutes} min) = ${peso(x.lateDeduction)}`,
    `  − Absence deduction (daily rate × ${i.absentDays} day(s)) = ${peso(x.absenceDeduction)}`,
    `  = Net before statutory = ${peso(x.netBeforeStatutory)}`,
    `  − Withholding tax (${i.taxRatePercent}% of ${peso(x.taxableIncome)}) = ${peso(x.taxAmount)}`,
    x.otherDeductions ? `  − Other deductions = ${peso(x.otherDeductions)}` : null,
    `  = NET PAY = ${peso(x.netPay)}`,
  ].filter(Boolean);

  if (s.assumptions.length) {
    lines.push(
      "",
      "Assumed because the user did not supply them (SAY SO in your answer):",
      ...s.assumptions.map((a) => `  • ${a}`)
    );
  }

  lines.push(
    "",
    "When answering: give the figure asked for first, then the one-line formula behind it, then the assumptions. " +
      "Remind the user these are the configured rules and that the payroll run is the record of truth."
  );

  return lines.join("\n");
}

/**
 * A directly usable answer for when no model is configured. Same figures, laid
 * out for a person rather than for a prompt.
 */
export function scenarioToUserSummary(s) {
  const { inputs: i, rates: r, result: x } = s;
  const out = [
    "Here is the computation from the figures you gave, using this system's configured payroll rules.",
    "",
    "**Rates**",
    `• Daily rate — ${peso(i.monthlyRate)} ÷ ${i.workingDaysPerMonth} working days = **${peso(r.dailyRate)}**`,
    `• Hourly rate — ${peso(r.dailyRate)} ÷ ${i.requiredHoursPerDay} hours = **${peso(r.hourlyRate)}**`,
    `• Per-minute rate — ${peso(r.hourlyRate)} ÷ 60 = **${peso(r.minuteRate)}**`,
    "",
    "**Computation**",
    `• Cut-off salary — **${peso(x.baseSalary)}**`,
  ];

  if (x.premium) out.push(`• Premium — +${peso(x.premium)} (gross ${peso(x.grossPay)})`);
  if (i.lateMinutes) {
    out.push(
      `• Late / undertime — ${peso(r.minuteRate)} × ${i.lateMinutes} min = **${peso(x.lateDeduction)}**`
    );
  }
  if (i.absentDays) {
    out.push(
      `• Absence — ${peso(r.dailyRate)} × ${i.absentDays} day${i.absentDays === 1 ? "" : "s"} = **${peso(x.absenceDeduction)}**`
    );
  }
  out.push(`• Net before tax — **${peso(x.netBeforeStatutory)}**`);
  if (x.taxAmount) {
    out.push(
      `• Withholding tax — ${i.taxRatePercent}% of ${peso(x.taxableIncome)} = **${peso(x.taxAmount)}**`
    );
  }
  if (x.otherDeductions) out.push(`• Other deductions — **${peso(x.otherDeductions)}**`);
  out.push(`• **Net pay — ${peso(x.netPay)}**`);

  if (s.assumptions.length) {
    out.push("", "**I assumed** (you did not supply these):", ...s.assumptions.map((a) => `• ${a}`));
  }

  out.push(
    "",
    "These are the rules currently configured in Settings › Payroll & Timekeeping. " +
      "The saved payroll run is the record of truth — check the employee's breakdown on Payroll Management to confirm."
  );

  return out.join("\n");
}

/**
 * One call for the assistant: detect, extract, compute, render.
 * @returns {{prompt: string, summary: string, scenario: object}|null}
 */
export function buildCalculation(message, tk, rules) {
  if (!wantsCalculation(message)) return null;
  const { figures, found } = extractFigures(message);
  // A monthly rate is the one figure nothing can be derived without.
  if (!found.includes("monthlyRate")) return null;
  const scenario = computeScenario(figures, tk, rules);
  if (!scenario) return null;
  return {
    prompt: scenarioToPromptBlock(scenario),
    summary: scenarioToUserSummary(scenario),
    scenario,
  };
}
