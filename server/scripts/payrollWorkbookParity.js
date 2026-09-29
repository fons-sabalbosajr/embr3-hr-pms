/**
 * PAYROLL ENGINE vs THE REFERENCE WORKBOOK
 * ========================================
 *   node scripts/payrollWorkbookParity.js [path/to/workbook.xlsx]
 *
 * Read-only. Runs every worked example in feature/payroll computation.xlsx
 * through utils/payrollEngine.js and compares each figure with the workbook's
 * cached result:
 *   DTR      per-day rendered time and deduction minutes, and the cut-off total
 *   SUMMARY  cut-off salary, late, absence, net, 3% tax, net after tax
 *   PREMIUM  premium and premium after tax
 *   Fund 101 / ERF / PER SECTION / PER FUND SOURCE — every IF / MAX / ×12 /
 *            difference formula, using that formula's own cell references
 * Run it after any change to the engine or to the payroll defaults. Exits 1 on
 * a mismatch. Uses SheetJS from front-end/node_modules (not a server dep).
 * Prints cell references and numbers only, never names.
 */
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";
import * as E from "../utils/payrollEngine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const XLSX = createRequire(path.join(ROOT, "front-end", "package.json"))("xlsx");
const WORKBOOK = process.argv[2] || path.join(ROOT, "feature", "payroll computation.xlsx");
const wb = XLSX.readFile(WORKBOOK, { cellFormula: true });

let checks = 0;
const fails = [];
const near = (a, b, tol = 0.011) => Math.abs(Number(a) - Number(b)) <= tol;
const check = (where, what, engine, workbook, tol) => {
  checks++;
  const ok = typeof workbook === "string" ? engine === workbook : near(engine, workbook, tol);
  if (!ok) fails.push(`${where} ${what}: engine=${engine} workbook=${workbook}`);
};
const cell = (ws, a) => ws[a];
const val = (ws, a) => ws[a]?.v;

const tk0 = E.resolveTimekeepingSettings(null);
const pr = E.resolvePayrollSettings(null);
const at = (day, min) => (min == null ? null : new Date(`2026-06-${String(day).padStart(2, "0")}T${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}:00+08:00`));
const FULL = { in: 420, bo: 720, bi: 780, out: 1140 };
const punch = (day, p) => ({ timeIn: at(day, p.in), breakOut: at(day, p.bo), breakIn: at(day, p.bi), timeOut: at(day, p.out) });
const cutoff = { start: "2026-06-01T00:00:00+08:00", end: "2026-06-15T23:59:59+08:00" };
const WORKDAYS = [1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 15];

console.log("Payroll settings in effect:", JSON.stringify({
  salaryComputationMethod: pr.salaryComputationMethod, taxBase: pr.taxBase, taxEnabled: pr.taxEnabled,
  taxRatePercent: pr.taxRatePercent, premiumRatePercent: pr.premiumRatePercent, premiumTaxable: pr.premiumTaxable,
  workingDaysBasis: pr.workingDaysBasis, requiredHoursPerDay: tk0.requiredHoursPerDay,
}));

