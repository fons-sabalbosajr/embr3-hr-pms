/**
 * PAYROLL REPORTS — PDF + DOCX
 * ============================
 * Four report types, each in both formats:
 *   A. Employee Payroll Slip  — one employee, full breakdown
 *   B. Payroll Register       — every employee in the period
 *   C. Payroll Summary        — totals for the period
 *   D. Override Report        — every HR adjustment, system vs override vs final
 *
 * REPORTS NEVER RECOMPUTE PAYROLL. Every figure printed here comes from the
 * payroll result produced by the server's payroll computation engine
 * (`server/utils/payrollEngine.js`). If a number looks wrong, the fix belongs in
 * the engine, not here.
 *
 * PDF uses the project's existing jsPDF + jspdf-autotable stack; DOCX uses the
 * dependency-free writer in `utils/docxWriter.js`.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import dayjs from "dayjs";

import {
  createDocx,
  downloadDocx,
  heading as dHeading,
  paragraph as dPara,
  table as dTable,
  spacer as dSpacer,
  pageBreak as dPageBreak,
  bodyWidth as dBodyWidth,
} from "./docxWriter.js";

// ── Formatting ───────────────────────────────────────────────────────────────

const REPORT_DEFAULTS = {
  organizationName: "Environmental Management Bureau",
  officeName: "Region III",
  headerNote: "",
  footerNote: "",
  preparedByLabel: "Prepared by",
  reviewedByLabel: "Reviewed by",
  approvedByLabel: "Approved by",
  preparedByName: "",
  reviewedByName: "",
  approvedByName: "",
  dateFormat: "MMMM D, YYYY",
  currencySymbol: "PHP ",
};

const resolveReportSettings = (meta) => ({
  ...REPORT_DEFAULTS,
  ...(meta?.payrollRules?.report || meta?.report || {}),
});

/** Money, without a currency glyph (the prefix is a report setting). */
const amt = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const money = (v, cfg) => (Number.isFinite(Number(v)) ? `${cfg.currencySymbol}${amt(v)}` : "—");

const mins = (v) => {
  const m = Math.max(0, Math.round(Number(v) || 0));
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};

const int = (v) => String(Math.round(Number(v) || 0));

const periodLabel = (meta, cfg) => {
  const c = meta?.cutoff;
  if (!c?.start || !c?.end) return "—";
  const s = dayjs(c.start);
  const e = dayjs(c.end);
  const f = cfg.dateFormat;
  return `${s.format(f)} – ${e.format(f)}`;
};

const STATUS_LABELS = {
  draft: "Draft",
  calculated: "Calculated",
  under_review: "Under Review",
  adjusted: "Adjusted",
  approved: "Approved",
  locked: "Locked",
  finalized: "Finalized",
};
export const statusLabel = (s) => STATUS_LABELS[s] || (s ? String(s) : "—");

const safeFile = (s) => String(s || "report").replace(/[^\w.-]+/g, "_").slice(0, 80);

/** Build the earnings / deductions / final lines for one employee. */
function slipLines(row, cfg) {
  const earnings = [
    ["Cut-off Salary", money(row.baseSalary, cfg)],
    ...(Number(row.premium) ? [["Premium", money(row.premium, cfg)]] : []),
    ["Gross Pay", money(row.grossPay, cfg)],
  ];

  // Paid non-working days are itemised so a full cut-off salary paid against a
  // small number of present days is self-explanatory on the printed slip.
  const paidNonWork = [
    ["Holidays", row.holidayDays],
    ["Suspensions of Work", row.suspensionDays],
    ["Official Training", row.trainingDays],
    ["CTO / Offset", row.ctoDays],
    ["RSO / Official Business", row.rsoDays],
    ["Approved Leave", row.leaveDays],
    ["Work From Home", row.wfhDays],
  ].filter(([, n]) => Number(n) > 0);

  const attendance = [
    ["Working Days in Period", int(row.numWorkingDays)],
    ["Days Present", int(row.daysPresent)],
    ["Paid Non-Working Days", int(row.paidExcusedDays)],
    ...paidNonWork.map(([label, n]) => [`    ${label}`, int(n)]),
    ["Absent Days", int(row.absentDays)],
    ["Incomplete DTR Days", int(row.incompleteDays)],
    ["Late / Undertime", `${int(row.lateMinutes)} min (${mins(row.lateMinutes)})`],
    ["Rendered Hours", mins(row.totalRenderedMinutes)],
  ];

  const deductions = [
    ["Late / Undertime Deduction", money(row.lateDeduction, cfg)],
    ["Absence Deduction", money(row.absenceDeduction, cfg)],
    ...(row.deductions || []).map((d) => [
      `${d.name}${d.method === "percentage" ? ` (${d.rate}%)` : ""}`,
      money(d.appliedAmount, cfg),
    ]),
    [
      row.taxExempt
        ? "Withholding Tax (exempt)"
        : `Withholding Tax (${row.taxRatePercent || 0}%)`,
      money(row.taxAmount, cfg),
    ],
    ["Total Deductions", money(row.totalDeductions, cfg)],
  ];

  const final = [
    ["Gross Pay", money(row.grossPay, cfg)],
    ["Total Deductions", money(row.totalDeductions, cfg)],
    ["NET PAY", money(row.netPay, cfg)],
  ];

  return { earnings, attendance, deductions, final };
}

// ═════════════════════════════════════════════════════════════════════════════
// PDF
// ═════════════════════════════════════════════════════════════════════════════

