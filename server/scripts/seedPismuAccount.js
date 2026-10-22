#!/usr/bin/env node
/**
 * Create (or re-sync) the PISMU account for ORD from the PISMU_* variables in .env.
 *
 *   node scripts/seedPismuAccount.js                   # create, or re-apply flags
 *   node scripts/seedPismuAccount.js --reset-password  # also reset password to PISMU_PASSWORD
 *   node scripts/seedPismuAccount.js --send-credentials        # also email the login details to PISMU_EMAIL
 *   node scripts/seedPismuAccount.js --preview=<file.html>     # write that email to a file instead of sending
 *
 * The email's login link is PISMU_LOGIN_URL (default: the production site).
 *
 * Access: every HR function and full payroll (view, salaries, deductions,
 * overrides) — but NOT developer tools, NOT Edit Time Records, and NOT user
 * management (which would let the account re-grant itself Edit Time Records).
 *
 * The account is a co-admin with isAdmin=false so its flags are authoritative:
 * an isAdmin account bypasses every permission check (utils/permissions.js) and
 * is reset to full flags by ensureUserTypes() on every server start.
 */
import dotenv from "dotenv";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import User from "../models/User.js";
import { validatePassword } from "../utils/validatePassword.js";
import { buildAccountCredentialsEmail } from "../utils/emailTemplates.js";
import { sendAccountCredentialsEmail, closeEmailTransport } from "../utils/email.js";

dotenv.config();

const DEFAULT_LOGIN_URL = "https://embr3-onlinesystems.cloud/hrpms/";

const CAN_DO = [
  "View employee records, payroll computations and payslips",
  "Update salaries, deductions and other payroll amounts",
  "Generate DTRs and use the other HR functions",
];
const CANNOT_DO = [
  "Add, edit or delete time records (biometric logs) - please coordinate with HR for corrections",
  "Manage user accounts or open developer tools",
];

const PISMU_FLAGS = {
  userType: "co-admin",
  isAdmin: false,
  canManageUsers: false,
  canViewDashboard: true,
  canViewEmployees: true,
  canEditEmployees: true,
  canViewDTR: true,
  canProcessDTR: true,
  canManipulateBiometrics: false, // "Edit Time Records"
  canViewPayroll: true,
  canProcessPayroll: true,
  canChangeDeductions: true,
  showSalaryAmounts: true,
  canViewTrainings: true,
  canEditTrainings: true,
  canAccessSettings: true,
  canPerformBackup: true,
  canAccessNotifications: true,
  canManageNotifications: true,
  canViewNotifications: true,
  canViewMessages: true,
  canManageMessages: true,
  canAccessConfigSettings: true,
  canAccessDeveloper: false,
  canSeeDev: false,
  isDemo: false,
};

const run = async () => {
  const username = process.env.PISMU_USERNAME?.trim();
  const password = process.env.PISMU_PASSWORD;
  const email = process.env.PISMU_EMAIL?.trim();
  const name = process.env.PISMU_NAME?.trim() || "PISMU - ORD";
  const resetPassword = process.argv.includes("--reset-password");

  if (!username || !password || !email) {
    console.error("PISMU_USERNAME, PISMU_PASSWORD and PISMU_EMAIL must be set in .env");
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_URI);

    const pwCheck = await validatePassword(password);
    if (!pwCheck.valid) {
      console.error(`PISMU_PASSWORD rejected: ${pwCheck.errors.join(" ")}`);
      process.exit(1);
    }

    const existing = await User.findOne({ $or: [{ username }, { email }] });
    if (existing && existing.username !== username) {
      console.error(`Email ${email} already belongs to user "${existing.username}"`);
      process.exit(1);
    }

    const profile = {
      name,
      email,
      designation: "ORD",
      position: "PISMU",
      isVerified: true,
      approvalStatus: "approved",
      approvedAt: existing?.approvedAt || new Date(),
    };

    if (existing) {
      const update = { ...profile, ...PISMU_FLAGS };
      if (resetPassword) update.password = await bcrypt.hash(password, 10);
      await User.updateOne({ _id: existing._id }, { $set: update });
      console.log(
        `Updated "${username}" access flags${resetPassword ? " and password" : ""}`
      );
    } else {
      await User.create({
        username,
        password: await bcrypt.hash(password, 10),
        ...profile,
        ...PISMU_FLAGS,
      });
      console.log(`Created "${username}"`);
    }

    const previewArg = process.argv.find((a) => a.startsWith("--preview="));
    if (previewArg || process.argv.includes("--send-credentials")) {
      const { html, text } = buildAccountCredentialsEmail({
        name,
        username,
        email,
        password,
        loginLink: process.env.PISMU_LOGIN_URL?.trim() || DEFAULT_LOGIN_URL,
        canDo: CAN_DO,
        cannotDo: CANNOT_DO,
      });
      if (previewArg) {
        const { writeFile } = await import("fs/promises");
        const file = previewArg.slice("--preview=".length);
        await writeFile(file, html, "utf8");
        console.log(`Credentials email written to ${file} (not sent)`);
      } else {
        const result = await sendAccountCredentialsEmail({ to: email, html, text });
        if (result?.skipped) {
          console.error(`Credentials email NOT sent (${result.reason || "DISABLE_EMAIL=true"})`);
          process.exit(1);
        }
        console.log(`Credentials email sent to ${email} (${result?.messageId || "no message id"})`);
        closeEmailTransport();
      }
    }
    process.exit(0);
  } catch (err) {
    console.error("Failed to seed PISMU account", err);
    process.exit(1);
  }
};

run();
