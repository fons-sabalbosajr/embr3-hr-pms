# DTRMS HR user guide

How-to help for DTRMS (Daily Time Record Management System, EMB Region III HR), for signed-in DTRMS HR staff and operators. Each section answers one question and names the page, tab and buttons to use. Originally exported from the retired built-in VERA (server/utils/veraKnowledge.js); this file is now the source.

## Navigation

### What can I do in the DTRMS and where is everything?

The system has five main areas:
1. **Employees** — employee profiles (General Information) and pay rates (Salary Information).
2. **Daily Time Record** — upload biometric logs, review and correct time records, and generate DTR forms.
3. **Payroll › Payroll Management** — compute, review, adjust, approve and lock payroll for a cut-off, and produce payroll reports.
4. **DTR Reports** — payslips, payroll signatories and system reports.
5. **Settings** — payroll and timekeeping rules, deductions, and user access.
Holidays & Suspensions and Trainings are separate pages; what you record there feeds straight into payroll.

Search terms: navigate, where, menu, overview, modules, areas, what can i do, getting started, sections.

### What is the correct order of work for a cut-off?

Work in this order — each step depends on the one before it:
1. **Employees › Salary Information** — every employee needs a monthly rate, or payroll is disabled for them.
2. **Holidays & Suspensions** — record any declared holiday or suspension of work in the period.
3. **Trainings** — record attendance for official trainings.
4. **DTR › Biometric Logs** — upload the biometric file for the cut-off.
5. **DTR › Generate DTR** — run Fill Time Records (Flash Fill) to complete days the scanner missed, then correct anything left in View DTR.
6. **Payroll › Payroll Management** — select the cut-off, Generate Payroll, review, adjust if needed, Save, Approve, Lock.
7. **Reports** — payroll register, summary, payroll slips and the override report.

Search terms: order, sequence, workflow, steps, process, first, before, start, procedure, how to run payroll.

## Daily Time Record

### How do I upload biometric logs for a cut-off?

Go to **DTR › Biometric Logs** and upload the export from the biometric device. The upload is attached to a DTR record with a cut-off date range, which is the same record you later pick in Payroll Management. After uploading, open **DTR › Generate DTR** and select that record to see per-employee coverage. If Payroll Management warns that no biometric records were found for the period, the cut-off you selected does not match the range you uploaded.

Search terms: upload, biometric, logs, import, device, dat, file, cutoff record, dtr record, attendance data.

### What is Flash Fill / Fill Time Records and when should I use it?

Flash Fill (the **Fill Time Records** tool on DTR › Generate DTR) completes days where the biometric scan is missing or incomplete. For each employee it re-searches the biometric logs for the days that have no Time In or no Time Out and saves the punches it finds.

Use it right after uploading, before generating DTR forms or running payroll. It is safe to re-run — it only touches days that are still incomplete. Payroll uses filled days exactly as the printed DTR form does, and Payroll Management shows how many days came from a fill (the **Records** column and the *filled* tag in the header), so you can always see which figures rest on a fill rather than a raw scan.

Search terms: flash fill, fill time records, auto fill, autofill, fill, missing punches, incomplete, complete days, bulk fill, re-run.

### Why is an employee absent in payroll when they were present?

A working day only counts as rendered when all four punches are present (Time In, Break Out, Break In, Time Out). A day missing any of them is treated as a full-day deduction. The usual causes, in order of likelihood:
1. The scan is incomplete — run **Fill Time Records** on DTR › Generate DTR.
2. Still incomplete after filling — correct the day by hand in **DTR › View Daily Time Record**.
3. The day was deliberately left **blank** so the employee can hand-write it. Blank days carry no times, so payroll deducts them; Payroll Management flags this as an exception.
4. The day should be paid without attendance — mark it CTO, RSO, Holiday or Leave in View DTR and payroll will pay it.
5. The employee's biometric ID does not match their profile — check the employee's ID and alternate IDs.

Search terms: absent, present, wrong, missing, why absent, shows absent, deducted, incomplete, no record, not counted, punch missing.

### How do I correct a wrong or missing time record?

