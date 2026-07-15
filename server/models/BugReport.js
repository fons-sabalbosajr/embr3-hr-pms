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

    // Runtime-error auto-capture fields (source: 'runtime' from the frontend,
    // 'backend' from the server's own global error capture). Manual reports
    // (source: 'manual', the default) leave these unset.
    source: { type: String, enum: ['manual', 'runtime', 'backend'], default: 'manual' },
    errorType: { type: String }, // e.g. "TypeError", "CastError" (backend only)
    route: { type: String }, // e.g. "PUT /api/users/:id/access" (backend only)
    errorMessage: { type: String },
    errorStack: { type: String },
    fingerprint: { type: String }, // dedupe key; formula differs by source (see bugReportTracker.js / reportRuntimeError)
    count: { type: Number, default: 1 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

bugReportSchema.index({ createdAt: -1 });
bugReportSchema.index({ lastSeenAt: -1 }); // list is sorted by this
bugReportSchema.index({ fingerprint: 1 });
bugReportSchema.index({ title: 'text', description: 'text', reporterEmail: 'text', reporterName: 'text' });

export default mongoose.model('BugReport', bugReportSchema);
