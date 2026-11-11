import PayslipRequest from "../models/PayslipRequest.js";
import EmployeeDoc from "../models/employeeDocModel.js";
import { getSocketInstance } from "../socket.js";
import User from "../models/User.js";
import AuditLog from "../models/AuditLog.js";
import Employee from "../models/Employee.js";
import { sendPayslipDeliveryEmail, sendRequestAcknowledgmentEmail } from "../utils/email.js";
import { buildPayslipEmail, buildRequestAcknowledgmentEmail } from "../utils/emailTemplates.js";
import { hasAdminBypass } from "../utils/permissions.js";
import { MAX_REQUEST_MONTHS, releaseHeldRequest } from "./dtrRequestController.js";
import { offerInstantPayslip } from "./payslipSelfServiceController.js";

/**
 * File payslip requests — one per period — and notify HR. Shared by the HR
 * route below and the verified public portal (portalVerificationController).
 *
 * @param {object} args
 * @param {string} args.employeeId  the employee's empId
 * @param {string} args.email
 * @param {string[]} args.periods
 * @param {boolean} [args.emailVerified]   requester entered the emailed code
 * @param {object}  [args.veraEmailCheck]  VERA's ownership verdict; "suspicious" holds the request
 * @param {boolean} [args.offerInstant]    run the self-service check (portal only)
 */
