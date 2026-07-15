import mongoose from 'mongoose';

const bugReportSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    description: { type: String, required: true },
    pageUrl: { type: String },
    userAgent: { type: String },
    reporterEmail: { type: String },
    reporterName: { type: String },
    employeeId: { type: String },
    ip: { type: String },
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    hasScreenshot: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },

    // Runtime-error auto-capture fields (source: 'runtime'). Manual reports
    // (source: 'manual', the default) leave these unset.
    source: { type: String, enum: ['manual', 'runtime'], default: 'manual' },
    errorMessage: { type: String },
    errorStack: { type: String },
    fingerprint: { type: String }, // hash of errorMessage+pageUrl, used to dedupe repeated runtime errors
    count: { type: Number, default: 1 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

bugReportSchema.index({ createdAt: -1 });
bugReportSchema.index({ fingerprint: 1 });
bugReportSchema.index({ title: 'text', description: 'text', reporterEmail: 'text', reporterName: 'text' });

export default mongoose.model('BugReport', bugReportSchema);
