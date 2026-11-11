import mongoose from "mongoose";

/**
 * One-time download code for a self-service payslip (public request portal).
 *
 * Issued only when VERA found the employee's record complete AND the email the
 * requester typed is already on that employee's record, and sent to that email.
 * The code is stored hashed; it is single-use, expires, and is burned after
 * five wrong guesses. Mongo removes expired documents via the TTL index.
 */
const payslipSelfServiceCodeSchema = new mongoose.Schema(
  {
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", required: true, index: true },
    empId: { type: String },
    email: { type: String, required: true },
    batchId: { type: String, index: true },
    periods: { type: [String], default: [] }, // YYYY-MM months that passed the check
    requestIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

payslipSelfServiceCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("PayslipSelfServiceCode", payslipSelfServiceCodeSchema);