export async function filePayslipRequests({
  employeeId,
  email,
  periods,
  emailVerified = false,
  veraEmailCheck = null,
  offerInstant = false,
}) {
  const hold = veraEmailCheck?.verdict === "suspicious";
  // A shared batch id groups the months from this single submission so the
  // admin panel can present them as one request.
  const batchId = `PSB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const created = [];
  const reused = [];

  for (const period of periods) {
    // Idempotency: a month that is still open (pending / on hold) is reused, not
    // duplicated. A month that was already sent may be requested again.
    const existing = await PayslipRequest.findOne({
      employeeId: { $eq: String(employeeId) },
      period,
      status: { $in: ["pending", "on_hold"] },
    });
    if (existing) {
      reused.push(existing);
      continue;
    }
    created.push(
      await PayslipRequest.create({
        employeeId,
        period,
        email,
        batchId,
        emailVerified,
        status: hold ? "on_hold" : "pending",
        ...(veraEmailCheck ? { veraEmailCheck: { ...veraEmailCheck, checkedAt: new Date() } } : {}),
      })
    );
  }

  // Emit a realtime notification for each newly-created request.
  const io = getSocketInstance();
  if (io) {
    for (const doc of created) {
      io.emit("newNotification", { ...doc.toObject(), type: "PayslipRequest" });
    }
  }

  // Single acknowledgment email listing all requested months (Gmail only).
  try {
    const isGmail = /^[^\s@]+@gmail\.com$/i.test(email);
    if (isGmail && created.length) {
      const html = buildRequestAcknowledgmentEmail({
        requestType: 'Payslip',
        employeeId,
        period: created.map((d) => d.period).join(', '),
      });
      sendRequestAcknowledgmentEmail({
        to: email,
        subject: `Payslip Request Received — ${employeeId}`,
        html,
      }).catch(err => console.warn('[Payslip] Acknowledgment email failed:', err?.message));
    }
  } catch (ackErr) {
    console.warn('[Payslip] Could not queue acknowledgment email:', ackErr?.message);
  }

  // VERA's readiness check / instant download (no-op unless enabled in Settings).
  // Never for a held request: HR has to confirm the email first.
  const instant =
    offerInstant && !hold
      ? await offerInstantPayslip({ employeeId, email, requests: created })
      : { available: false };

  return { created, reused, batchId, instant, onHold: hold && created.length > 0 };
}

/**
 * POST /payslip-requests — HR / back-office (authenticated).
 * The public portal files through /api/portal/verify (email code + VERA check).
 *
 * Body: { employeeId, email, periods: ["YYYY-MM", ...] }
 *   or: { employeeId, email, period }  — one period, e.g. "YYYY-MM" or the
 *       cut-off range "YYYY-MM-DD - YYYY-MM-DD" the Send Payslip dialog uses.
 */
export const createPayslipRequest = async (req, res) => {
  try {
    const employeeId = String(req.body?.employeeId || "").trim().slice(0, 40);
    const email = String(req.body?.email || "").trim().slice(0, 254);

    let periods;
    if (Array.isArray(req.body?.periods)) {
      periods = [
        ...new Set(
          req.body.periods
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter((p) => /^\d{4}-\d{2}$/.test(p))
        ),
      ].sort();
      if (periods.length > MAX_REQUEST_MONTHS) {
        return res.status(400).json({
          success: false,
          code: 'TOO_MANY_MONTHS',
          message: `You can request up to ${MAX_REQUEST_MONTHS} months at a time.`,
        });
      }
    } else {
      // A single period may be a month or a cut-off range. The month-only
      // filter used to reject the range HR's Send Payslip dialog sends, so that
      // flow failed with a 400 before any email went out.
      const p = String(req.body?.period || "").trim();
      const ok = /^\d{4}-\d{2}$/.test(p) || /^\d{4}-\d{2}-\d{2} - \d{4}-\d{2}-\d{2}$/.test(p);
      periods = ok ? [p] : [];
    }

    if (!employeeId || !periods.length || !email) {
      return res.status(400).json({ success: false, message: "employeeId, period(s), and email are required" });
    }

    const r = await filePayslipRequests({ employeeId, email, periods });
    const all = [...r.created, ...r.reused];
    return res.status(r.created.length ? 201 : 200).json({
      success: true,
      data: all,
      batchId: r.batchId,
      createdCount: r.created.length,
      reusedCount: r.reused.length,
      createdPeriods: r.created.map((d) => d.period),
      pendingPeriods: r.reused.map((d) => d.period),
      // Single-request callers (the Send Payslip dialog) read this.
      request: all[0] || null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to create payslip request" });
  }
};

export const releasePayslipRequest = releaseHeldRequest(PayslipRequest, 'Payslip');

// ✅ New controller for GET
export const getPayslipRequests = async (req, res) => {
  try {
    // Only return pending (unsent) requests as active notifications
    const requests = await PayslipRequest.find({ status: { $ne: 'sent' } }).sort({ createdAt: -1 });
    res.json({ success: true, data: requests });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to fetch payslip requests" });
  }
};

export const markAllPayslipRequestsAsRead = async (req, res) => {
  try {
    await PayslipRequest.updateMany({}, { $set: { read: true } });
    res.json({ success: true, message: "All requests marked as read" });
  } catch (error) {
    console.error("Error marking all requests as read:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

export const markNotificationAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const request = await PayslipRequest.findById(id);

    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    request.read = true;
    await request.save();

    res.json({ success: true, data: request });
  } catch (error) {
    console.error("Error marking request as read:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

// Update payslip request (supports toggling 'hidden')
export const updatePayslipRequest = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    let caller = null;
    if (callerId) caller = await User.findById(callerId);
    // Fallback: sometimes the token contains user flags directly
    if (!caller && req.user && typeof req.user === 'object') caller = req.user;
    if (!caller) {
      console.warn('updatePayslipRequest: no caller resolved', { callerId, tokenPayload: req.user });
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const allowedToManage = !!(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev || caller.userType === 'developer');
    if (!allowedToManage) {
      console.warn('updatePayslipRequest: permission denied', { callerId, caller: { id: caller._id || caller.id, isAdmin: caller.isAdmin, canManageNotifications: caller.canManageNotifications, canAccessNotifications: caller.canAccessNotifications, canSeeDev: caller.canSeeDev, userType: caller.userType } });
      return res.status(403).json({ success: false, message: 'Forbidden: insufficient permissions' });
    }

    const { id } = req.params;
    const body = req.body || {};
    const allowed = ['hidden'];
    const changes = {};
    Object.keys(body).forEach(k => { if (allowed.includes(k)) changes[k] = body[k]; });
    const updated = await PayslipRequest.findByIdAndUpdate(id, { $set: changes }, { new: true });
    if (!updated) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to update payslip request' });
  }
};

export const deletePayslipRequest = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev)) {
      return res.status(403).json({ success: false, message: 'Forbidden: insufficient permissions to delete payslip request' });
    }

    const { id } = req.params;
    const deleted = await PayslipRequest.findByIdAndDelete(id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: deleted });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to delete payslip request' });
  }
};

// Send payslip email with attached PDF (base64) and update request
export const sendPayslipEmail = async (req, res) => {
  try {
    const { id } = req.params;
    const { pdfBase64, filename = 'payslip.pdf', subject, bodyHtml } = req.body || {};
    if (!pdfBase64) return res.status(400).json({ success: false, message: 'pdfBase64 is required' });

    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev || caller.canViewPayroll)) {
      return res.status(403).json({ success: false, message: 'Forbidden: insufficient permissions' });
    }

  const row = await PayslipRequest.findById(id);
    if (!row) return res.status(404).json({ success: false, message: 'Payslip request not found' });
    if (row.status === 'on_hold') {
      return res.status(409).json({
        success: false,
        code: 'ON_HOLD',
        message: 'VERA held this request: the email may not belong to the employee. Verify it, then release the request before sending.',
      });
    }

    // Allow up to 5 resends after the initial send
    const maxResends = 5;
    const currentResends = Number(row.resendCount || 0);
    const alreadySentOnce = !!row.sentAt;
    if (alreadySentOnce && currentResends >= maxResends) {
      return res.status(429).json({
        success: false,
        code: 'RESEND_LIMIT_REACHED',
        message: `Resend limit reached. You can resend up to ${maxResends} times for this payslip request.`,
        resendCount: currentResends,
        maxResends,
      });
    }

    // Retrieve employee document early for template enrichment
    let employeeDoc = null;
    try {
      if (row.employeeId) {
        employeeDoc = await Employee.findOne({ empId: row.employeeId }).lean();
      }
    } catch (_) {}

    // Use shared corporate template (text-only branding; no logo inline/attachment)
    const html = buildPayslipEmail({ period: row.period, employee: employeeDoc, customMessage: bodyHtml });

    let info;
    let simulated = false;
    try {
      // Normalize pdf payload to raw base64
      const extractBase64 = (s) => {
        try {
          const str = String(s || '');
          const noHash = str.split('#')[0];
          const m = noHash.match(/^data:application\/pdf[^,]*,(.*)$/i);
          const b64 = m ? m[1] : noHash;
          return b64.replace(/\s+/g, '');
        } catch {
          return String(s || '');
        }
      };
      const rawBase64 = extractBase64(pdfBase64);
      const pdfBuffer = Buffer.from(rawBase64, 'base64');

      info = await sendPayslipDeliveryEmail({
        to: row.email,
        subject: subject || `Payslip ${row.period}`,
        html,
        pdfBuffer,
        filename,
      });
      if (info && info.skipped) {
        console.log('[Payslip] Email sending disabled (DISABLE_EMAIL). Marking as simulated.');
        simulated = true;
      }
    } catch (mailErr) {
      console.error('Failed to send payslip email', mailErr);
      return res.status(502).json({ success: false, message: 'Failed to send email', error: mailErr.message });
    }

    const now = new Date();
    if (!row.sentAt) {
      row.sentAt = now; // first send
    } else {
      // subsequent resend
      row.resendCount = currentResends + 1;
      row.lastSentAt = now;
    }
    row.sentBy = caller._id?.toString() || caller.id || 'unknown';
    row.status = 'sent';
    row.emailMessageId = info?.messageId;
    await row.save();

    // Audit log: record email sent under employee records/history
    try {
      await AuditLog.create({
        action: 'payslip:email-sent',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: {
          requestId: row._id?.toString(),
          empId: row.employeeId,
          employeeObjectId: employeeDoc?._id || null,
          period: row.period,
          email: row.email,
          filename,
          messageId: row.emailMessageId,
          sentAt: row.sentAt,
        },
      });
    } catch (e) {
      // non-fatal
      console.warn('Failed to write payslip email audit log', e);
    }

    const io = getSocketInstance();
    if (io) {
      io.emit('payslipSent', { id: row._id, employeeId: row.employeeId, period: row.period, sentAt: row.sentAt });
    }

    // Save the request email to the employee's profile (addToSet avoids duplicates)
    if (row.email && row.employeeId) {
      try {
        await Employee.updateOne(
          { empId: row.employeeId },
          { $addToSet: { emails: row.email } }
        );
      } catch (e) {
        console.warn('Failed to save email to employee profile', e);
      }
    }

    // Ensure a System Reports entry exists/updated for this payslip
    try {
      const empId = row.employeeId;
      const period = row.period;
      const docType = 'Payslip';
      const description = `Payslip emailed to ${row.email} for ${period}`;
      const createdBy = caller?.username || caller?.email || caller?._id?.toString() || 'system';

      let existingDoc = await EmployeeDoc.findOne({ empId, docType, period });
      if (existingDoc) {
        // Update description to reflect email action; keep original dateIssued/docNo
        existingDoc.description = description;
        // Preserve any payload/isFullMonthRange fields already present
        await existingDoc.save();
        try { if (io) io.emit('employeeDoc:created', { ...existingDoc.toObject(), isNew: false }); } catch (_) {}
      } else {
        // Create a new doc with docNo computed by the period's year (preferred)
        let year;
        if (typeof period === 'string') {
          const parts = period.split(' - ');
          const start = parts && parts.length > 0 ? new Date(parts[0]) : null;
          year = start && !isNaN(start.getTime()) ? start.getFullYear() : undefined;
        }
        const basis = new Date();
        if (!year) year = basis.getFullYear();
        let yearlyCount = 0;
        try {
          const periodRegex = new RegExp(`^${year}-`);
          yearlyCount = await EmployeeDoc.countDocuments({ docType: 'Payslip', period: { $regex: periodRegex } });
        } catch (_) {
          yearlyCount = 0;
        }
        if (!yearlyCount) {
          const yearStart = new Date(year, 0, 1);
          const nextYearStart = new Date(year + 1, 0, 1);
          yearlyCount = await EmployeeDoc.countDocuments({
            docType: 'Payslip',
            $or: [
              { dateIssued: { $gte: yearStart, $lt: nextYearStart } },
              { dateIssued: { $exists: false }, createdAt: { $gte: yearStart, $lt: nextYearStart } },
            ],
          });
        }
        const docNo = yearlyCount + 1;
        const newDoc = await EmployeeDoc.create({
          empId,
          docType,
          period,
          dateIssued: basis.toISOString(),
          description,
          createdBy,
          docNo,
        });
        try { if (io) io.emit('employeeDoc:created', { ...newDoc.toObject(), isNew: true }); } catch (_) {}
      }
    } catch (docErr) {
      console.warn('Failed to upsert System Reports entry for emailed payslip', docErr);
      // non-fatal
    }

    res.json({ success: true, data: row, simulated, resendCount: Number(row.resendCount || 0), maxResends });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Unexpected error sending payslip email' });
  }
};
