import mongoose from "mongoose";

/**
 * A filed leave or offset (CTO) for one employee, covering one day or a range.
 * Applies to every employment type — Regular and Contract of Service alike.
 *
 * PAYROLL EFFECT
 * --------------
 * Only an **approved** record affects payroll. Approved days are fed to the
 * payroll engine as day markers ("LEAVE" / "CTO"), which is the same mechanism
 * a marker typed on the DTR uses — so a filed leave and a hand-typed one are
 * treated identically and there is no second computation path. The paid/unpaid
 * treatment of each marker remains configurable in
 * Settings › Payroll & Timekeeping › Attendance.
 *
 * A day the employee ALSO has an explicit DTR marker on keeps that marker: it is
 * the more specific, per-day HR action.
 */

/** Leave categories. `kind` decides how payroll reads the record. */
export const LEAVE_TYPES = Object.freeze([
  "Vacation Leave",
  "Sick Leave",
  "Mandatory/Forced Leave",
  "Maternity Leave",
  "Paternity Leave",
  "Special Privilege Leave",
  "Solo Parent Leave",
  "Study Leave",
  "Rehabilitation Leave",
  "Special Emergency Leave",
  "Wellness Leave",
  "Others",
]);

export const OFFSET_TYPES = Object.freeze([
  "Compensatory Time Off (CTO)",
  "Offset",
]);

const leaveOffsetSchema = new mongoose.Schema(
  {
    /** Employee reference. `empId` is denormalised for matching against DTR data. */
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", index: true },
    empId: { type: String, required: true, index: true },
    employeeName: { type: String, default: "" },
    /** "Regular" | "Contract of Service" — denormalised for filtering. */
    employeeType: { type: String, default: "" },

    /**
     * Which family this record belongs to. Drives the payroll day marker:
     *   "leave"  -> LEAVE
     *   "offset" -> CTO
     */
    kind: { type: String, enum: ["leave", "offset"], required: true, index: true },

    /** The specific category, e.g. "Vacation Leave" or "Compensatory Time Off (CTO)". */
    leaveType: { type: String, required: true },

    /** Inclusive date range. Omit `endDate` for a single day. */
    date: { type: Date, required: true, index: true },
    endDate: { type: Date },

    /**
     * Half-day filings are recorded but NOT half-paid: the payroll engine works
     * in whole day markers, so a half day is credited as a full paid day. Flagged
     * here so the figure is explainable rather than silently rounded.
     */
    halfDay: { type: Boolean, default: false },

    /** Whether the leave is with pay. An unpaid leave is deducted as an absence. */
    withPay: { type: Boolean, default: true },

    /**
     * Only "Approved" affects payroll. A pending or rejected filing is recorded
     * and visible but changes no figure.
     */
    status: {
      type: String,
      enum: ["Pending", "Approved", "Rejected", "Cancelled"],
      default: "Approved",
      index: true,
    },

    /** Official reference (application number, RSO/CTO slip number). */
    referenceNo: { type: String, default: "" },
    reason: { type: String, default: "" },

    /** Uploaded form / approval document (Google Drive). */
    attachmentUrl: { type: String, default: "" },
    attachmentName: { type: String, default: "" },
    attachmentDriveId: { type: String, default: "" },

    notes: { type: String, default: "" },
    createdBy: { type: String, default: "" },
    approvedBy: { type: String, default: "" },
    approvedAt: { type: Date },

    /** Soft toggle — an inactive record never reaches payroll. */
    active: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

// Payroll looks these up by employee + date range on every run.
leaveOffsetSchema.index({ empId: 1, date: 1, endDate: 1 });
leaveOffsetSchema.index({ status: 1, active: 1, date: 1 });

/** Whole days covered, inclusive. Used for display and for the days total. */
leaveOffsetSchema.virtual("dayCount").get(function () {
  const start = this.date ? new Date(this.date) : null;
  if (!start) return 0;
  const end = this.endDate ? new Date(this.endDate) : start;
  const days = Math.floor((end - start) / 86400000) + 1;
  const whole = days > 0 ? days : 1;
  return this.halfDay && whole === 1 ? 0.5 : whole;
});

leaveOffsetSchema.set("toJSON", { virtuals: true });
leaveOffsetSchema.set("toObject", { virtuals: true });

export default mongoose.model("LeaveOffset", leaveOffsetSchema);
