import mongoose from 'mongoose';

const DeductionTypeSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
  },
  description: {
    type: String,
  },
  type: {
    // 'deduction'/'incentive' affect payroll; 'leaveCredit' is a configurable
    // leave / wellness credit type (catalog entry, measured in days).
    type: String,
    enum: ['deduction', 'incentive', 'leaveCredit'],
    required: true,
  },
  // Default number of days granted for a leave / wellness credit type.
  creditDays: {
    type: Number,
    default: 0,
    min: 0,
  },
  // Unit for credit types (informational; defaults to days).
  unit: {
    type: String,
    default: 'days',
  },
  calculationType: {
    type: String,
    enum: ['fixed', 'percentage', 'formula'],
    default: 'fixed',
  },
  amount: {
    type: Number,
    default: 0,
  },
  // Percentage of gross cut-off pay (used when calculationType === 'percentage')
  percentage: {
    type: Number,
    default: 0,
  },
  formula: {
    type: String,
  },
  // Category grouping (e.g. SSS, PhilHealth, Pag-IBIG, Tax, Other)
  category: {
    type: String,
    default: 'Other',
  },
  // When true, the deduction is automatically applied to every eligible employee's payroll
  isDefault: {
    type: Boolean,
    default: false,
  },
  // Enable/disable without deleting
  enabled: {
    type: Boolean,
    default: true,
  },
  // Whether the amount is already expressed per cut-off (informational)
  perCutoff: {
    type: Boolean,
    default: true,
  },
  /**
   * Which cut-off of the month this deduction is taken on.
   *   "every"  — both cut-offs (the default; a per-cut-off amount).
   *   "first"  — 1st cut-off only (period starting on or before the 15th).
   *   "second" — 2nd cut-off only (period starting on or after the 16th).
   * Contributions and loans are commonly collected once a month rather than
   * twice, and applying those every cut-off double-deducts. A full-month
   * payroll range always includes both.
   */
  cutoffApplication: {
    type: String,
    enum: ['every', 'first', 'second'],
    default: 'every',
  },
  // Optional effectivity window
  effectiveDate: {
    type: Date,
  },
  endDate: {
    type: Date,
  },
  applicableTo: {
    type: String,
    enum: ["Regular", "Contract of Service", "Both"],
    default: "Both",
  },
});

export default mongoose.model("DeductionType", DeductionTypeSchema);