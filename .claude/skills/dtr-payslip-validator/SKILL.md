---
name: dtr-payslip-validator
description: DTRMS document generation validator for DTR forms and payslips — checks layout/print fidelity, correct attendance time population, and correct payroll value sourcing. Use when the user says "check the DTR form", "validate the payslip", "the generated DTR looks off", "check DTR printing/PDF layout", or asks to verify DTR/payslip output correctness before or after a change to generation code.
---

# DTRMS Document Generation Validator

Targeted validator for DTR form and payslip generation only. Inspect the
generation components/services directly involved (DTR view/print component,
payslip view/print component, the controllers/utils that populate them) —
do not scan unrelated modules. Preserve the existing formal document
structure; do not redesign layout unless a formatting defect is confirmed.

## A. DTR form validation
Check the rendered/generated DTR for:
- Correct employee identity on the form (name, matches the record being
  generated, no cross-employee bleed).
- Correct date range / cutoff period.
- AM and PM time-in/out placed in the correct columns.
- Totals (hours, undertime, etc.) match the underlying records, not
  independently recomputed with different logic.
- Layout: alignment, margins, font sizing, table readability, no text
  overflow/clipping/overlap, consistent spacing.
- Print/PDF fidelity: print CSS (`@media print`), page breaks, paper
  dimensions match the currently required bond paper/page format already
  used by the app — check existing print stylesheet before assuming a size.

## B. Time record population
Trace from source attendance data → DTR row:
- Date and employee matching is exact (no off-by-one date shifts, no
  employee ID mismatches).
- Attendance type maps to the correct DTR column (see the biometric mapping
  contract below — do not re-derive it here, just verify it's respected).
- No missing records silently left blank without indication, and no
  fabricated/interpolated times for missing records.
- No duplicate records double-counted into totals.
- Chronological ordering within a day is correct.

## C. Payslip validation
Check the rendered/generated payslip for:
- Employee info and payroll period are correct for the record shown.
- Basic pay, earnings, allowances, deductions, gross pay, net pay are
  **read directly from the backend payroll computation** — flag any case
  where the UI recomputes a value that the backend already returns, since
  that's a common source of drift between preview and saved data.
- Calculation consistency: gross − deductions == net, using the same
  rounding as the backend.
- Currency formatting is consistent app-wide (check existing formatter
  utils, e.g. `peso()` in `front-end/utils/exportPayroll.js`, before adding
  a new one).
- Print/PDF layout: no clipped columns, consistent with other formal
  documents in the app.

## Biometric-to-DTR mapping contract (reference, do not silently "fix" data)
Required explicit mapping — attendance type from the biometric record
determines the DTR column, **not** chronological position:

| Biometric type | DTR field       |
|---|---|
| C/In       | Clock In / Time In |
| Break Out  | Break Out |
| Break In   | Break In |
| C/Out      | Clock Out / Time Out |

Flag (don't auto-correct) ambiguous sequences unless the codebase already
defines an approved normalization rule:
- C/Out without a preceding C/In
- Break In without a preceding Break Out
- Duplicate C/In or duplicate C/Out in the same day
- Break Out after C/Out
- C/In recorded after C/Out
- Unrecognized/unknown attendance type value

## Output format
Report per check: `Location | Expected | Actual | Verdict (OK/DEFECT)`. For
each DEFECT, give the minimal fix — a layout/CSS tweak or a mapping
correction, not a structural redesign — unless the user asks for a redesign.
