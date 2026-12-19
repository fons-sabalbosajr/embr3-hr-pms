import mongoose from "mongoose";

// Utility reused
const normalizeName = (name) => {
  if (!name) return null;
  let s = String(name).toLowerCase().trim();

  if (s.includes(",")) {
    const parts = s.split(",");
    const left = parts.shift().trim();
    const right = parts.join(" ").trim();
    s = (right + " " + left).trim();
  }

  s = s.replace(/\b(jr|sr|ii|iii|iv|jr\.|sr\.)\b/g, " ");
  s = s.replace(/[^a-z0-9\s]/g, " ");
  return s.replace(/\s+/g, " ").trim();
};

const dtrLogSchema = new mongoose.Schema(
  {
    "AC-No": String,
    normalizedAcNo: { type: String },
    Name: String,
    normalizedName: { type: String }, // ✅ add normalizedName
    Time: Date,
    State: String,
    "New State": String,
    Exception: String,
    DTR_ID: { type: mongoose.Schema.Types.ObjectId, ref: "DTRData" },
  read: { type: Boolean, default: false }, // 👈 Add read field
  hidden: { type: Boolean, default: false },
  },
  { timestamps: true }
);

dtrLogSchema.pre("save", function () {
  if (this.Name) {
    this.normalizedName = normalizeName(this.Name);
  }
  if (this["AC-No"]) {
    this.normalizedAcNo = this["AC-No"].replace(/\D/g, "").replace(/^0+/, "");
  }
});

// Ensure normalization also happens on bulk insert
// Mongoose 9 passes the documents as the first argument (no next callback).
dtrLogSchema.pre('insertMany', function(docs) {
  try {
    (docs || []).forEach(doc => {
      if (doc.Name && !doc.normalizedName) {
        doc.normalizedName = normalizeName(doc.Name);
      }
      if (doc["AC-No"]) {
        const raw = String(doc["AC-No"]);
        const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
        if (digits) doc.normalizedAcNo = digits;
      }
    });
  } catch (e) {
    // continue regardless
  }
});

// Indexes
// No single-field index on normalizedAcNo, normalizedName or DTR_ID: each is the
// leading key of a compound index below, which serves the same equality
// queries. They cost ~5 MB on a free-tier cluster capped at 512 MB and were
// dropped (scripts/dropRedundantDtrLogIndexes.js); declaring them here would
// make Mongoose recreate them on every start.
dtrLogSchema.index({ Name: 1 });
dtrLogSchema.index({ Time: 1 });
dtrLogSchema.index({ DTR_ID: 1, Name: 1, Time: 1 });
// Compound indexes to speed up findLatest by acNo/name within time ranges
dtrLogSchema.index({ normalizedAcNo: 1, Time: -1 });
dtrLogSchema.index({ normalizedName: 1, Time: -1 });

export default mongoose.model("DTRLog", dtrLogSchema);
