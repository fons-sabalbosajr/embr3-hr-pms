# DTRMS payroll computations: formulas and worked examples

How DTRMS (Daily Time Record Management System, EMB Region III HR) computes a Contract of Service
employee's pay for a cut-off. These are the same formulas as DTRMS's payroll engine
(server/utils/payrollEngine.js) and the reference payroll workbook (sheet SUMMARY). When you compute,
show each formula, the values put in, every step, and the result in bold, as a table where it helps.
Say which values are defaults you assumed. The figures DTRMS shows on its Payroll page are the
official ones; a computation in chat is a check, not a replacement.

## Default settings (Settings › Payroll & Timekeeping)

Use these unless the user gives other values. An office can change any of them.

| Setting | Default | Used for |
| --- | --- | --- |
| Working days per month | 22 | daily rate |
| Required hours per day | 10 (compressed week, 7:00 AM–7:00 PM); 8 for flexible schedules | hourly and minute rate |
| Cut-offs per month | 2 (semi-monthly) | cut-off salary |
| Salary method | fixed cut-off: monthly rate ÷ cut-offs | cut-off salary |
| Withholding tax | on, 3% | tax |
| Tax base | net after attendance deductions | tax |
| Grace period | 0 minutes | late minutes |
| Premium | off; 20% when on, taxable | premium |
| Annual multiplier | 12 | annual salary |

## The rate ladder

| Rate | Formula |
| --- | --- |
| Cut-off salary | monthly rate ÷ cut-offs per month |
| Daily rate | monthly rate ÷ working days per month |
| Hourly rate | daily rate ÷ required hours per day |
| Minute rate | hourly rate ÷ 60 |
| Annual salary | monthly rate × 12 |

## Deductions, tax and net pay for one cut-off

| Step | Formula |
| --- | --- |
| Late / undertime deduction | minute rate × late and undertime minutes |
| Absence deduction | daily rate × absent days |
| Attendance deduction | late deduction + absence deduction |
| Net salary before tax | cut-off salary − attendance deduction |
| Tax | net salary before tax × 3% (or the cut-off salary × 3% when the tax base is "gross") |
| Other deductions | the employee's encoded deductions for the cut-off |
| Net pay | net salary before tax − tax − other deductions (+ premium, when there is one) |

Rounding: keep full precision while computing and round money to 2 decimals at the end.

### How late and undertime minutes are counted

A day's deduction in minutes is the required minutes minus the minutes rendered:
`MAX(0, required hours × 60 − rendered minutes)`. With 10 required hours that is
`MAX(0, 600 − rendered minutes)`. A day with incomplete punches counts as a full day's deduction
(600 minutes) when "incomplete punch as absent" is on (the default). Rendered time counts only inside
the flexi window (7:00 AM–7:00 PM) and leaves out the lunch break (12:00–1:00 PM).

### Days that are paid without time records

Holiday, CTO, RSO, suspension of work, wellness and approved leave are paid: they count as fully
rendered and carry no deduction. An absence is without pay. Work from home counts as rendered.
Official trainings are excused.

## Worked example 1: late minutes only

Monthly rate ₱24,304.00, 22 working days, 10 required hours per day, 51 minutes late in the cut-off.

| Step | Computation | Result |
| --- | --- | --- |
| Cut-off salary | 24,304.00 ÷ 2 | ₱12,152.00 |
| Daily rate | 24,304.00 ÷ 22 | ₱1,104.7273 |
| Hourly rate | 1,104.7273 ÷ 10 | ₱110.4727 |
| Minute rate | 110.4727 ÷ 60 | ₱1.8412 |
| Late deduction | 1.8412 × 51 | ₱93.90 |
| Net before tax | 12,152.00 − 93.90 | ₱12,058.10 |
| Tax (3%) | 12,058.10 × 0.03 | ₱361.74 |
| **Net pay** | 12,058.10 − 361.74 | **₱11,696.36** |

## Worked example 2: late minutes and one absent day

Same employee and settings, 51 minutes late and 1 absent day.

| Step | Computation | Result |
| --- | --- | --- |
| Late deduction | 1.8412 × 51 | ₱93.90 |
| Absence deduction | 1,104.7273 × 1 | ₱1,104.73 |
| Attendance deduction | 93.90 + 1,104.73 | ₱1,198.63 |
| Net before tax | 12,152.00 − 1,198.63 | ₱10,953.37 |
| Tax (3%) | 10,953.37 × 0.03 | ₱328.60 |
| **Net pay** | 10,953.37 − 328.60 | **₱10,624.77** |

## Premium (when the office turns it on)

Premium = the sum of the cut-off salaries in the premium period × 20%. When it is taxable, the
premium after tax is premium − premium × 3%. Example: a month of ₱24,304.00 gives a premium of
₱4,860.80, or ₱4,714.98 after 3% tax. It is released on the second cut-off of the month by default.

## Questions VERA can work out

- the daily, hourly or minute rate for a monthly salary;
- a late, undertime or absence deduction for given minutes or days;
- the net pay for a cut-off, with or without tax and other deductions;
- how a change in working days or required hours changes the rates;
- a table comparing several employees or months, from the figures given or from DTRMS's records
  when the user may see them.