Open **DTR › View Daily Time Record**, select the employee and the DTR record, then edit the day. You can:
• type the correct Time In / Break Out / Break In / Time Out — this is a manual correction and it overrides the scan;
• set a **work status** (ABSENT, HOLIDAY, RSO, CTO, Leave, Wellness) to say how the day should be treated;
• leave the day **blank** so the employee writes it on the printed form.

Corrections flow into both the generated DTR form and payroll, so you only need to fix a day once.

Search terms: correct, edit, fix, change time, manual, view dtr, wrong time, encode, adjust time, amend.

### What do the day markers ABSENT, HOLIDAY, RSO, CTO and Wellness mean?

These are the work statuses you can type on a day in View DTR, and payroll honours each one:
• **ABSENT** — without pay. A full day is deducted.
• **HOLIDAY** — with pay, credited as a full rendered day.
• **RSO** — Regional Special Order / official business. With pay.
• **CTO** (also *Offset*) — compensatory time off. With pay.
• **SUSPENSION** — suspension of work. With pay.
• **WELLNESS** — wellness programme. With pay.
• **LEAVE** — approved vacation or sick leave. With pay.

Everything except ABSENT is paid without requiring attendance. An administrator can change any of these treatments in Settings › Payroll & Timekeeping › Attendance.

Search terms: status, marker, absent, holiday, rso, cto, offset, wellness, leave, suspension, with pay, without pay, day type, codes.

### How do I generate and print DTR forms?

Go to **DTR › Generate DTR**, choose the DTR record (cut-off), then select the employees you need and generate. You can add employees to the printer tray to produce a batch in one PDF. The form shows exactly what View DTR shows — biometric punches, Flash Fill completions and manual corrections — plus the signature block configured in Settings › Payroll & Timekeeping › DTR Generation and DTR Reports › Payroll Signatories.

Search terms: generate dtr, print, form, pdf, batch, printer tray, dtr form, signature.

## Payroll

### How do I generate payroll for a cut-off?

On **Payroll › Payroll Management**:
1. In the toolbar, leave the source on **DTR Record** and pick the cut-off (or switch to **Manual** for a custom date range).
2. Optionally narrow by Division, Section, Type or specific employees under **More**.
3. Press **Generate Payroll**. Nothing is saved yet — this is a preview computed on the server.
4. Review the summary cards, the exceptions panel and the Holidays & Suspensions panel.
5. Press **Save** to persist the computations, then **Review**, **Approve** and **Lock** as the period is signed off.

Payroll is always computed on the server, so the figures on screen, in the Excel export and in every report are the same numbers.

Search terms: generate payroll, compute, run payroll, payroll management, preview, recalculate, how to, process payroll.

### How is the cut-off salary computed?

By default the cut-off salary is the monthly rate divided by the number of cut-offs per month — for a semi-monthly scheme that is **monthly ÷ 2**, the same amount every cut-off regardless of how many working days it happens to contain. Late and absence deductions are then taken off that amount.

A full-month range pays the full monthly rate. An administrator can switch the method to *proportional* (daily rate × working days in the range) in Settings › Payroll & Timekeeping › Salary.

Search terms: cutoff salary, cut-off pay, half month, basic, how computed, gross, monthly rate, divided, semi-monthly, method.

### How are late and absence deductions computed?

Both come from the monthly rate and the working days per month:
• **Absence** = monthly salary ÷ working days per month × absent days.
• **Late / undertime** = monthly salary ÷ required hours per day ÷ 60 ÷ working days per month × shortfall minutes.

The *shortfall* is how far the day fell below the required rendered hours — not simply how late the employee arrived. Rendered time is only credited inside the creditable window (by default 7:00 AM to 7:00 PM, less the 12:00–1:00 PM break), so arriving before the window opens earns no extra credit. All of these values are configurable in Settings › Payroll & Timekeeping.

Search terms: late deduction, absence deduction, how computed, formula, undertime, minutes, shortfall, daily rate, per minute, rendered hours, working days.

### How is withholding tax computed, and how do I exempt someone?

Tax is a percentage (3% by default) of the cut-off salary **after** late and absence deductions have been taken off. An administrator can change the rate, or switch the basis to the full gross, in Settings › Payroll & Timekeeping › Tax.

To exempt an individual, tick **Tax exempt** on their record in Employees › Salary Information — exemption normally requires a certificate on file, which is why it is a per-employee flag rather than something inferred from the salary amount. Payroll shows an *exempt* tag in the Tax column for those employees.

