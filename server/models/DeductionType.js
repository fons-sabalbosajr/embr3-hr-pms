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
    type: String,
    enum: ['deduction', 'incentive'],
    required: true,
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