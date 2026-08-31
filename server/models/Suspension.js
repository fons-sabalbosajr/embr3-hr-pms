import mongoose from "mongoose";
import { isValidSuspensionStartTime } from "../utils/suspensionTime.js";

const suspensionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    date: { type: Date, required: true },
    endDate: { type: Date }, // optional range
    // Time of day the suspension took effect, "HH:mm" on a 24-hour clock.
    // Empty = the whole day was suspended, which is how every record created
    // before this field existed behaves. On a multi-day suspension it applies to
    // the FIRST date only; the dates after it are suspended in full.
    // See utils/suspensionTime.js.
    startTime: {
      type: String,
      default: "",
      trim: true,
      validate: {
        validator: isValidSuspensionStartTime,
        message: 'startTime must be "HH:mm" on a 24-hour clock, or empty for a whole-day suspension.',
      },
    },
    scope: { type: String, enum: ["National", "Regional", "Local"], default: "Local" },
    location: { type: String },
    referenceType: { type: String, enum: ["Memorandum", "Proclamation", "Order", "Other"], default: "Memorandum" },
    referenceNo: { type: String },
    attachmentUrl: { type: String },
    notes: { type: String },
    createdBy: { type: String },
    active: { type: Boolean, default: true }, // inactive suspensions ignored from DTR logic
  },
  { timestamps: true }
);

export default mongoose.model("Suspension", suspensionSchema);