Search terms: tax, withholding, 3%, exempt, exemption, certificate, rate, taxable, how computed, 250k, annual.

### Are holidays and suspensions paid, and how do I record them?

Yes — declared holidays and suspensions of work are paid in full and require no attendance, so they never reduce the cut-off salary. Each is credited as a full rendered day.

Record them on the **Holidays & Suspensions** page (national holidays come from the Philippine holiday calendar automatically). After generating payroll, open the **Holidays & Suspensions** panel on Payroll Management to confirm exactly which days the run applied and what each one did — *Paid*, *Attendance required*, or *Rest day (no effect)*. A holiday landing on a rest day displaces no work and changes nothing.

Search terms: holiday, holidays, suspension, suspensions, paid, with pay, declared, closure, typhoon, no work, record holiday, panel.

### How do I file a leave or an offset (CTO) so payroll counts it?

Open **Holidays, Suspensions, Leaves & WFH › Leaves & Offsets** and click *File Leave / Offset*. It applies to Regular and COS employees alike.

Fill in:
• **Type** — *Leave* (vacation, sick, maternity, and the rest) or *Offset* (CTO / offset of overtime).
• **Employee** and the **date**, or a date range for a multi-day leave. Tick *Half day* for a half-day filing.
• **Status** — only **Approved** filings affect payroll. A *Pending*, *Rejected* or *Cancelled* filing is recorded but changes no figure, so it is safe to log a request before it is signed.
• **With pay** — leave this on for a paid leave. An *unpaid* leave is left to the ordinary absence rules and will be deducted.
• **Attachment** — upload the scanned, signed form (PDF or image, up to 10 MB). The upload is a separate step from saving, so a failed upload never loses the filing.

An approved, with-pay filing marks each covered working day as **LEAVE** or **CTO** in the payroll run: the day is credited as fully rendered, no lateness or undertime is charged, and it is no longer an absence. Weekends and rest days inside a range are skipped — they displace no work.

One precedence rule to remember: if a day *also* carries an explicit marker typed on the DTR itself, the DTR marker wins, because it is the more specific record of what happened that day.

Search terms: file a leave, leave, leaves, offset, offsets, cto, compensatory time off, vacation leave, sick leave, maternity, leave form, upload form, attachment, half day, with pay, unpaid leave, approved, pending, leave credit, absence.

### What is the premium and how is it computed?

The premium is a separate earning: a percentage (20% by default) of the pay already released to the employee inside the premium period. The system totals the net pay of every saved cut-off earlier in the payroll year, applies the rate, and offers the result as that employee's premium. It is taxed at the same rate as salary unless an administrator turns that off.

Premium is **off** by default — an administrator enables it in Settings › Payroll & Timekeeping › Premium. You can override the amount for an individual from the payroll row's HR override.

Search terms: premium, 20%, bonus, incentive, accrual, how computed, enable premium, release.

### How do SSS, Pag-IBIG, PhilHealth and loans get deducted?