const PDF_HEAD_FILL = [217, 226, 243];
const PDF_ACCENT = [31, 56, 100];

/** Draw the organization header and return the next free Y. */
function pdfHeader(doc, cfg, title, subtitle) {
  const w = doc.internal.pageSize.getWidth();
  let y = 34;
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...PDF_ACCENT);
  doc.text(cfg.organizationName.toUpperCase(), w / 2, y, { align: "center" });
  y += 13;
  if (cfg.officeName) {
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(60);
    doc.text(cfg.officeName, w / 2, y, { align: "center" });
    y += 12;
  }
  if (cfg.headerNote) {
    doc.setFontSize(8).setTextColor(110);
    doc.text(cfg.headerNote, w / 2, y, { align: "center" });
    y += 11;
  }
  y += 4;
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(20);
  doc.text(title, w / 2, y, { align: "center" });
  y += 13;
  if (subtitle) {
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(80);
    doc.text(subtitle, w / 2, y, { align: "center" });
    y += 12;
  }
  doc.setDrawColor(190).setLineWidth(0.6);
  doc.line(36, y, w - 36, y);
  return y + 14;
}

/** Signature block + footer note + page numbers on every page. */
function pdfFooter(doc, cfg, startY) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  let y = Math.min(startY + 16, h - 90);

  const blocks = [
    [cfg.preparedByLabel, cfg.preparedByName],
    [cfg.reviewedByLabel, cfg.reviewedByName],
    [cfg.approvedByLabel, cfg.approvedByName],
  ].filter(([label]) => label);

  const colW = (w - 72) / blocks.length;
  doc.setFontSize(8).setTextColor(70);
  blocks.forEach(([label, name], i) => {
    const x = 36 + i * colW;
    doc.setFont("helvetica", "normal");
    doc.text(`${label}:`, x, y);
    doc.setDrawColor(150).setLineWidth(0.5);
    doc.line(x, y + 26, x + colW - 22, y + 26);
    if (name) {
      doc.setFont("helvetica", "bold").setTextColor(30);
      doc.text(String(name), x, y + 24);
      doc.setFont("helvetica", "normal").setTextColor(70);
    }
  });

  const total = doc.internal.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(130);
    if (cfg.footerNote) doc.text(cfg.footerNote, 36, h - 22);
    doc.text(
      `Generated ${dayjs().format("MMM D, YYYY h:mm A")}  ·  Page ${p} of ${total}`,
      w - 36,
      h - 22,
      { align: "right" }
    );
  }
}

/** Two-column label/value table used by the payroll slip. */
function pdfKeyValue(doc, startY, title, rows, { width, x, emphasizeLast } = {}) {
  autoTable(doc, {
    startY,
    margin: { left: x ?? 36, right: 36 },
    tableWidth: width,
    head: [[title, ""]],
    body: rows,
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 3.2, lineColor: [190, 190, 190], lineWidth: 0.4 },
    headStyles: { fillColor: PDF_HEAD_FILL, textColor: 20, fontStyle: "bold", fontSize: 8.5 },
    columnStyles: { 1: { halign: "right", cellWidth: 90 } },
    didParseCell: (data) => {
      if (
        emphasizeLast &&
        data.section === "body" &&
        data.row.index === rows.length - 1
      ) {
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fillColor = [242, 242, 242];
      }
    },
  });
  return doc.lastAutoTable.finalY;
}

/**
 * A. Employee Payroll Slip (PDF).
 * @param {object} row  payroll result for one employee
 * @param {object} meta payroll run meta (cutoff + payrollRules)
 */
export function payrollSlipPdf(row, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  const y = drawSlip(doc, row, meta, cfg);
  pdfFooter(doc, cfg, y);
  const name = `Payroll-Slip_${safeFile(row.name)}_${safeFile(periodLabel(meta, cfg))}.pdf`;
  if (download) doc.save(name);
  return doc;
}

/**
 * Render one payroll slip into an existing jsPDF document.
 * Shared by the single-slip export and the batch export.
 * @returns {number} the Y coordinate after the last block
 */
