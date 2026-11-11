// models/User.js
import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    username: { type: String, required: true, unique: true },
    designation: { type: String },
    position: { type: String },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
  // Profile avatar URL (public URL). Points to latest uploaded file.
  avatarUrl: { type: String },
    isVerified: { type: Boolean, default: false },

    // Signup Approval Workflow
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    approvedAt: { type: Date },
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    rejectedAt: { type: Date },
    rejectionReason: { type: String },

  // Per-user Demo Mode flag (used to apply demo restrictions to selected accounts)
  // When true and global demo settings are active, this user is treated as a demo user
  // Front-end toggles this via PUT /users/:userId/access with { isDemo: true/false }
  isDemo: { type: Boolean, default: false },

    // Email Verification
    verificationToken: { type: String, maxlength: 128 },
    verificationTokenExpires: { type: Date },

    // Password Reset
    resetPasswordToken: { type: String, maxlength: 128 },
    resetPasswordExpires: { type: Date },
    // 6-digit one-time code sent with the reset link. Stored as a SHA-256 hash,
    // shares resetPasswordExpires, and is wiped after 5 wrong guesses.
    resetPasswordOtpHash: { type: String, maxlength: 128 },
    resetPasswordOtpAttempts: { type: Number, default: 0 },
    resetPasswordRequestedAt: { type: Date },

  // Change Password (2-step verification)
  changePasswordToken: { type: String, maxlength: 128 },
  changePasswordExpires: { type: Date },

    // Preferences
    showSalaryAmounts: { type: Boolean, default: true },
    canManipulateBiometrics: { type: Boolean, default: false },

    // Access Control
    isAdmin: { type: Boolean, default: false },
    canManageUsers: { type: Boolean, default: false },
    canViewDashboard: { type: Boolean, default: false },
    canViewEmployees: { type: Boolean, default: false },
    canEditEmployees: { type: Boolean, default: false },
    canViewDTR: { type: Boolean, default: false },
    canProcessDTR: { type: Boolean, default: false },
    canViewPayroll: { type: Boolean, default: false },
    canProcessPayroll: { type: Boolean, default: false },
    canViewTrainings: { type: Boolean, default: false },
    canEditTrainings: { type: Boolean, default: false },
    canAccessSettings: { type: Boolean, default: false },
    canChangeDeductions: { type: Boolean, default: false },
    canPerformBackup: { type: Boolean, default: false },
    // Designated HR approver for per-employee attendance exemptions. Never
    // granted by the developer/admin bootstrap or resync — it must be assigned
    // to a named HR officer through User Access.
    canApproveAttendanceExemptions: { type: Boolean, default: false },

    // Notifications Access
    canAccessNotifications: { type: Boolean, default: false },
    canManageNotifications: { type: Boolean, default: false },
    canViewNotifications: { type: Boolean, default: false },

    // Message Access
    canViewMessages: { type: Boolean, default: false },
    canManageMessages: { type: Boolean, default: false },

     // Backup and Config
    canAccessConfigSettings: { type: Boolean, default: false },
    canAccessDeveloper: { type: Boolean, default: false },
  // Legacy/alternate flag to give access to developer settings
  canSeeDev: { type: Boolean, default: false },

    // Security / Hierarchy
    userType: {
      type: String,
      enum: ["developer", "administrator", "co-admin", "guest"],
      default: "guest",
    },

    theme: { type: String, default: "light" },
    isOnline: { type: Boolean, default: false },
    lastSeenAt: { type: Date },
  },
  { timestamps: true }
);

// Helpful indexes for common lookups
// email and username already have unique indexes via schema; avoid duplicate definitions
userSchema.index({ verificationToken: 1 }, { sparse: true });
userSchema.index({ resetPasswordToken: 1 }, { sparse: true });
userSchema.index({ changePasswordToken: 1 }, { sparse: true });
userSchema.index({ userType: 1 });
userSchema.index({ approvalStatus: 1, createdAt: -1 });
userSchema.index({ isOnline: 1, updatedAt: -1 });
userSchema.index({ createdAt: -1 });

export default mongoose.model("User", userSchema);
