import mongoose from "mongoose";

// Utility: normalize names consistently
const normalizeName = (name) => {
  if (!name) return null;
  let s = String(name).toLowerCase().trim();

  // If "Last, First ..." -> swap to "First Last ..."
  if (s.includes(",")) {
    const parts = s.split(",");
    const left = parts.shift().trim(); // last name
    const right = parts.join(" ").trim(); // rest
    s = (right + " " + left).trim();
  }

  // remove common suffixes
  s = s.replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g, " ");

  // remove non-alphanumeric except spaces
  s = s.replace(/[^a-z0-9\s]/g, " ");

  return s.replace(/\s+/g, " ").trim();
};

const employeeSchema = new mongoose.Schema(
  {
    empId: { type: String },
    alternateEmpIds: { type: [String], default: [] },
    empNo: { type: String },
    name: { type: String },
    normalizedName: { type: String, index: true }, // ✅ add normalizedName
    empType: { type: String },
    position: { type: String },
    designation: { type: String },
    division: { type: String },
    sectionOrUnit: { type: String },
    // Payroll charging attributes (workbook Fund 101 / ERF sheets group salaries
    // by Fund and Assignment). Optional; blank falls back to sectionOrUnit.
    fund: { type: String, trim: true, default: "" },
    assignment: { type: String, trim: true, default: "" },
    emails: { type: [String], default: [] },
    acNo: { type: String },
    // Payroll identifiers (shown in the Payroll worksheet "Payroll IDs" column).
    // Optional — blank is allowed for employees without an encoded TIN/SSS.
    tin: { type: String, trim: true, default: "" }, // Tax Identification Number
    sss: { type: String, trim: true, default: "" }, // SSS Number
    // Employment status
    isResigned: { type: Boolean, default: false, index: true },
    resignedAt: { type: Date },
    resignedReason: { type: String },

    // Restoration metadata (when a resigned employee is restored back to active)
    restoredAt: { type: Date },
    restorationReason: { type: String },
    restoredByName: { type: String },
    // Signatory fields
    isSignatory: { type: Boolean, default: false },
    isSignatoryActive: { type: Boolean, default: true }, // New field
    isDefaultSignatory: { type: Boolean, default: false },
    signatoryDesignation: { type: [String] },
    // Explicit per-employee override: employees whose DTR this signatory signs
    // regardless of unit/section match. Stores empId strings (not ObjectId
    // refs), consistent with the rest of this schema's employee cross-references.
    assignedEmployeeIds: { type: [String], default: [] },
    dateOfEffectivityStart: { type: Date },
    dateOfEffectivityEnd: { type: Date },
    alternateSignatoryEmpId: { type: String },
    alternateSignatoryName: { type: String }, // New field
    alternateDateOfEffectivityStart: { type: Date }, // New field
    alternateDateOfEffectivityEnd: { type: Date }, // New field
    iisTransactionNo: { type: String },
    remarks: { type: String },

    // HR-approved attendance exemption: late / undertime on days the employee
    // reported for work is waived in PAYROLL (no peso deduction), with the
    // memo `reference` recorded there. The recorded times are NEVER altered and
    // the printed DTR form is untouched — it shows the actual punches and the
    // actual undertime. Days with no record at all stay absences. Set only through PUT /employees/:id/attendance-exemption
    // so every change is audit-logged; the generic employee update strips it.
    attendanceExemption: {
      enabled: { type: Boolean, default: false },
      reference: { type: String, trim: true, default: "" }, // HR memo / approval no.
      reason: { type: String, trim: true, default: "" },
      approvedByName: { type: String, trim: true, default: "" },
      effectiveFrom: { type: Date },
      effectiveTo: { type: Date }, // blank = open-ended
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      updatedByName: { type: String },
      updatedAt: { type: Date },
    },
  },
  { timestamps: true }
);

// Auto-populate normalizedName
employeeSchema.pre("save", function (next) {
  if (this.name) {
    this.normalizedName = normalizeName(this.name);
  }
  next();
});

// Helpful indexes (define before model compilation)
employeeSchema.index({ empId: 1 });
employeeSchema.index({ alternateEmpIds: 1 });
employeeSchema.index({ createdAt: -1 });
// The type-ahead picker (GET /employees/lookup) filters on active staff and
// sorts by name. Without this the sort was an in-memory sort of the whole
// collection on every keystroke; with it Mongo walks the index and can stop as
// soon as the row limit is met.
employeeSchema.index({ isResigned: 1, name: 1 });

const Employee = mongoose.model("Employee", employeeSchema);
export default Employee;