// ── 1. DTR sheet: per-day rendered hours and deduction minutes ──────────────
{
  const ws = wb.Sheets["DTR"];
  const punchesByDate = new Map();
  const statusByDate = new Map();
  const seen = new Set();
  for (let r = 3; r <= 11; r++) {
    const day = Number(String(val(ws, `A${r}`)).match(/(\d+),/)[1]);
    seen.add(day);
    const b = val(ws, `B${r}`);
    const key = `2026-06-${String(day).padStart(2, "0")}`;
    if (typeof b === "string") {
      // ABSENT / Holiday marker rows: rendered 0 / 10:00 and no minute deduction.
      statusByDate.set(key, b.toUpperCase());
      check(`DTR!F${r}`, "rendered (marker)", /HOLIDAY/i.test(b) ? 600 : 0, Math.round(val(ws, `F${r}`) * 1440));
      continue;
    }
    const m = (c) => Math.round(val(ws, `${c}${r}`) * 1440);
    const p = { in: m("B"), bo: m("C"), bi: m("D"), out: m("E") };
    punchesByDate.set(key, punch(day, p));
    const d = E.computeDay(punch(day, p), tk0);
    check(`DTR!F${r}`, "rendered min", d.renderedMinutes, Math.round(val(ws, `F${r}`) * 1440), 0);
    check(`DTR!G${r}`, "deduction min", d.deductionMinutes, val(ws, `G${r}`), 0.001);
  }
  // Working days the sheet leaves out get a full, on-time day so the cut-off
  // total isolates exactly the sheet's rows.
  for (const day of WORKDAYS) if (!seen.has(day)) punchesByDate.set(`2026-06-${String(day).padStart(2, "0")}`, punch(day, FULL));
  const res = E.computeEmployeePayroll({
    employee: { empId: "T-DTR", name: "DTR sheet" }, punchesByDate, statusByDate,
    salary: { salaryType: "Regular", basicSalary: 24304 }, tk: tk0, pr, cutoff,
  });
  check("DTR!G12", "cut-off late minutes total", res.lateMinutes, val(ws, "G12"), 0.001);
  check("DTR", "absent days (June 11 ABSENT)", res.absentDays, 1, 0);
}

// ── 2. SUMMARY sheet: cut-off salary, late, absent, net, tax ───────────────
{
  const ws = wb.Sheets["SUMMARY"];
  for (const r of [3, 4, 5, 6, 7, 8, 11, 12, 13, 14]) {
    const monthly = val(ws, `C${r}`);
    const wdpm = val(ws, `E${r}`);
    const late = Number(val(ws, `F${r}`) || 0);
    const absent = Number(cell(ws, `H${r}`).f.match(/\*(\d+(?:\.\d+)?)\s*$/)[1]);
    const punchesByDate = new Map();
    const statusByDate = new Map();
    let lateLeft = late;
    WORKDAYS.forEach((day, i) => {
      const key = `2026-06-${String(day).padStart(2, "0")}`;
      if (i < absent) { statusByDate.set(key, "ABSENT"); return; }
      // Shortfall = 600 − rendered. Arriving at 8:00 and leaving at 19:00 renders
      // exactly 10 h, so each minute after 8:00 is one minute of shortfall.
      const shift = Math.min(lateLeft, 200);
      lateLeft -= shift;
      punchesByDate.set(key, punch(day, { ...FULL, in: 480 + shift }));
    });
    const tk = { ...tk0, workingDaysPerMonth: wdpm };
    const res = E.computeEmployeePayroll({
      employee: { empId: `T-S${r}`, name: `SUMMARY row ${r}` }, punchesByDate, statusByDate,
      salary: { salaryType: "Regular", basicSalary: monthly }, tk, pr, cutoff,
    });
    const J = val(ws, `D${r}`) - val(ws, `I${r}`);
    check(`SUMMARY!D${r}`, "cut-off salary", res.grossPay, val(ws, `D${r}`));
    check(`SUMMARY!F${r}`, "late minutes", res.lateMinutes, late, 0);
    check(`SUMMARY!G${r}`, "late deduction", res.lateDeduction, val(ws, `G${r}`));
    check(`SUMMARY!H${r}`, "absence deduction", res.absenceDeduction, val(ws, `H${r}`));
    check(`SUMMARY!I${r}`, "attendance deduction", res.attendanceDeduction, val(ws, `I${r}`));
    if (cell(ws, `J${r}`)) check(`SUMMARY!J${r}`, "net salary", res.grossPay - res.attendanceDeduction, val(ws, `J${r}`));
    if (cell(ws, `K${r}`)) {
      // K3 stores the tax; K4:K8 store net-after-tax (known workbook inconsistency).
      const kIsTax = /^J\d+\*0\.03$/.test(cell(ws, `K${r}`).f.replace(/\s/g, ""));
      if (kIsTax) check(`SUMMARY!K${r}`, "tax 3%", res.taxAmount, val(ws, `K${r}`));
      else check(`SUMMARY!K${r}`, "net after tax", res.netPay, val(ws, `K${r}`));
      check(`SUMMARY row ${r}`, "tax = 3% of net salary", res.taxAmount, J * 0.03);
    }
    if (cell(ws, `L${r}`) && /^J\d+-K\d+$/.test(cell(ws, `L${r}`).f.replace(/\s/g, ""))) {
      check(`SUMMARY!L${r}`, "net after tax", res.netPay, val(ws, `L${r}`));
    }
  }
}

