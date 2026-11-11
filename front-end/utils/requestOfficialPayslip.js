/**
 * Payslips issued from a payslip request, in the OFFICIAL format: the same
 * Regular / Contract generators the Generate Payslip page uses (letterhead,
 * Payslip No., both pay periods, "Prepared by" box).
 *
 * Input is the `official` object the server computes for a month
 * (server/controllers/payslipSelfServiceController.js → computeOfficialPayslip):
 *   { empType, salaryType, name, empId, position, monthlyRate, allowances,
 *     cutoffs: [{ startDate, endDate, earned, deductions:[{name,amount}], ... } × 2] }
 */
import { buildPaySlipDoc } from "./generatePaySlipContract.js";
import { buildPaySlipDocRegular } from "./generatePaySlipRegular.js";

// The Contract form has four deduction rows per pay period and two free rows
// for allowances; anything beyond is folded into one line so no amount is lost.
const CONTRACT_DEDUCTION_ROWS = 4;
const CONTRACT_ALLOWANCE_ROWS = 2;

const sum = (items) => items.reduce((s, i) => s + (Number(i.amount) || 0), 0);

function fitRows(items, rows, otherLabel) {
  if (items.length <= rows) return items;
  const rest = items.slice(rows - 1);
  return [...items.slice(0, rows - 1), { name: otherLabel, amount: Math.round(sum(rest) * 100) / 100 }];
}

export const isRegularPayslip = (official) =>
  /regular/i.test(official?.empType || "") || /regular/i.test(official?.salaryType || "");

/** Map the server's computation onto the payslipData the official generators read. */
export function toOfficialPayslipData(official) {
  const [first, second] = official.cutoffs;
  const base = {
    name: official.name,
    empId: official.empId,
    position: official.position,
    empType: official.empType,
    cutOffStartDate: first.startDate,
    cutOffEndDate: second.endDate,
  };
  const totalDeductions = Number(first.totalDeductions || 0) + Number(second.totalDeductions || 0);
  const allowances = official.allowances || [];

  if (isRegularPayslip(official)) {
    const tag = (cutoff) => (d) => ({ type: d.name, amount: d.amount, cutoff });
    // Allowances are released with the first pay period, as PERA/ACA defaults to on the Generate Payslip page.
    const incentives = allowances.map(tag(1));
    return {
      ...base,
      grossIncome: {
        monthlySalary: official.monthlyRate,
        grossAmountEarned: Number(first.earned || 0) + Number(second.earned || 0),
        firstEarned: first.earned,
        secondEarned: second.earned,
      },
      deductions: [...first.deductions.map(tag(1)), ...second.deductions.map(tag(2))],
      incentives,
      totalDeductions,
      firstCutOffNetPay: Number(first.netPay || 0) + sum(incentives),
      secondCutOffNetPay: Number(second.netPay || 0),
      netPay: Number(first.netPay || 0) + Number(second.netPay || 0) + sum(incentives),
      secondPeriodEarned: second.earned,
    };
  }

  const tag = (cutoff) => (d) => ({ name: d.name, amount: d.amount, cutoff });
  const incentives = fitRows(allowances, CONTRACT_ALLOWANCE_ROWS, "Other allowances").map(tag(1));
  return {
    ...base,
    grossIncome: {
      monthlySalary: official.monthlyRate,
      rate: first.earned,
      earnPeriod: first.earned,
    },
    secondPeriodRatePerMonth: official.monthlyRate,
    secondPeriodEarnedForPeriod: second.earned,
    deductions: [
      ...fitRows(first.deductions, CONTRACT_DEDUCTION_ROWS, "Other deductions").map(tag(1)),
      ...fitRows(second.deductions, CONTRACT_DEDUCTION_ROWS, "Other deductions").map(tag(2)),
    ],
    incentives,
    totalDeductions,
    netPay: Number(first.netPay || 0) + Number(second.netPay || 0) + sum(incentives),
  };
}

/** Build the official payslip for a whole month; returns the jsPDF document. */
export function buildOfficialRequestPayslip(official, payslipNo) {
  const data = toOfficialPayslipData(official);
  return isRegularPayslip(official)
    ? buildPaySlipDocRegular(data, payslipNo, true)
    : buildPaySlipDoc(data, payslipNo, true);
}

export const officialPayslipFilename = (official) =>
  `Payslip_${String(official.name || "employee").replace(/[^\w.-]+/g, "_")}_${official.period}.pdf`;
