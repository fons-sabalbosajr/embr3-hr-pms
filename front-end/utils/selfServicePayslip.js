/**
 * Employee payslip PDF for the self-service download on the request portal.
 *
 * Built from the payslip object the server returns after the download code is
 * verified (server/controllers/payslipSelfServiceController.js → toPayslip):
 * the payroll engine's figures for the month plus the employee's incentives.
 * Deliberately employee-facing only — no HR override audit, no internal notes.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import dayjs from "dayjs";
import { buildOfficialRequestPayslip, officialPayslipFilename } from "./requestOfficialPayslip.js";

const NAVY = [0, 21, 41];
const BRAND = [0, 61, 107];
const HEAD_FILL = [232, 240, 248];

// jsPDF's built-in fonts have no peso glyph, so amounts use "PHP".
const php = (n) =>
  `PHP ${(Number(n) || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const safe = (s) => String(s || "").replace(/[^\w.-]+/g, "_");

function section(doc, y, title, rows, totalLabel, total, color) {
  autoTable(doc, {
    startY: y,
    margin: { left: 40, right: 40 },
    head: [[title, "Amount"]],
    body: [
      ...(rows.length ? rows.map((r) => [r.name, php(r.amount)]) : [["None", php(0)]]),
      ...(totalLabel ? [[totalLabel, php(total)]] : []),
    ],
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 4, lineColor: [210, 218, 228], lineWidth: 0.5, textColor: 30 },
    headStyles: { fillColor: HEAD_FILL, textColor: BRAND, fontStyle: "bold" },
    columnStyles: { 1: { halign: "right", cellWidth: 140 } },
    didParseCell: (d) => {
      if (totalLabel && d.section === "body" && d.row.index === d.table.body.length - 1) {
        d.cell.styles.fontStyle = "bold";
        if (color) d.cell.styles.textColor = color;
      }
    },
  });
  return doc.lastAutoTable.finalY + 12;
}

/**
 * Build one payslip; returns the jsPDF document.
 * `issuedBy: "HR"` changes the footer for a payslip HR sends from the request.
 */
export function buildSelfServicePayslip(p, { issuedBy = "self-service" } = {}) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();

  // Header band
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, w, 78, "F");
  doc.setFillColor(...BRAND);
  doc.rect(0, 74, w, 4, "F");
  doc.setTextColor(255);
  doc.setFont("helvetica", "normal").setFontSize(9);
  doc.text("DENR · ENVIRONMENTAL MANAGEMENT BUREAU, REGION III", 40, 30);
  doc.setFont("helvetica", "bold").setFontSize(18);
  doc.text("PAYSLIP", 40, 54);
  doc.setFont("helvetica", "normal").setFontSize(10);
  doc.text(p.periodLabel, w - 40, 36, { align: "right" });
  doc.setFontSize(8);
  doc.text(`Ref. ${p.reference}`, w - 40, 52, { align: "right" });

  // Employee block
  autoTable(doc, {
    startY: 96,
    margin: { left: 40, right: 40 },
    body: [
      ["Employee", p.employee.name || "—", "Employee ID", p.employee.empId || "—"],
      ["Position", p.employee.position || "—", "Employment", p.employee.empType || "—"],
      [
        "Division / Section",
        [p.employee.division, p.employee.sectionOrUnit].filter(Boolean).join(" / ") || "—",
        "Monthly rate",
        php(p.monthlyRate),
      ],
      [
        "Attendance",
        `${p.attendance.daysPresent} of ${p.attendance.workingDays} working days present`,
        "Absent / Late",
        `${p.attendance.absentDays} day(s) / ${p.attendance.lateMinutes} min`,
      ],
    ],
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 4, lineColor: [210, 218, 228], lineWidth: 0.5, textColor: 30 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 92, fillColor: [246, 248, 251], textColor: BRAND },
      2: { fontStyle: "bold", cellWidth: 86, fillColor: [246, 248, 251], textColor: BRAND },
    },
  });
  let y = doc.lastAutoTable.finalY + 16;

  const earnings = [
    { name: "Basic pay for the period", amount: p.basePay },
    ...(Number(p.premium) ? [{ name: "Premium", amount: p.premium }] : []),
  ];
  y = section(doc, y, "EARNINGS", earnings, "Gross pay", p.grossPay);
  y = section(doc, y, "DEDUCTIONS", p.deductions, "Total deductions", p.totalDeductions, [207, 19, 34]);
  if (p.incentives.length) {
    y = section(doc, y, "INCENTIVES & ALLOWANCES", p.incentives, "Total incentives", p.totalIncentives, [56, 158, 13]);
  }

  // Net pay
  doc.setFillColor(240, 249, 235);
  doc.setDrawColor(183, 235, 143);
  doc.roundedRect(40, y, w - 80, 46, 6, 6, "FD");
  doc.setTextColor(...NAVY).setFont("helvetica", "bold").setFontSize(11);
  doc.text("NET PAY", 56, y + 28);
  doc.setFontSize(16).setTextColor(56, 120, 13);
  doc.text(php(p.netPay), w - 56, y + 30, { align: "right" });
  y += 66;

  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
  const note = doc.splitTextToSize(
    "Computed by the DTR Management System from your time records and the deductions and incentives on your record at the time of download. " +
      "This is a system-generated copy and needs no signature. For corrections, contact the HR office.",
    w - 80
  );
  doc.text(note, 40, Math.min(y, h - 70));
  doc.setFontSize(7).setTextColor(140);
  doc.text(
    issuedBy === "HR"
      ? `Issued ${dayjs(p.generatedAt).format("MMM D, YYYY h:mm A")} by the HR Personnel Unit · records checked by VERA`
      : `Downloaded ${dayjs(p.generatedAt).format("MMM D, YYYY h:mm A")} · checked by VERA`,
    40,
    h - 28
  );
  return doc;
}

/**
 * Build and save one payslip PDF. Uses the official payslip form (the Generate
 * Payslip page's format, with its Payslip No.) whenever the server sent it, and
 * this summary layout only as a fallback.
 */
export function downloadSelfServicePayslip(p) {
  if (p.official?.cutoffs?.length === 2) {
    buildOfficialRequestPayslip(p.official, p.official.payslipNo).save(officialPayslipFilename(p.official));
    return;
  }
  const doc = buildSelfServicePayslip(p);
  doc.save(`Payslip_${safe(p.employee.name)}_${p.period}.pdf`);
}