// ── 3. PREMIUM sheet ──────────────────────────────────────────────────────
{
  const ws = wb.Sheets["PREMIUM"];
  for (const r of [3, 4]) {
    const amounts = "BCDEFGHIJKLM".split("").map((c) => val(ws, `${c}${r}`)).filter((v) => typeof v === "number");
    const p = E.computePremiumAccrual(amounts, pr);
    check(`PREMIUM!N${r}`, "premium 20%", p.premium, val(ws, `N${r}`));
    check(`PREMIUM!O${r}`, "premium after 3% tax", p.premiumAfterTax, val(ws, `O${r}`));
  }
}

// ── 4. Salary tables: every IF / MAX / *12 / difference formula, checked
//    against the engine with the formula's own cell references as inputs.
for (const sheet of ["Fund 101", "ERF", "PER SECTION-101 (2)", "FUND101 PER FUND SOURCE (2)"]) {
  const ws = wb.Sheets[sheet];
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const num = (a) => (typeof ws[a]?.v === "number" ? ws[a].v : 0);
  const annualSrc = (a) => ws[a]?.f?.replace(/\s/g, "").match(/^\(?([A-Z]+\d+)\*12\)?$/)?.[1];
  const byKind = { higher: 0, equivalent: 0, annual: 0, difference: 0 };
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const a = XLSX.utils.encode_cell({ r: R, c: C });
      const c = ws[a];
      if (!c?.f) continue;
      const f = c.f.replace(/\s/g, "");
      let m;
      if ((m = f.match(/^IF\(([A-Z]+\d+)>([A-Z]+\d+),"(\d+)","(\d+)"\)$/))) {
        const eq = E.computeSalaryEquivalence({ currentSalary: num(m[1]), proposedSalary: num(m[2]) }, pr);
        check(`${sheet}!${a}`, "higher value", eq.higherValue === "current" ? m[3] : m[4], String(c.v));
        byKind.higher++;
      } else if ((m = f.match(/^MAX\(([A-Z]+\d+),([A-Z]+\d+)\)$/))) {
        const eq = E.computeSalaryEquivalence({ currentSalary: num(m[1]), proposedSalary: num(m[2]) }, pr);
        check(`${sheet}!${a}`, "equivalent", eq.equivalentSalary, c.v);
        byKind.equivalent++;
      } else if ((m = f.match(/^\(?([A-Z]+\d+)\*12\)?$/))) {
        const eq = E.computeSalaryEquivalence({ currentSalary: num(m[1]), proposedSalary: 0 }, pr);
        check(`${sheet}!${a}`, "annual", eq.currentAnnualSalary, c.v);
        byKind.annual++;
      } else if ((m = f.match(/^([A-Z]+\d+)-([A-Z]+\d+)$/))) {
        const cur = annualSrc(m[1]);
        const prop = annualSrc(m[2]);
        if (!cur || !prop) continue; // not an annual-difference cell
        const eq = E.computeSalaryEquivalence({ currentSalary: num(cur), proposedSalary: num(prop) }, pr);
        check(`${sheet}!${a}`, "annual difference", eq.annualDifference, c.v);
        byKind.difference++;
      }
    }
  }
  console.log(`${sheet}: ${JSON.stringify(byKind)}`);
}

console.log(`\n${checks} checks, ${fails.length} mismatches`);
for (const f of fails) console.log("  MISMATCH", f);
if (fails.length) process.exitCode = 1;