There are two places:
• **Settings › Deductions** defines deduction types. A type marked as *default/mandatory* is applied automatically to everyone it is applicable to, as a fixed amount or a percentage of the cut-off salary.
• **Per-employee deductions** (Settings › Deductions › Employee Deductions, and the Deductions list on the employee's salary record) cover amounts that differ per person — an individual SSS contribution, a loan, a cash advance.

All of them appear in the payroll row's **Other** deduction column and are itemised in the Deductions tab of the payroll breakdown and on the payslip. If a figure is wrong for one cut-off only, use an HR override on **Other Deductions** rather than changing the standing configuration.

Search terms: sss, pagibig, pag-ibig, philhealth, loan, cash advance, other deductions, deduction type, mandatory, contribution, per employee.

### How do I make a deduction come out of one cut-off only, not both?

Every deduction — a type in **Settings › Deductions** and a per-employee deduction alike — has a **Deduct on** setting with three choices:
• **Every cut-off** — taken in both halves of the month. This is the default.
• **1st cut-off only (1–15)**.
• **2nd cut-off only (16–end)**.

This is what you want for a COS deduction that the office withholds once a month: set it to the half it is actually taken in, and the other cut-off's payroll leaves it out entirely instead of charging it twice. The payroll table shows the setting as a tag in the *Deduct on* column, and the Deductions tab of the breakdown lists only the deductions that applied to the cut-off being viewed.

A run that covers a whole month rather than a single half applies all three, since both cut-offs fall inside it.

Search terms: deduct on, cut off only, cutoff only, first cut off, second cut off, 1st cutoff, 2nd cutoff, once a month, twice, double deducted, cos deduction, deduction schedule, which cutoff, monthly deduction.

### An employee shows "No rate" or payroll is disabled for them. Why?

Their monthly rate is not encoded, so the system refuses to compute rather than quietly paying them zero. Go to **Employees › Salary Information** for that employee and encode the monthly rate (*Rate per Month* for Contract of Service, *Basic Salary* for Regular), then Generate Payroll again. Employees in this state are listed in the exceptions panel and are skipped when you Save.

Search terms: no rate, not set, disabled, missing salary, cannot compute, zero, skipped, salary not encoded.

### How do I correct a payroll figure that is wrong?

Use an **HR override**. Save the payroll period first, then press the pencil icon on the employee's row. Choose the value (monthly rate, working days, cut-off salary, late minutes, late deduction, absent days, absence deduction, premium, other deductions or tax), enter the correct figure and give a reason.

The system keeps both numbers — the machine figure and yours — and recomputes everything downstream (tax, total deductions, net pay) from the value you entered. Overriding *late minutes* re-derives the peso amount from the rate; overriding *late deduction* sets the peso amount directly. Overrides show in the payroll breakdown, on the payslip and in the Override Report, and they can be removed to restore the computed value.

If the underlying data is wrong, fix that instead — correct the DTR and recalculate. Overrides are for adjustments that cannot be expressed in the data.

Search terms: override, wrong figure, correct payroll, adjust, adjustment, fix amount, manual, change net pay, reason, remove override.

### What do the payroll statuses mean?

A payroll record moves through:
• **Unsaved** — computed as a preview only, nothing stored.
• **Calculated** — saved from the current data.
• **Under Review** — being checked.
• **Adjusted** — carries at least one HR override.
• **Approved** — signed off; overrides are blocked and a recalculation will not touch it.
• **Locked** — released; nothing can change it. Unlocking needs an administrator and a written reason.

Recalculating a period deliberately leaves approved and locked records untouched, and tells you which ones it preserved.

Search terms: status, statuses, draft, calculated, under review, adjusted, approved, locked, lifecycle, workflow, meaning, states.

### How do I approve and lock a payroll period, and can I undo it?

On Payroll Management, after saving: press **Review**, then **Approve** (a reason is recorded), then **Lock**. You can act on the whole period or tick specific rows first to act on the selection only.

A locked record cannot be recalculated, adjusted or deleted. To reopen one, an administrator uses **Unlock** and must give a reason, which is written to the audit trail. **Reopen** takes an approved period back to Calculated so it can be adjusted again.

Search terms: approve, lock, unlock, reopen, release, sign off, finalize, undo, cannot edit, locked.

### What is the exceptions panel telling me?

Payroll never silently returns zero — anything that could make a figure wrong is reported. You may see:
• **Missing salary configuration** — no monthly rate encoded (payroll disabled for that employee).
• **No attendance record** — no DTR at all for any working day, so the whole cut-off is deducted.
• **Blank DTR days** — days deliberately left blank carry no times and are deducted.
• **Range not aligned** — the selected dates are not a whole number of cut-offs.
• **Negative net pay** — deductions exceed gross pay; review before releasing.

Work through these before approving. Each one names the employee it applies to.

Search terms: exception, exceptions, warning, error, panel, problem, flag, negative net, not aligned, blank days.

### What payroll reports can I produce?

From the **Reports** button on Payroll Management, in PDF or Word (DOCX):
• **Payroll Register** — every employee in the period, one row each, with totals.
• **Payroll Summary** — period totals plus a per-section breakdown and the exception list.
• **All Payroll Slips** — one slip per employee, one per page.
• **Override Report** — every HR adjustment with the original value, the override, the difference, the reason, who made it and when.

A single employee's slip is available from the document icon on their row. **Export** produces the Excel worksheet. Report headers, signatories and formats come from Settings › Payroll & Timekeeping › Reports.

Search terms: report, reports, register, summary, slip, slips, override report, pdf, docx, word, excel, export, print payroll.

### How do I read the Payroll Management table?

The columns are grouped into three blocks:
• **Attendance** — days present out of attendance-required working days, where the time records came from (Records), paid non-working days, late minutes and absences.
• **Deductions** — late, absence, other, tax and the total.
• **Pay** — monthly rate, cut-off salary, premium, gross and net pay.

Click any numeric column heading to sort by it. Expand a row (the arrow on the left) for the figures hidden on narrow screens. The eye icon opens the full breakdown including the day-by-day record; the pencil applies an HR override; the document icon prints that employee's slip. An orange stripe marks an adjusted row and a red stripe a locked one.

Search terms: table, columns, read, understand, sort, expand, row, icons, grouped, meaning of columns, layout.

### What does the Records column show?

Where that employee's time records came from, for the days that bear on pay:
• **scan** — straight from the uploaded biometric file.
• **filled** — completed by Flash Fill from the biometric logs.
• **manual** — corrected by hand in View DTR.
• **blank** — deliberately left blank, so the day is deducted.

Hover for the exact day counts. The same breakdown appears in the header for the whole period and per day in the payroll breakdown's Daily Breakdown tab, so you can see which figures rest on a fill or a correction before approving.

Search terms: records column, source, scan, filled, manual, blank, provenance, where from, flash fill column, detect.

### How do I produce a payslip for an employee?

Two routes:
• **Payroll Management** — the document icon on the employee's row produces their payroll slip (PDF or DOCX) from the computed payroll.
• **DTR Reports › Payslip** — the payslip tool, where you select the employee and cut-off, adjust the earnings and deduction lines, preview, and email the payslip to them.

The payslip tool seeds its cut-off rate, daily rate and tax from the same Payroll Settings the payroll engine uses, so the two agree.

Search terms: payslip, pay slip, employee slip, email payslip, send, generate payslip, preview.

### Can you compute a payroll figure for me?

Yes. Give me the figures and I will work it through step by step using this system's configured rules. The most useful ones to include are:
• **monthly rate** — required, nothing can be derived without it;
• **working days per month** — the divisor for absences (I'll use the configured value if you omit it);
• **late / undertime minutes** and **absent days**;
• optionally the **required hours per day**, the **tax rate**, a **premium**, or **other deductions**.

For example: *"monthly rate 24,304, 17 working days, 51 late minutes — how much is the deduction?"* I'll show the daily, hourly and per-minute rates, each deduction, the tax and the net pay, and I'll say which values I assumed.

The arithmetic is done by the payroll engine itself, not by me guessing, so it agrees with what a payroll run would produce. The saved payroll record is still the record of truth — use this to check a figure or explain one, not to replace it.

Search terms: can you compute, help me compute, can you calculate, how much is, check a figure, verify a figure, simulate, what if, calculator.

### How do I verify a payroll figure looks right?

Work from the inside out:
1. **Check the inputs first.** Open the employee's breakdown (the eye icon) and confirm the monthly rate, the working-day divisor, the days present and the late minutes. A wrong figure is almost always a wrong input, not a wrong formula.
2. **Check the day.** The Daily Breakdown tab shows every day's four times, where they came from, the shortfall in minutes and the deduction in pesos. The per-day amounts always add up to the totals, so you can trace any figure back to the day that produced it.
3. **Re-derive it.** Give me the monthly rate, working days and minutes and I will compute the expected amount, so you can compare.
4. **Then decide.** If the DTR is wrong, correct it and recalculate — that fixes it at the source. Only use an HR override for an adjustment that cannot be expressed in the data.

Search terms: verify, check figure, looks wrong, confirm, trace, audit, reconcile, expected, compare, prove, does not match, sanity check, is this right.

## Employees

### How do I encode or change an employee's salary?

Go to **Employees**, open the employee, then the **Salary Information** tab. Encode the **monthly** rate — *Rate per Month* for Contract of Service, *Basic Salary* for Regular. The cut-off rate shown alongside is only a preview (monthly ÷ 2); the system always stores and works from the monthly figure.

You can also set the TIN, SSS, PhilHealth and Pag-IBIG numbers, the tax-exempt flag, and per-employee deductions here. Changing a salary does **not** change payroll periods that were already saved — each payroll record keeps a snapshot of the salary it was computed from.

Search terms: salary, encode, rate, monthly, basic, rate per month, change salary, salary info, tin, sss number, pay rate.

### How do I add a new employee or mark one as resigned?

On **Employees › General Information**, use **Add Employee** and fill in the name, employee ID, employment type, position, division and section. The employee ID must match the ID the biometric device reports, otherwise their scans will not be matched — if the device uses a different number, add it under alternate IDs.

To retire someone, edit them and mark them **resigned** with a date and reason. Resigned employees are excluded from payroll by default.

Search terms: add employee, new employee, create, resigned, resignation, remove, deactivate, employee id, alternate id, biometric id.

## Trainings

### How do trainings affect payroll?

A day an employee attended an official training is treated as a paid rendered day — no attendance record is needed and nothing is deducted. Record the training on the **Trainings** page with its participants and the exact dates each person attended; for a multi-day training only the dates that person actually attended are credited. The reference (RSO number) is shown against the day in the payroll breakdown's Special Days tab.

Search terms: training, trainings, seminar, attended, participant, rso, paid, affects payroll, official.

## Troubleshooting

### Payroll says no biometric records were found for the period.

The cut-off you selected does not overlap any uploaded biometric data, so everyone will appear absent. Check that:
1. the biometric file for that period was uploaded (**DTR › Biometric Logs**);
2. the DTR record you picked in Payroll Management is the one that upload was attached to;
3. if you used a **Manual** date range, the dates actually cover the uploaded data.

Fix the selection or upload the missing file, then Generate Payroll again.

Search terms: no biometric, not found, empty, all absent, everyone absent, no data, warning, no logs.

### The payroll figure differs from what I expected. How do I trace it?

Open the employee's breakdown (the eye icon on their row):
• **Summary** shows the rates used and the full Net Pay Breakdown, line by line.
• **Daily Breakdown** shows every day — the four times, where they came from, rendered minutes, the deduction in minutes and in pesos.
• **Deductions** itemises every configured deduction applied.
• **Special Days** lists holidays, suspensions, trainings, WFH, CTO and RSO in the period.
• **Overrides** shows any HR adjustment with the system value beside it.
• **Remarks** shows the computation method, the rates, the time-record sources and any exceptions.

The per-day peso deductions always add up to the totals, so you can follow any figure back to the day that produced it.

Search terms: differs, wrong amount, trace, check, breakdown, verify, audit, explain, why is net pay, reconcile, does not match.

### I can't see Payroll, or the buttons are disabled.

Access is controlled per user. Viewing payroll needs the *view payroll* permission; computing, saving, adjusting, approving and locking need the *process payroll* permission; unlocking a released period needs administrator access. Payroll may also be restricted to developer accounts while the module is being validated.

Ask an administrator to review your access in **Settings › User Access**. The server enforces these rules independently of the screen, so a hidden button is not something that can be worked around.

Search terms: cannot see, permission, access, denied, forbidden, disabled button, greyed out, not allowed, 403, user access.

## Page names in DTRMS

The labels DTRMS uses for each page, for directions such as "go to …".

- **Dashboard** (dashboard, home)
- **Employees** (employees)
- **Employees › General Information** (general-info)
- **Employees › Salary Information** (salary-info)
- **Daily Time Record** (dtr)
- **DTR › Generate DTR** (dtr-process)
- **DTR › Biometric Logs** (dtr-logs)
- **DTR › View Daily Time Record** (view-dtr)
- **DTR › Reports** (dtr-reports)
- **DTR Reports › Payslip** (payslip)
- **DTR Reports › Payroll Signatories** (signatory)
- **DTR Reports › System Reports** (system-reports)
- **Payroll › Payroll Management** (payroll, payroll-management)
- **Trainings** (trainings)
- **Holidays, Suspensions, Leaves & WFH** (holidays)
- **Holidays › Leaves & Offsets** (leaves-offsets)
- **Settings** (settings)
- **Settings › Payroll & Timekeeping** (timekeeping-settings)
- **Settings › Deductions** (deduction-settings)
- **Settings › User Access** (user-access)
- **Notifications** (notifications)
- **Messages** (messaging)
