/**
 * Public request portal — email verification + VERA ownership check.
 *
 * The DTR and Payslip forms no longer file a request directly:
 *
 *   1. POST /api/portal/verify/start
 *        The employee is resolved by exact ID / full name. A 6-digit code is
 *        emailed to the address the requester typed. Nothing is filed yet, and
 *        the response reveals nothing about the employee's record.
 *
 *   2. POST /api/portal/verify/confirm
 *        A correct code proves the requester controls that inbox. VERA then
 *        checks the inbox is plausibly the EMPLOYEE's (utils/veraEmailCheck):
 *        on record → trusted; carries their name → likely; otherwise, or if it
 *        belongs to / was used for someone else → suspicious, and the request
 *        is filed ON HOLD for HR to verify before anything is sent.
 *
 * The requester is told a request is under review, never which check failed,
 * so the portal cannot be used to probe whose email is whose.
 */
import crypto from "crypto";
import mongoose from "mongoose";

import PortalVerification from "../models/PortalVerification.js";
import Employee from "../models/Employee.js";
import { resolveEmployeeExact } from "./employeeController.js";
import { fileDtrRequests, normalizePeriods, monthRange } from "./dtrRequestController.js";
import { filePayslipRequests } from "./payslipRequestController.js";
import { assessEmailOwnership } from "../utils/veraEmailCheck.js";
import { sendPortalRequestCodeEmail } from "../utils/email.js";
import { clientIp, makeRateLimiter, maskEmail } from "../utils/portalGuard.js";

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const GMAIL_RX = /^[^\s@]+@gmail\.com$/i;

const hashCode = (id, code) => crypto.createHash("sha256").update(`${String(id)}:${code}`).digest("hex");

// Per visitor: at most 6 codes per 15 minutes. Per address: the cooldown below.
const startLimiter = makeRateLimiter({ windowMs: 15 * 60 * 1000, max: 6 });
const LABEL = { dtr: "DTR", payslip: "payslip" };

// @route POST /api/portal/verify/start   { kind, employee, email, periods }
export const startVerification = async (req, res) => {
  try {
    const kind = req.body?.kind === "payslip" ? "payslip" : req.body?.kind === "dtr" ? "dtr" : null;
    const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 254);
    const { periods, error } = normalizePeriods(req.body?.periods);

    if (!kind) return res.status(400).json({ success: false, message: "Unknown request type." });
    if (error) return res.status(400).json({ success: false, code: "TOO_MANY_MONTHS", message: error });
    if (!periods.length) return res.status(400).json({ success: false, message: "Select at least one month." });
    if (!GMAIL_RX.test(email)) {
      return res.status(400).json({ success: false, message: "Enter a Gmail address (@gmail.com)." });
    }

    if (process.env.NODE_ENV !== "test" || req.headers["x-test-rate-limit"]) {
      const lim = startLimiter(clientIp(req));
      if (!lim.ok) {
        return res
          .status(429)
          .json({ success: false, code: "RATE_LIMITED", message: "Too many attempts. Please wait a few minutes and try again." });
      }
    }

    const employee = await resolveEmployeeExact(req.body?.employee);
    if (!employee) {
      return res.status(400).json({
        success: false,
        code: "EMPLOYEE_NOT_FOUND",
        message: "We couldn't confirm that employee. Enter your full employee ID, or your full name as on record.",
      });
    }

    // One code per address per minute, so the form cannot flood an inbox.
    const recent = await PortalVerification.findOne({
      email,
      createdAt: { $gt: new Date(Date.now() - RESEND_COOLDOWN_MS) },
      verifiedAt: { $exists: false },
    }).lean();
    if (recent) {
      return res.status(429).json({
        success: false,
        code: "COOLDOWN",
        message: "A code was just sent to this address. Please wait a minute before requesting another.",
      });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    const doc = new PortalVerification({
      kind,
      employeeId: employee._id,
      empId: employee.empId,
      email,
      periods,
      codeHash: "pending",
      ip: clientIp(req),
      expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60 * 1000),
    });
    doc.codeHash = hashCode(doc._id, code);
    await doc.save();

    try {
      await sendPortalRequestCodeEmail({ to: email, name: employee.name, code, requestLabel: LABEL[kind], ttlMinutes: CODE_TTL_MIN });
    } catch (mailErr) {
      console.error("[Portal] code email failed:", mailErr?.message);
      await PortalVerification.deleteOne({ _id: doc._id });
      return res.status(502).json({ success: false, message: "We couldn't send the code. Please try again in a moment." });
    }

    return res.json({
      success: true,
      verificationId: String(doc._id),
      maskedEmail: maskEmail(email),
      expiresInMinutes: CODE_TTL_MIN,
      resendAfterSeconds: RESEND_COOLDOWN_MS / 1000,
    });
  } catch (err) {
    console.error("[Portal] start verification failed:", err);
    return res.status(500).json({ success: false, message: "Something went wrong. Please try again." });
  }
};

// @route POST /api/portal/verify/confirm   { verificationId, code }
export const confirmVerification = async (req, res) => {
  const INVALID = { success: false, code: "INVALID_CODE", message: "Invalid or expired code." };
  try {
    const { verificationId } = req.body || {};
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!mongoose.Types.ObjectId.isValid(verificationId) || code.length !== 6) return res.status(400).json(INVALID);

    const doc = await PortalVerification.findById(verificationId);
    if (!doc || doc.verifiedAt || doc.expiresAt <= new Date() || doc.attempts >= MAX_ATTEMPTS) {
      return res.status(400).json(INVALID);
    }
    const a = Buffer.from(doc.codeHash, "hex");
    const b = Buffer.from(hashCode(doc._id, code), "hex");
    if (!(a.length === b.length && crypto.timingSafeEqual(a, b))) {
      doc.attempts += 1;
      await doc.save();
      const left = MAX_ATTEMPTS - doc.attempts;
      return res.status(400).json({
        ...INVALID,
        message: left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many wrong codes. Start again to get a new one.",
      });
    }

    // Spend the code first so a slow filing cannot be replayed.
    doc.verifiedAt = new Date();
    await doc.save();

    const employee = await Employee.findById(doc.employeeId).lean();
    if (!employee || employee.isResigned) return res.status(400).json(INVALID);

    // VERA: is this inbox the employee's?
    const veraEmailCheck = await assessEmailOwnership(employee, doc.email);

    if (doc.kind === "dtr") {
      const r = await fileDtrRequests({
        employeeId: employee.empId,
        email: doc.email,
        ranges: doc.periods.map((p) => ({ period: p, ...monthRange(p) })),
        emailVerified: true,
        veraEmailCheck,
      });
      return res.status(r.created.length ? 201 : 200).json({
        success: true,
        onHold: r.onHold,
        createdPeriods: r.createdPeriods,
        pendingPeriods: r.pendingPeriods,
      });
    }

    const r = await filePayslipRequests({
      employeeId: employee.empId,
      email: doc.email,
      periods: doc.periods,
      emailVerified: true,
      veraEmailCheck,
      offerInstant: true,
    });
    return res.status(r.created.length ? 201 : 200).json({
      success: true,
      onHold: r.onHold,
      createdPeriods: r.created.map((d) => d.period),
      pendingPeriods: r.reused.map((d) => d.period),
      instant: r.instant,
    });
  } catch (err) {
    console.error("[Portal] confirm verification failed:", err);
    return res.status(500).json({ success: false, message: "Something went wrong. Please try again." });
  }
};