function drawSlip(doc, row, meta, cfg) {
  const w = doc.internal.pageSize.getWidth();
  const half = (w - 72 - 12) / 2;

  let y = pdfHeader(doc, cfg, "EMPLOYEE PAYROLL SLIP", periodLabel(meta, cfg));

  // Employee identity
  autoTable(doc, {
    startY: y,
    margin: { left: 36, right: 36 },
    body: [
      ["Employee", row.name || "—", "Employee No.", row.empNo || row.empId || "—"],
      ["Position", row.position || row.designation || "—", "Employment Type", row.empType || row.salaryType || "—"],
      ["Division / Section", [row.division, row.sectionOrUnit].filter(Boolean).join(" / ") || "—", "Assignment", row.assignment || "—"],
      ["Fund", row.fund || "—", "TIN / SSS", [row.tin, row.sss].filter(Boolean).join(" / ") || "—"],
      ["Monthly Rate", money(row.monthlyRate, cfg), "Payroll Status", statusLabel(row.payrollStatus)],
    ],
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 3.2, lineColor: [190, 190, 190], lineWidth: 0.4 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 96, fillColor: [248, 249, 251] },
      2: { fontStyle: "bold", cellWidth: 96, fillColor: [248, 249, 251] },
    },
  });
  y = doc.lastAutoTable.finalY + 12;

  const { earnings, attendance, deductions, final } = slipLines(row, cfg);

  const yEarn = pdfKeyValue(doc, y, "EARNINGS", earnings, { x: 36, width: half, emphasizeLast: true });
  const yAtt = pdfKeyValue(doc, y, "ATTENDANCE", attendance, { x: 36 + half + 12, width: half });
  y = Math.max(yEarn, yAtt) + 12;

  y = pdfKeyValue(doc, y, "DEDUCTIONS", deductions, { emphasizeLast: true }) + 12;
  y = pdfKeyValue(doc, y, "NET PAY", final, { emphasizeLast: true });

  // HR overrides — System / Override / Final / Difference
  if (row.overrides?.length) {
    y += 14;
    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [["HR Override", "System", "Override", "Final", "Difference", "Reason", "By", "When"]],
      body: row.overrides.map((o) => [
        o.label || o.field,
        o.kind === "money" ? money(o.systemValue, cfg) : int(o.systemValue),
        o.kind === "money" ? money(o.overrideValue, cfg) : int(o.overrideValue),
        o.kind === "money" ? money(o.finalValue, cfg) : int(o.finalValue),
        o.kind === "money" ? money(o.difference, cfg) : int(o.difference),
        o.reason || "—",
        o.changedByName || "—",
        o.changedAt ? dayjs(o.changedAt).format("MMM D, YYYY h:mm A") : "—",
      ]),
      theme: "grid",
      styles: { fontSize: 7, cellPadding: 2.6, lineColor: [190, 190, 190], lineWidth: 0.4 },
      headStyles: { fillColor: [255, 241, 214], textColor: 20, fontStyle: "bold" },
      columnStyles: {
        1: { halign: "right" }, 2: { halign: "right" },
        3: { halign: "right" }, 4: { halign: "right" },
      },
    });
    y = doc.lastAutoTable.finalY;
  }

  // Approval trail
  if (row.approvedByName || row.lockedByName) {
    y += 12;
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(90);
    const bits = [];
    if (row.approvedByName)
      bits.push(`Approved by ${row.approvedByName}${row.approvedAt ? ` on ${dayjs(row.approvedAt).format(cfg.dateFormat)}` : ""}`);
    if (row.lockedByName)
      bits.push(`Locked by ${row.lockedByName}${row.lockedAt ? ` on ${dayjs(row.lockedAt).format(cfg.dateFormat)}` : ""}`);
    doc.text(bits.join("   ·   "), 36, y);
  }

  return y;
}

/** B. Payroll Register (PDF) — landscape, one row per employee. */
export function payrollRegisterPdf(rows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  let y = pdfHeader(doc, cfg, "PAYROLL REGISTER", periodLabel(meta, cfg));

  const active = rows.filter((r) => !r.disabled);
  const sum = (fn) => active.reduce((s, r) => s + (Number(fn(r)) || 0), 0);

  autoTable(doc, {
    startY: y,
    margin: { left: 28, right: 28 },
    head: [[
      "#", "Employee", "Position", "Fund", "Monthly", "Cut-off",
      "WD", "Pres.", "Late (min)", "Late Ded.", "Absent", "Absence Ded.",
      "Premium", "Other Ded.", "Tax", "Gross", "Net Pay", "Status",
    ]],
    body: rows.map((r, i) => [
      i + 1,
      `${r.name || "—"}\n${r.empNo || r.empId || ""}`,
      r.position || r.designation || "—",
      r.fund || "—",
      r.disabled ? "—" : amt(r.monthlyRate),
      r.disabled ? "—" : amt(r.baseSalary),
      int(r.numWorkingDays),
      int(r.daysPresent),
      r.disabled ? "—" : int(r.lateMinutes),
      r.disabled ? "—" : amt(r.lateDeduction),
      int(r.absentDays),
      r.disabled ? "—" : amt(r.absenceDeduction),
      r.disabled ? "—" : amt(r.premium),
      r.disabled ? "—" : amt(r.otherDeductions),
      r.disabled ? "—" : amt(r.taxAmount),
      r.disabled ? "—" : amt(r.grossPay),
      r.disabled ? "NO RATE" : amt(r.netPay),
      r.hasOverrides ? `${statusLabel(r.payrollStatus)} *` : statusLabel(r.payrollStatus),
    ]),
    foot: [[
      { content: `TOTALS (${active.length} employees)`, colSpan: 4, styles: { halign: "left" } },
      amt(sum((r) => r.monthlyRate)),
      amt(sum((r) => r.baseSalary)),
      "", "",
      int(sum((r) => r.lateMinutes)),
      amt(sum((r) => r.lateDeduction)),
      int(sum((r) => r.absentDays)),
      amt(sum((r) => r.absenceDeduction)),
      amt(sum((r) => r.premium)),
      amt(sum((r) => r.otherDeductions)),
      amt(sum((r) => r.taxAmount)),
      amt(sum((r) => r.grossPay)),
      amt(sum((r) => r.netPay)),
      "",
    ]],
    theme: "grid",
    styles: { fontSize: 6.4, cellPadding: 2.2, lineColor: [195, 195, 195], lineWidth: 0.35, overflow: "linebreak" },
    headStyles: { fillColor: PDF_HEAD_FILL, textColor: 20, fontStyle: "bold", fontSize: 6.4, halign: "center" },
    footStyles: { fillColor: [242, 242, 242], textColor: 20, fontStyle: "bold", fontSize: 6.4 },
    columnStyles: {
      0: { cellWidth: 16, halign: "right" },
      1: { cellWidth: 106 },
      2: { cellWidth: 92 },
      3: { cellWidth: 40 },
      4: { halign: "right" }, 5: { halign: "right" },
      6: { halign: "right", cellWidth: 22 }, 7: { halign: "right", cellWidth: 26 },
      8: { halign: "right" }, 9: { halign: "right" },
      10: { halign: "right", cellWidth: 32 }, 11: { halign: "right" },
      12: { halign: "right" }, 13: { halign: "right" }, 14: { halign: "right" },
      15: { halign: "right" }, 16: { halign: "right", fontStyle: "bold" },
      17: { cellWidth: 46 },
    },
    didParseCell: (d) => {
      if (d.section === "body" && rows[d.row.index]?.disabled) {
        d.cell.styles.textColor = [150, 30, 30];
      }
    },
  });
  y = doc.lastAutoTable.finalY;

  if (rows.some((r) => r.hasOverrides)) {
    y += 10;
    doc.setFont("helvetica", "italic").setFontSize(7).setTextColor(120);
    doc.text("* Contains one or more HR overrides — see the Override Report for details.", 28, y);
  }

  pdfFooter(doc, cfg, y);
  if (download) doc.save(`Payroll-Register_${safeFile(periodLabel(meta, cfg))}.pdf`);
  return doc;
}

