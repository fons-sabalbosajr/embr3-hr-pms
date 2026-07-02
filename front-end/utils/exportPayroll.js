import * as XLSX from "xlsx";
import dayjs from "dayjs";

// Format minutes as "Xh Ym".
export const minutesToHM = (mins) => {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h}h ${r}m`;
};

// Philippine Peso formatter — always renders the ₱ symbol with 2 decimals.
export const formatPHP = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(n);
};

// Backward-compatible alias used across the payroll UI.
export const peso = formatPHP;

// Friendly labels for day types in exported reports.
const TYPE_LABELS = {
  regular: "Regular",
  nationalHoliday: "National Holiday",
  localHoliday: "Local Holiday",
  suspension: "Suspension Day",
  training: "Training",
  wfh: "Work From Home",
  restDay: "Rest Day",
  absent: "Absent",
  incomplete: "Incomplete DTR",
};

const cutoffLabel = (meta) => {
  const c = meta?.cutoff;
  if (!c) return "";
  const s = c.start ? dayjs(c.start).format("MMM D, YYYY") : "";
  const e = c.end ? dayjs(c.end).format("MMM D, YYYY") : "";
  return c.label ? `${c.label} (${s} – ${e})` : `${s} – ${e}`;
};

/**
 * Export payroll rows to an Excel workbook (summary + optional per-day sheets).
 * @param {Array} rows - computed payroll rows
 * @param {object} meta - result meta (cutoff, settings)
 */
export function exportPayrollToExcel(rows, meta) {
  const wb = XLSX.utils.book_new();

  const summary = rows.map((r) => ({
    "Employee No.": r.empNo || "",
    Name: r.name || "",
    Position: r.position || "",
    Division: r.division || "",
    "Section/Unit": r.sectionOrUnit || "",
    "Salary Type": r.salaryType || "",
    "Monthly Rate": r.monthlyRate ?? "",
    "Working Days": r.numWorkingDays ?? "",
    "Rendered (h)": r.totalRenderedMinutes != null ? (r.totalRenderedMinutes / 60).toFixed(2) : "",
    "Late (min)": r.lateMinutes ?? "",
    "Undertime (min)": r.undertimeMinutes ?? "",
    "Overtime (min)": r.overtimeMinutes ?? "",
    Absent: r.absentDays ?? "",
    Incomplete: r.incompleteDays ?? "",
    Holidays: r.holidayDays ?? "",
    Trainings: r.trainingDays ?? "",
    "Deduction (min)": r.totalDeductionMinutes ?? "",
    Factor: r.factor ?? "",
    "Cut-off Base": r.cutoffBaseSalary ?? "",
    Gross: r.grossCutoffSalary ?? "",
    [`Tax (${r.taxRatePercent ?? 0}%)`]: r.taxAmount ?? "",
    Net: r.netCutoffSalary ?? "",
    Status: r.disabled ? "NO SALARY RATE" : "OK",
  }));

  const ws = XLSX.utils.json_to_sheet(summary, { origin: "A3" });
  XLSX.utils.sheet_add_aoa(
    ws,
    [["Payroll Summary"], [`Cut-off: ${cutoffLabel(meta)}`]],
    { origin: "A1" }
  );
  XLSX.utils.book_append_sheet(wb, ws, "Summary");

  const fname = `Payroll_${dayjs().format("YYYYMMDD_HHmm")}.xlsx`;
  XLSX.writeFile(wb, fname);
}

/** Export a single employee's per-day breakdown to Excel. */
export function exportEmployeePayrollToExcel(row, meta) {
  const wb = XLSX.utils.book_new();
  const days = (row.days || []).map((d) => ({
    Date: d.date,
    Day: d.weekday || d.weekdayShort,
    Type: `${TYPE_LABELS[d.type] || d.type}${d.label ? ` - ${d.label}` : ""}`,
    "Reference / Details": d.detail || "",
    "Time In": d.timeIn || "",
    "Break Out": d.breakOut || "",
    "Break In": d.breakIn || "",
    "Time Out": d.timeOut || "",
    "Rendered (min)": d.renderedMinutes,
    "Deduction (min)": d.deductionMinutes,
    "Late (min)": d.lateMinutes,
    Remarks: d.remarks || (d.incomplete ? "Incomplete" : d.excused ? "Excused" : ""),
  }));
  const ws = XLSX.utils.json_to_sheet(days, { origin: "A4" });
  XLSX.utils.sheet_add_aoa(
    ws,
    [
      [`${row.name} — Rendered Hours`],
      [`Cut-off: ${cutoffLabel(meta)}`],
      [`Net cut-off pay: ${peso(row.netPay ?? row.netCutoffSalary)}`],
    ],
    { origin: "A1" }
  );
  XLSX.utils.book_append_sheet(wb, ws, "Daily");
  const fname = `Payroll_${(row.name || "employee").replace(/[^\w]+/g, "_")}_${dayjs().format("YYYYMMDD")}.xlsx`;
  XLSX.writeFile(wb, fname);
}
