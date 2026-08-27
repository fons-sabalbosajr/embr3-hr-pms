import { useEffect, useState } from "react";
import axiosInstance from "../api/axiosInstance";

/**
 * The payroll rule values the UI needs in order to *display* figures
 * consistently with the server's payroll computation engine.
 *
 * WHY THIS EXISTS
 * ---------------
 * Payroll money is computed on the server (see server/utils/payrollEngine.js).
 * But the payslip screens let HR key figures in by hand and seed those fields
 * with derived defaults, and those defaults used to be hard-coded literals:
 * `monthlyRate / 2`, `/ 22`, `dailyRate / 8`, `* 0.03`. Two of them silently
 * disagreed with the engine — most importantly the 8-hour divisor, while the
 * compressed 7 AM–7 PM schedule these rules were written for is a 10-hour day,
 * which inflated every late/undertime deduction on a payslip by 25% relative to
 * the payroll register for the same employee and period.
 *
 * Every consumer now reads the same configured rules from Payroll Settings, so
 * the two surfaces cannot drift. This hook does NOT compute payroll — it only
 * supplies the divisors and rates the display layer needs.
 */
export const DEFAULT_PAYROLL_RULES = Object.freeze({
  cutoffsPerMonth: 2,
  workingDaysPerMonth: 22,
  requiredHoursPerDay: 10,
  taxEnabled: true,
  taxRatePercent: 3,
  taxBase: "net-after-attendance",
});

const CUTOFFS_BY_TYPE = { "semi-monthly": 2, monthly: 1, weekly: 4 };

/** Derive the display rules from a /settings payload. */
export const resolveRulesFromSettings = (data) => {
  const tk = data?.timekeeping || {};
  const pr = data?.payroll || {};
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    cutoffsPerMonth:
      CUTOFFS_BY_TYPE[tk.cutoffType] ||
      num(tk.cutoffsPerMonth, DEFAULT_PAYROLL_RULES.cutoffsPerMonth),
    workingDaysPerMonth: num(
      tk.workingDaysPerMonth,
      DEFAULT_PAYROLL_RULES.workingDaysPerMonth
    ),
    requiredHoursPerDay: num(
      tk.requiredHoursPerDay,
      DEFAULT_PAYROLL_RULES.requiredHoursPerDay
    ),
    // The payroll block is authoritative for tax; fall back to the legacy
    // timekeeping field for installations that predate it.
    taxEnabled: pr.taxEnabled !== false,
    taxRatePercent: Number.isFinite(Number(pr.taxRatePercent))
      ? Number(pr.taxRatePercent)
      : num(tk.taxRatePercent, DEFAULT_PAYROLL_RULES.taxRatePercent),
    taxBase: pr.taxBase || DEFAULT_PAYROLL_RULES.taxBase,
  };
};

// Settings change rarely and several payslip components mount together, so the
// resolved rules are cached for the session. `refresh()` clears it.
let cache = null;
let inFlight = null;

const fetchRules = () => {
  if (cache) return Promise.resolve(cache);
  if (!inFlight) {
    inFlight = axiosInstance
      .get("/settings")
      .then((res) => {
        cache = resolveRulesFromSettings(res.data);
        return cache;
      })
      .catch(() => DEFAULT_PAYROLL_RULES)
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
};

/** Drop the cached rules so the next consumer refetches. */
export const invalidatePayrollRules = () => {
  cache = null;
};

/**
 * @returns {{rules: typeof DEFAULT_PAYROLL_RULES, loading: boolean}}
 */
export default function usePayrollRules() {
  const [rules, setRules] = useState(cache || DEFAULT_PAYROLL_RULES);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    if (cache) return;
    let cancelled = false;
    fetchRules().then((r) => {
      if (cancelled) return;
      setRules(r);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { rules, loading };
}