/** C. Payroll Summary (PDF) — period totals, with a per-section breakdown. */
export function payrollSummaryPdf(rows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  let y = pdfHeader(doc, cfg, "PAYROLL SUMMARY", periodLabel(meta, cfg));

  const active = rows.filter((r) => !r.disabled);
  const sum = (fn) => active.reduce((s, r) => s + (Number(fn(r)) || 0), 0);

  y = pdfKeyValue(doc, y, "TOTALS", [
    ["Employees in period", int(rows.length)],
    ["Computable employees", int(active.length)],
    ["Without an encoded rate", int(rows.length - active.length)],
    ["Employees with HR overrides", int(rows.filter((r) => r.hasOverrides).length)],
    ["Paid Holidays (employee-days)", int(sum((r) => r.holidayDays))],
    ["Suspensions of Work (employee-days)", int(sum((r) => r.suspensionDays))],
    ["Paid Non-Working Days (total)", int(sum((r) => r.paidExcusedDays))],
    ["Gross Payroll", money(sum((r) => r.grossPay), cfg)],
    ["Total Premium", money(sum((r) => r.premium), cfg)],
    ["Late / Undertime Deductions", money(sum((r) => r.lateDeduction), cfg)],
    ["Absence Deductions", money(sum((r) => r.absenceDeduction), cfg)],
    ["Other Deductions", money(sum((r) => r.otherDeductions), cfg)],
    ["Total Withholding Tax", money(sum((r) => r.taxAmount), cfg)],
    ["Total Deductions", money(sum((r) => r.totalDeductions), cfg)],
    ["NET PAYROLL", money(sum((r) => r.netPay), cfg)],
  ], { emphasizeLast: true }) + 16;

  // Per-section breakdown
  const bySection = new Map();
  for (const r of active) {
    const key = r.sectionOrUnit || r.division || "(unassigned)";
    const cur = bySection.get(key) || { key, n: 0, gross: 0, ded: 0, tax: 0, net: 0 };
    cur.n += 1;
    cur.gross += Number(r.grossPay) || 0;
    cur.ded += Number(r.totalDeductions) || 0;
    cur.tax += Number(r.taxAmount) || 0;
    cur.net += Number(r.netPay) || 0;
    bySection.set(key, cur);
  }
  const sections = [...bySection.values()].sort((a, b) => a.key.localeCompare(b.key));

  autoTable(doc, {
    startY: y,
    margin: { left: 36, right: 36 },
    head: [["Section / Unit", "Employees", "Gross", "Deductions", "Tax", "Net Pay"]],
    body: sections.map((s) => [s.key, int(s.n), amt(s.gross), amt(s.ded), amt(s.tax), amt(s.net)]),
    foot: [[
      "TOTAL",
      int(active.length),
      amt(sum((r) => r.grossPay)),
      amt(sum((r) => r.totalDeductions)),
      amt(sum((r) => r.taxAmount)),
      amt(sum((r) => r.netPay)),
    ]],
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 3, lineColor: [190, 190, 190], lineWidth: 0.4 },
    headStyles: { fillColor: PDF_HEAD_FILL, textColor: 20, fontStyle: "bold" },
    footStyles: { fillColor: [242, 242, 242], textColor: 20, fontStyle: "bold" },
    columnStyles: {
      1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" },
      4: { halign: "right" }, 5: { halign: "right" },
    },
  });
  y = doc.lastAutoTable.finalY;

  // Exceptions — payroll failures are always stated, never hidden.
  const exceptions = meta?.exceptions || [];
  if (exceptions.length) {
    y += 14;
    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [["Exception", "Employee", "Detail"]],
      body: exceptions.map((e) => [e.severity === "error" ? "ERROR" : "Warning", e.name || "—", e.message]),
      theme: "grid",
      styles: { fontSize: 7, cellPadding: 2.6, lineColor: [200, 180, 180], lineWidth: 0.4, overflow: "linebreak" },
      headStyles: { fillColor: [253, 226, 226], textColor: 20, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 52 }, 1: { cellWidth: 110 } },
    });
    y = doc.lastAutoTable.finalY;
  }

  pdfFooter(doc, cfg, y);
  if (download) doc.save(`Payroll-Summary_${safeFile(periodLabel(meta, cfg))}.pdf`);
  return doc;
}

