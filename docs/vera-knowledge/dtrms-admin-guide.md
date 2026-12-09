# DTRMS administrator guide: payroll and timekeeping settings

How-to help for DTRMS (Daily Time Record Management System, EMB Region III HR), for DTRMS administrators and developers who change settings, permissions and payroll rules. Each section answers one question and names the page, tab and buttons to use. Originally exported from the retired built-in VERA (server/utils/veraKnowledge.js); this file is now the source.

## Administration

### What can I configure in Payroll & Timekeeping settings?

**Settings › Payroll & Timekeeping** is organised as tabs:
• **Work Schedule** — required rendered hours per day, grace period, working days of the week, reference hours, and the creditable window and break.
• **Payroll Period** — the cut-off scheme (semi-monthly / monthly / weekly).
• **Salary** — the salary computation method, the working-day divisor, the annual multiplier and the salary-equivalence rule.
• **Attendance** — incomplete-punch handling, how holidays / suspensions / trainings / WFH are treated, and the paid/unpaid treatment of each DTR day marker.
• **Tax** — enabled, rate, basis and the automatic exemption threshold.
• **Premium** — enabled, rate, taxable, and which cut-off it is released on.
• **Overrides** — whether HR overrides are allowed, whether a reason is required, whether approval is required.
• **Reports** — organisation name, office, header/footer notes, signatories, date and currency formats.
• **DTR Generation** — the supervisor label printed on DTR forms.

Changes apply to every future computation. Saved payroll records keep a snapshot of the rules they were computed under.

Search terms: settings, configure, payroll settings, timekeeping, tabs, rules, what can i change, options, administration.

### How do I change the working days per month or the required hours?

**Settings › Payroll & Timekeeping**. The working-day divisor is on the **Salary** tab (*Working days / month*) and the required rendered hours are on the **Work Schedule** tab. Both drive the deduction rates: absence uses monthly ÷ working days, and late uses monthly ÷ required hours ÷ 60 ÷ working days.

The compressed 7 AM–7 PM schedule is a 10-hour day; the flexible 8–5, 7–4 and 9–6 schedules are 8 hours. If the divisor should differ for one employee in one cut-off only, use an HR override on *Working Days / Month* rather than changing the setting for everyone.

Search terms: working days, per month, divisor, required hours, 10 hours, 8 hours, change, 22, 17, 18, daily rate, compressed, flexible.

### How do I change whether a day marker is paid?

**Settings › Payroll & Timekeeping › Attendance**, under **DTR Day Markers**. Each marker (ABSENT, HOLIDAY, RSO, CTO, SUSPENSION, WELLNESS, LEAVE) can be set to *With pay (full day credited)* or *Without pay (full-day deduction)*.

Office-wide holidays and suspensions have their own settings in the same tab under **Office-Wide Day Types**; setting either to *Non-paid / deduct if absent* makes that day require attendance, which is a departure from the reference payroll rules — Payroll Management warns when it is set that way.

Search terms: day marker, paid, unpaid, change treatment, cto, rso, holiday handling, suspension handling, attendance tab, configure status.

### How do I control who can override payroll and whether reasons are required?

**Settings › Payroll & Timekeeping › Overrides** has three switches: *Allow HR override* (turning it off blocks overrides system-wide, including through the API), *Require a reason*, and *Require approval before release*.

Who may override is separate, and set per user in **Settings › User Access** — it needs the *process payroll* permission. Every override is recorded with the original value, the new value, the reason, the user and the timestamp, in the record's own history and in the audit log, and is reportable through the Override Report.

Search terms: override policy, who can, require reason, approval, allow override, disable override, permission, audit, control.

### What payroll activity is recorded for audit?

Every payroll calculation, override, override removal, review, approval, lock, unlock, reopen and deletion is written to the audit log with the user and timestamp. Each payroll record also carries its own append-only history, plus snapshots of the timekeeping settings, the payroll rules and the salary it was computed from — so a historical payroll can always be explained even after the configuration or the employee's salary has changed.

Search terms: audit, log, history, who changed, trail, recorded, tracking, accountability, snapshot.

### How do I set up deduction types?

**Settings › Deductions**. For each type set the name, whether it is a deduction or an incentive, who it applies to (Regular, Contract of Service, or Both), and how it is calculated — a fixed amount or a percentage of the cut-off salary. Marking a type as *default/mandatory* applies it automatically to everyone it is applicable to.

Amounts that differ per person (individual SSS, loans, cash advances) belong in **Employee Deductions** instead, where you can set an effective date and deactivate a deduction without deleting its history.

Search terms: deduction type, set up, configure deduction, mandatory, default, percentage, fixed, applicable, incentive, employee deduction.

### How does payslip self-service (instant download) work?

Turn it on in **Settings › Payslip Self-Service**. When an employee requests a payslip on the public portal, I check each month: a monthly rate in Salary Information, **deductions encoded** for the employee, and uploaded time records covering the whole month. If everything is there and the email they typed is already on their record, they get a one-time code at that email and can download the payslip immediately — computed from their **current** deductions, incentives and allowances.

If anything is missing, the request comes to you as usual and the request card shows what to encode. The **VERA readiness check** on the same settings page lists every employee for a month with what is still missing, so you can encode ahead of time. An employee gets an email on file automatically the first time you email them a DTR or payslip.

Search terms: self-service, self service, instant payslip, automatic payslip, download payslip, readiness, vera check, complete record, auto download.
