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
    effectiveDate: { type: Date },
    active: { type: Boolean, default: true },
    remarks: { type: String, default: "" },
  },
  { timestamps: true }
);

employeeDeductionSchema.index({ employeeId: 1, name: 1, active: 1 });

export default mongoose.model("EmployeeDeduction", employeeDeductionSchema);