/** D. Override Report (PDF). */
export function payrollOverrideReportPdf(overrideRows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  let y = pdfHeader(doc, cfg, "PAYROLL OVERRIDE REPORT", periodLabel(meta, cfg));

  if (!overrideRows.length) {
    doc.setFont("helvetica", "italic").setFontSize(9).setTextColor(110);
    doc.text("No HR overrides were recorded for this payroll period.", 28, y + 6);
    pdfFooter(doc, cfg, y + 6);
    if (download) doc.save(`Payroll-Overrides_${safeFile(periodLabel(meta, cfg))}.pdf`);
    return doc;
  }

  autoTable(doc, {
    startY: y,
    margin: { left: 28, right: 28 },
    head: [["#", "Employee", "Position", "Field", "System", "Override", "Final", "Difference", "Reason", "HR User", "Date / Time"]],
    body: overrideRows.map((o, i) => [
      i + 1,
      `${o.name || "—"}\n${o.empNo || o.empId || ""}`,
      o.position || "—",
      o.label || o.field,
      amt(o.systemValue),
      amt(o.overrideValue),
      amt(o.finalValue),
      amt(o.difference),
      o.reason || "—",
      o.changedByName || "—",
      o.changedAt ? dayjs(o.changedAt).format("MMM D, YYYY h:mm A") : "—",
    ]),
    foot: [[
      { content: "TOTAL NET EFFECT", colSpan: 7, styles: { halign: "right" } },
      amt(overrideRows.reduce((s, o) => s + (Number(o.difference) || 0), 0)),
      "", "", "",
    ]],
    theme: "grid",
    styles: { fontSize: 7, cellPadding: 2.6, lineColor: [195, 195, 195], lineWidth: 0.35, overflow: "linebreak" },
    headStyles: { fillColor: [255, 241, 214], textColor: 20, fontStyle: "bold" },
    footStyles: { fillColor: [242, 242, 242], textColor: 20, fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 18, halign: "right" },
      1: { cellWidth: 116 },
      2: { cellWidth: 100 },
      3: { cellWidth: 96 },
      4: { halign: "right" }, 5: { halign: "right" },
      6: { halign: "right" }, 7: { halign: "right", fontStyle: "bold" },
      9: { cellWidth: 78 }, 10: { cellWidth: 88 },
    },
  });

  pdfFooter(doc, cfg, doc.lastAutoTable.finalY);
  if (download) doc.save(`Payroll-Overrides_${safeFile(periodLabel(meta, cfg))}.pdf`);
  return doc;
}

// ═════════════════════════════════════════════════════════════════════════════
// DOCX
// ═════════════════════════════════════════════════════════════════════════════

/** Organization header block shared by every DOCX report. */
function docxHeader(cfg, title, subtitle) {
  const out = [
    dPara(cfg.organizationName.toUpperCase(), { bold: true, size: 12, align: "center", color: "1F3864", spaceAfter: 1 }),
  ];
  if (cfg.officeName) out.push(dPara(cfg.officeName, { size: 9.5, align: "center", spaceAfter: 1 }));
  if (cfg.headerNote) out.push(dPara(cfg.headerNote, { size: 8.5, align: "center", color: "666666", spaceAfter: 1 }));
  out.push(dPara(title, { bold: true, size: 13, align: "center", spaceBefore: 6, spaceAfter: 1 }));
  if (subtitle) out.push(dPara(subtitle, { size: 9.5, align: "center", color: "555555" }));
  out.push(dPara("", { size: 1, border: true, spaceAfter: 6 }));
  return out;
}

/** Signature block + footer note. */
function docxFooter(cfg, orientation = "portrait") {
  const blocks = [
    [cfg.preparedByLabel, cfg.preparedByName],
    [cfg.reviewedByLabel, cfg.reviewedByName],
    [cfg.approvedByLabel, cfg.approvedByName],
  ].filter(([l]) => l);

  const out = [dSpacer(14)];
  if (blocks.length) {
    out.push(
      dTable({
        columns: blocks.map(([label]) => ({ title: `${label}:`, width: 1, align: "left" })),
        rows: [
          blocks.map(() => ({ value: "" })),
          blocks.map(([, name]) => ({ value: name || "____________________", bold: !!name })),
        ],
        headerFill: "FFFFFF",
        totalWidth: dBodyWidth(orientation),
      })
    );
  }
  out.push(
    dPara(
      `${cfg.footerNote ? `${cfg.footerNote}   ·   ` : ""}Generated ${dayjs().format("MMMM D, YYYY h:mm A")}`,
      { size: 7.5, color: "888888", spaceBefore: 8 }
    )
  );
  return out;
}

/** Label/value table for DOCX. */
const docxKeyValue = (title, rows, orientation = "portrait", width) =>
  dTable({
    columns: [
      { title, width: 3 },
      { title: "", width: 2, align: "right" },
    ],
    rows: rows.map(([k, v], i) => [
      { value: k, bold: i === rows.length - 1 },
      { value: v, align: "right", bold: i === rows.length - 1 },
    ]),
    totalWidth: width || dBodyWidth(orientation),
  });

/**
 * The DOCX body of one payroll slip. Shared by the single-slip export and the
 * batch export so both render identically.
 */
