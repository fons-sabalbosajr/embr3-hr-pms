import mongoose from "mongoose";

const dtrRequestSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    email: { type: String, required: true },
    // Groups the months of one multi-month submission (each month is its own
    // request so HR still generates and emails one DTR per month).
    batchId: { type: String, index: true },
    status: { type: String, default: "pending" }, // pending | on_hold | sent | rejected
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
    sentAt: { type: Date },
    sentBy: { type: String },
    emailMessageId: { type: String },
    resendCount: { type: Number, default: 0 },
    lastSentAt: { type: Date },
  },
  { timestamps: true }
);

export default mongoose.model("DTRRequest", dtrRequestSchema);
