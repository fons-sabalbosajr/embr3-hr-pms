import mongoose from "mongoose";

const payslipRequestSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    period: { type: String, required: true }, // YYYY-MM
    email: { type: String, required: true },
    // Groups payslip requests submitted together (multi-month request). Each
    // month remains its own document so it can be processed/sent independently,
    // but the admin panel can group them by this id to show one request.
    batchId: { type: String, index: true },
    status: { type: String, default: "pending" }, // pending | on_hold | processed | sent | rejected
    // The requester entered the code sent to `email` before this was filed.
    emailVerified: { type: Boolean, default: false },
    // VERA's check that `email` belongs to this employee (utils/veraEmailCheck).
    // A "suspicious" verdict files the request as on_hold until HR releases it.
    veraEmailCheck: {
      verdict: { type: String }, // trusted | likely | suspicious
      reasons: { type: [String], default: undefined },
      checkedAt: { type: Date },
      releasedByName: { type: String },
      releasedAt: { type: Date },
    },
    read: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    sentAt: { type: Date }, // when payslip email was sent
    sentBy: { type: String }, // userId or username of HR who sent
    emailMessageId: { type: String }, // provider message id tracking
    resendCount: { type: Number, default: 0 }, // number of resends after initial send
    lastSentAt: { type: Date }, // timestamp of last (re)send
    // VERA's readiness check for self-service (see utils/veraPayslipReadiness).
    // `missing` is what HR still has to encode before this month can be
    // downloaded instantly; shown to HR when the request is opened.
    veraCheck: {
      ready: { type: Boolean },
      missing: { type: [String], default: undefined },
      checkedAt: { type: Date },
    },
    // "email" (HR sent it) | "self-service" (employee downloaded it after VERA's check)
    deliveredVia: { type: String },
  },
  { timestamps: true }
);

export default mongoose.model("PayslipRequest", payslipRequestSchema);