function slipChildren(row, meta, cfg, { addPageBreak = false } = {}) {
  const { earnings, attendance, deductions, final } = slipLines(row, cfg);
  const W = dBodyWidth("portrait");

  const children = [
    ...docxHeader(cfg, "EMPLOYEE PAYROLL SLIP", periodLabel(meta, cfg)),
    dTable({
      columns: [
        { title: "Employee", width: 1 }, { title: "", width: 2 },
        { title: "", width: 1 }, { title: "", width: 2 },
      ],
      rows: [
        [{ value: "Employee", bold: true }, row.name || "—", { value: "Employee No.", bold: true }, row.empNo || row.empId || "—"],
        [{ value: "Position", bold: true }, row.position || row.designation || "—", { value: "Type", bold: true }, row.empType || row.salaryType || "—"],
        [{ value: "Division / Section", bold: true }, [row.division, row.sectionOrUnit].filter(Boolean).join(" / ") || "—", { value: "Assignment", bold: true }, row.assignment || "—"],
        [{ value: "Fund", bold: true }, row.fund || "—", { value: "TIN / SSS", bold: true }, [row.tin, row.sss].filter(Boolean).join(" / ") || "—"],
        [{ value: "Monthly Rate", bold: true }, money(row.monthlyRate, cfg), { value: "Payroll Status", bold: true }, statusLabel(row.payrollStatus)],
      ],
      headerFill: "FFFFFF",
      totalWidth: W,
    }),
    dSpacer(8),
    dHeading("EARNINGS", { level: 2 }),
    docxKeyValue("Earning", earnings, "portrait", W),
    dSpacer(8),
    dHeading("ATTENDANCE", { level: 2 }),
    docxKeyValue("Item", attendance, "portrait", W),
    dSpacer(8),
    dHeading("DEDUCTIONS", { level: 2 }),
    docxKeyValue("Deduction", deductions, "portrait", W),
    dSpacer(8),
    dHeading("NET PAY", { level: 2 }),
    docxKeyValue("Item", final, "portrait", W),
  ];

  if (row.overrides?.length) {
    children.push(
      dSpacer(10),
      dHeading("HR OVERRIDES", { level: 2, color: "9C5700" }),
      dTable({
        columns: [
          { title: "Field", width: 2 },
          { title: "System", width: 1.2, align: "right" },
          { title: "Override", width: 1.2, align: "right" },
          { title: "Final", width: 1.2, align: "right" },
          { title: "Difference", width: 1.2, align: "right" },
          { title: "Reason", width: 2.4 },
          { title: "By", width: 1.4 },
          { title: "When", width: 1.6 },
        ],
        rows: row.overrides.map((o) => [
          o.label || o.field,
          { value: o.kind === "money" ? money(o.systemValue, cfg) : int(o.systemValue), align: "right" },
          { value: o.kind === "money" ? money(o.overrideValue, cfg) : int(o.overrideValue), align: "right" },
          { value: o.kind === "money" ? money(o.finalValue, cfg) : int(o.finalValue), align: "right" },
          { value: o.kind === "money" ? money(o.difference, cfg) : int(o.difference), align: "right" },
          o.reason || "—",
          o.changedByName || "—",
          o.changedAt ? dayjs(o.changedAt).format("MMM D, YYYY h:mm A") : "—",
        ]),
        headerFill: "FFF1D6",
        totalWidth: W,
      })
    );
  }

  if (row.approvedByName || row.lockedByName) {
    const bits = [];
    if (row.approvedByName)
      bits.push(`Approved by ${row.approvedByName}${row.approvedAt ? ` on ${dayjs(row.approvedAt).format(cfg.dateFormat)}` : ""}`);
    if (row.lockedByName)
      bits.push(`Locked by ${row.lockedByName}${row.lockedAt ? ` on ${dayjs(row.lockedAt).format(cfg.dateFormat)}` : ""}`);
    children.push(dPara(bits.join("   ·   "), { size: 8, color: "666666", spaceBefore: 8 }));
  }

  children.push(...docxFooter(cfg, "portrait"));
  if (addPageBreak) children.push(dPageBreak());
  return children;
}

/** A. Employee Payroll Slip (DOCX). */
export function payrollSlipDocx(row, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const blob = createDocx({
    sections: [{ orientation: "portrait", children: slipChildren(row, meta, cfg) }],
  });
  const name = `Payroll-Slip_${safeFile(row.name)}_${safeFile(periodLabel(meta, cfg))}.docx`;
  if (download) downloadDocx(blob, name);
  return blob;
}

