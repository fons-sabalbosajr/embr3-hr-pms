import mongoose from "mongoose";

/**
 * A public portal request waiting for its email code.
 *
 * Nothing is filed until the requester enters the 6-digit code sent to the
 * address they typed — that proves they control the inbox. The code is stored
 * hashed, works once, expires, and is burned after five wrong guesses. Mongo
 * removes expired documents via the TTL index.
 */
const portalVerificationSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["dtr", "payslip"], required: true },
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", required: true },
    empId: { type: String, required: true },
    email: { type: String, required: true },
    periods: { type: [String], default: [] }, // YYYY-MM
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: { type: Date },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

portalVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
portalVerificationSchema.index({ email: 1, createdAt: -1 });

export default mongoose.model("PortalVerification", portalVerificationSchema);
