import mongoose from "mongoose";

/**
 * Per-employee payroll deduction (e.g. this employee's SSS, tax override, or a
 * custom deduction). Kept separate from the global `DeductionType` catalog so
 * every employee can have their own configured amounts. Records are scoped by
 * `employeeType` (COS / Regular) so the Deductions page can present the two
 * groups in separate tables.
 *
 * Historical payroll values are preserved: payroll only reads ACTIVE deductions
 * whose effective date has passed at compute time; changing a deduction does not
 * retroactively rewrite already-saved PayrollComputation documents.
 */
const employeeDeductionSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", required: true, index: true },
    empId: { type: String, index: true }, // denormalized for convenience
    employeeName: { type: String },
    // "Regular" | "Contract of Service" — drives the COS/Regular split.
    employeeType: { type: String, index: true },
    name: { type: String, required: true }, // e.g. "SSS", "Tax", "Cash Advance"
    category: { type: String, default: "Other" }, // SSS | PhilHealth | Pag-IBIG | Tax | Loan | Other
    calculationType: { type: String, enum: ["fixed", "percentage"], default: "fixed" },
    amount: { type: Number, default: 0, min: 0 }, // used when calculationType === "fixed"
    percentage: { type: Number, default: 0, min: 0, max: 100 }, // % of gross when "percentage"
    /**
     * Which cut-off of the month this deduction is taken on.
     *   "every"  — both cut-offs (the default; a per-cut-off amount).
     *   "first"  — 1st cut-off only (period starting on or before the 15th).
     *   "second" — 2nd cut-off only (period starting on or after the 16th).
     * COS staff in particular have contributions and loans collected once a
     * month, so applying them every cut-off double-deducts.
     * A full-month payroll range always includes both.
     */
    cutoffApplication: {
      type: String,
      enum: ["every", "first", "second"],
      default: "every",
      index: true,
    },
    effectiveDate: { type: Date },
    active: { type: Boolean, default: true },
    remarks: { type: String, default: "" },
  },
  { timestamps: true }
);

employeeDeductionSchema.index({ employeeId: 1, name: 1, active: 1 });

export default mongoose.model("EmployeeDeduction", employeeDeductionSchema);