/** B. Payroll Register (DOCX) — landscape. */
export function payrollRegisterDocx(rows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const W = dBodyWidth("landscape");
  const active = rows.filter((r) => !r.disabled);
  const sum = (fn) => active.reduce((s, r) => s + (Number(fn(r)) || 0), 0);

  const columns = [
    { title: "#", width: 0.4, align: "right" },
    { title: "Employee", width: 2.6 },
    { title: "Position", width: 2.2 },
    { title: "Fund", width: 1 },
    { title: "Monthly", width: 1.2, align: "right" },
    { title: "Cut-off", width: 1.2, align: "right" },
    { title: "WD", width: 0.5, align: "right" },
    { title: "Late min", width: 0.8, align: "right" },
    { title: "Late Ded.", width: 1.1, align: "right" },
    { title: "Abs.", width: 0.5, align: "right" },
    { title: "Absence Ded.", width: 1.2, align: "right" },
    { title: "Premium", width: 1.1, align: "right" },
    { title: "Other Ded.", width: 1.1, align: "right" },
    { title: "Tax", width: 1, align: "right" },
    { title: "Gross", width: 1.2, align: "right" },
    { title: "Net Pay", width: 1.3, align: "right" },
    { title: "Status", width: 1.1 },
  ];

  const children = [
    ...docxHeader(cfg, "PAYROLL REGISTER", periodLabel(meta, cfg)),
    dTable({
      columns,
      rows: rows.map((r, i) => [
        { value: i + 1, align: "right" },
        `${r.name || "—"}${r.empNo || r.empId ? ` (${r.empNo || r.empId})` : ""}`,
        r.position || r.designation || "—",
        r.fund || "—",
        { value: r.disabled ? "—" : amt(r.monthlyRate), align: "right" },
        { value: r.disabled ? "—" : amt(r.baseSalary), align: "right" },
        { value: int(r.numWorkingDays), align: "right" },
        { value: r.disabled ? "—" : int(r.lateMinutes), align: "right" },
        { value: r.disabled ? "—" : amt(r.lateDeduction), align: "right" },
        { value: int(r.absentDays), align: "right" },
        { value: r.disabled ? "—" : amt(r.absenceDeduction), align: "right" },
        { value: r.disabled ? "—" : amt(r.premium), align: "right" },
        { value: r.disabled ? "—" : amt(r.otherDeductions), align: "right" },
        { value: r.disabled ? "—" : amt(r.taxAmount), align: "right" },
        { value: r.disabled ? "—" : amt(r.grossPay), align: "right" },
        { value: r.disabled ? "NO RATE" : amt(r.netPay), align: "right", bold: true },
        r.hasOverrides ? `${statusLabel(r.payrollStatus)} *` : statusLabel(r.payrollStatus),
      ]),
      footer: [
        { value: "" },
        { value: `TOTALS (${active.length})` },
        { value: "" },
        { value: "" },
        { value: amt(sum((r) => r.monthlyRate)), align: "right" },
        { value: amt(sum((r) => r.baseSalary)), align: "right" },
        { value: "" },
        { value: int(sum((r) => r.lateMinutes)), align: "right" },
        { value: amt(sum((r) => r.lateDeduction)), align: "right" },
        { value: int(sum((r) => r.absentDays)), align: "right" },
        { value: amt(sum((r) => r.absenceDeduction)), align: "right" },
        { value: amt(sum((r) => r.premium)), align: "right" },
        { value: amt(sum((r) => r.otherDeductions)), align: "right" },
        { value: amt(sum((r) => r.taxAmount)), align: "right" },
        { value: amt(sum((r) => r.grossPay)), align: "right" },
        { value: amt(sum((r) => r.netPay)), align: "right" },
        { value: "" },
      ],
      totalWidth: W,
    }),
  ];

  if (rows.some((r) => r.hasOverrides)) {
    children.push(
      dPara("* Contains one or more HR overrides — see the Override Report for details.", {
        size: 7.5,
        italic: true,
        color: "888888",
        spaceBefore: 6,
      })
    );
  }
  children.push(...docxFooter(cfg, "landscape"));

  const blob = createDocx({ sections: [{ orientation: "landscape", children }] });
  if (download) downloadDocx(blob, `Payroll-Register_${safeFile(periodLabel(meta, cfg))}.docx`);
  return blob;
}

/** C. Payroll Summary (DOCX). */
export function payrollSummaryDocx(rows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const W = dBodyWidth("portrait");
  const active = rows.filter((r) => !r.disabled);
  const sum = (fn) => active.reduce((s, r) => s + (Number(fn(r)) || 0), 0);

  const bySection = new Map();
  for (const r of active) {
    const key = r.sectionOrUnit || r.division || "(unassigned)";
    const cur = bySection.get(key) || { key, n: 0, gross: 0, ded: 0, tax: 0, net: 0 };
    cur.n += 1;
    cur.gross += Number(r.grossPay) || 0;
    cur.ded += Number(r.totalDeductions) || 0;
    cur.tax += Number(r.taxAmount) || 0;
    cur.net += Number(r.netPay) || 0;
    bySection.set(key, cur);
  }

  const children = [
    ...docxHeader(cfg, "PAYROLL SUMMARY", periodLabel(meta, cfg)),
    docxKeyValue(
      "Total",
      [
        ["Employees in period", int(rows.length)],
        ["Computable employees", int(active.length)],
        ["Without an encoded rate", int(rows.length - active.length)],
        ["Employees with HR overrides", int(rows.filter((r) => r.hasOverrides).length)],
        ["Paid Holidays (employee-days)", int(sum((r) => r.holidayDays))],
        ["Suspensions of Work (employee-days)", int(sum((r) => r.suspensionDays))],
        ["Paid Non-Working Days (total)", int(sum((r) => r.paidExcusedDays))],
        ["Gross Payroll", money(sum((r) => r.grossPay), cfg)],
        ["Total Premium", money(sum((r) => r.premium), cfg)],
        ["Late / Undertime Deductions", money(sum((r) => r.lateDeduction), cfg)],
        ["Absence Deductions", money(sum((r) => r.absenceDeduction), cfg)],
        ["Other Deductions", money(sum((r) => r.otherDeductions), cfg)],
        ["Total Withholding Tax", money(sum((r) => r.taxAmount), cfg)],
        ["Total Deductions", money(sum((r) => r.totalDeductions), cfg)],
        ["NET PAYROLL", money(sum((r) => r.netPay), cfg)],
      ],
      "portrait",
      W
    ),
    dSpacer(10),
    dHeading("BY SECTION / UNIT", { level: 2 }),
    dTable({
      columns: [
        { title: "Section / Unit", width: 3 },
        { title: "Employees", width: 1, align: "right" },
        { title: "Gross", width: 1.4, align: "right" },
        { title: "Deductions", width: 1.4, align: "right" },
        { title: "Tax", width: 1.2, align: "right" },
        { title: "Net Pay", width: 1.4, align: "right" },
      ],
      rows: [...bySection.values()]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((s) => [
          s.key,
          { value: int(s.n), align: "right" },
          { value: amt(s.gross), align: "right" },
          { value: amt(s.ded), align: "right" },
          { value: amt(s.tax), align: "right" },
          { value: amt(s.net), align: "right" },
        ]),
      footer: [
        { value: "TOTAL" },
        { value: int(active.length), align: "right" },
        { value: amt(sum((r) => r.grossPay)), align: "right" },
        { value: amt(sum((r) => r.totalDeductions)), align: "right" },
        { value: amt(sum((r) => r.taxAmount)), align: "right" },
        { value: amt(sum((r) => r.netPay)), align: "right" },
      ],
      totalWidth: W,
    }),
  ];

  const exceptions = meta?.exceptions || [];
  if (exceptions.length) {
    children.push(
      dSpacer(10),
      dHeading("EXCEPTIONS", { level: 2, color: "C00000" }),
      dTable({
        columns: [
          { title: "Severity", width: 1 },
          { title: "Employee", width: 2 },
          { title: "Detail", width: 5 },
        ],
        rows: exceptions.map((e) => [
          e.severity === "error" ? "ERROR" : "Warning",
          e.name || "—",
          e.message,
        ]),
        headerFill: "FDE2E2",
        totalWidth: W,
      })
    );
  }

  children.push(...docxFooter(cfg, "portrait"));
  const blob = createDocx({ sections: [{ orientation: "portrait", children }] });
  if (download) downloadDocx(blob, `Payroll-Summary_${safeFile(periodLabel(meta, cfg))}.docx`);
  return blob;
}

