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
    status: { type: String, default: "pending" }, // pending | processed | sent | rejected
    read: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    sentAt: { type: Date }, // when payslip email was sent
    sentBy: { type: String }, // userId or username of HR who sent
    emailMessageId: { type: String }, // provider message id tracking
    resendCount: { type: Number, default: 0 }, // number of resends after initial send
    lastSentAt: { type: Date }, // timestamp of last (re)send
  },
  { timestamps: true }
);

export default mongoose.model("PayslipRequest", payslipRequestSchema);