/** D. Override Report (DOCX) — landscape. */
export function payrollOverrideReportDocx(overrideRows, meta, { download = true } = {}) {
  const cfg = resolveReportSettings(meta);
  const W = dBodyWidth("landscape");

  const children = [...docxHeader(cfg, "PAYROLL OVERRIDE REPORT", periodLabel(meta, cfg))];

  if (!overrideRows.length) {
    children.push(
      dPara("No HR overrides were recorded for this payroll period.", {
        italic: true,
        color: "777777",
      })
    );
  } else {
    children.push(
      dTable({
        columns: [
          { title: "#", width: 0.4, align: "right" },
          { title: "Employee", width: 2.4 },
          { title: "Position", width: 2 },
          { title: "Field", width: 1.8 },
          { title: "Original", width: 1.2, align: "right" },
          { title: "Override", width: 1.2, align: "right" },
          { title: "Final", width: 1.2, align: "right" },
          { title: "Difference", width: 1.2, align: "right" },
          { title: "Reason", width: 2.6 },
          { title: "HR User", width: 1.5 },
          { title: "Date / Time", width: 1.7 },
        ],
        rows: overrideRows.map((o, i) => [
          { value: i + 1, align: "right" },
          `${o.name || "—"}${o.empNo || o.empId ? ` (${o.empNo || o.empId})` : ""}`,
          o.position || "—",
          o.label || o.field,
          { value: amt(o.systemValue), align: "right" },
          { value: amt(o.overrideValue), align: "right" },
          { value: amt(o.finalValue), align: "right" },
          { value: amt(o.difference), align: "right", bold: true },
          o.reason || "—",
          o.changedByName || "—",
          o.changedAt ? dayjs(o.changedAt).format("MMM D, YYYY h:mm A") : "—",
        ]),
        footer: [
          { value: "" }, { value: "" }, { value: "" }, { value: "" }, { value: "" },
          { value: "" },
          { value: "TOTAL NET EFFECT", align: "right" },
          {
            value: amt(overrideRows.reduce((s, o) => s + (Number(o.difference) || 0), 0)),
            align: "right",
          },
          { value: "" }, { value: "" }, { value: "" },
        ],
        headerFill: "FFF1D6",
        totalWidth: W,
      })
    );
  }

  children.push(...docxFooter(cfg, "landscape"));
  const blob = createDocx({ sections: [{ orientation: "landscape", children }] });
  if (download) downloadDocx(blob, `Payroll-Overrides_${safeFile(periodLabel(meta, cfg))}.docx`);
  return blob;
}

/**
 * Batch payroll slips — one page per employee, in a single file.
 * @param {'pdf'|'docx'} format
 */
export function payrollSlipsBatch(rows, meta, format = "pdf") {
  const cfg = resolveReportSettings(meta);
  const printable = rows.filter((r) => !r.disabled);
  if (!printable.length) return null;

  if (format === "docx") {
    // One document, one slip per page.
    const children = printable.flatMap((row, i) =>
      slipChildren(row, meta, cfg, { addPageBreak: i < printable.length - 1 })
    );
    const blob = createDocx({ sections: [{ orientation: "portrait", children }] });
    downloadDocx(blob, `Payroll-Slips_${safeFile(periodLabel(meta, cfg))}.docx`);
    return blob;
  }

  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  let y = 0;
  printable.forEach((row, i) => {
    if (i > 0) doc.addPage();
    y = drawSlip(doc, row, meta, cfg);
  });
  pdfFooter(doc, cfg, y);
  doc.save(`Payroll-Slips_${safeFile(periodLabel(meta, cfg))}.pdf`);
  return doc;
}
