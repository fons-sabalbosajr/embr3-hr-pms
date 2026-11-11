import DTRRequest from "../models/DTRRequest.js";
import { getSocketInstance } from "../socket.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import AuditLog from "../models/AuditLog.js";
import { sendRequestAcknowledgmentEmail, sendDTRDeliveryEmail } from "../utils/email.js";
import { buildRequestAcknowledgmentEmail, buildDTREmail } from "../utils/emailTemplates.js";
import { hasAdminBypass } from "../utils/permissions.js";

/** Most months one public submission may cover (DTR and payslip alike). */
export const MAX_REQUEST_MONTHS = 12;

const pad2 = (n) => String(n).padStart(2, "0");

/** "2026-05" → { startDate: "2026-05-01", endDate: "2026-05-31" } (same string form the form used to send). */
const monthRange = (period) => {
  const [y, m] = period.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { startDate: `${y}-${pad2(m)}-01`, endDate: `${y}-${pad2(m)}-${pad2(lastDay)}` };
};

export { monthRange };

const monthLabel = (period) => {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};

/**
 * Normalize a list of "YYYY-MM" months: valid, unique, oldest first.
 * @returns {{ periods: string[], error?: string }}
 */
export function normalizePeriods(list) {
  const periods = [
    ...new Set(
      (Array.isArray(list) ? list : [])
        .map((p) => (typeof p === "string" ? p.trim() : ""))
        .filter((p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p))
    ),
  ].sort();
  if (periods.length > MAX_REQUEST_MONTHS) {
    return { periods, error: `You can request up to ${MAX_REQUEST_MONTHS} months at a time.` };
  }
  return { periods };
}

/** Statuses a new request for the same month should reuse instead of duplicating. */
const OPEN_STATUSES = ["pending", "on_hold"];

/**
 * File DTR requests — one per month — and notify HR. Shared by the HR route
 * below and the verified public portal (portalVerificationController).
 *
 * @param {object} args
 * @param {string} args.employeeId   the employee's empId
 * @param {string} args.email
 * @param {Array<{period?:string,startDate:string,endDate:string}>} args.ranges
 * @param {boolean} [args.emailVerified]  requester entered the emailed code
 * @param {object}  [args.veraEmailCheck] VERA's ownership verdict; "suspicious" holds the request
 */
export async function fileDtrRequests({ employeeId, email, ranges, emailVerified = false, veraEmailCheck = null }) {
  const hold = veraEmailCheck?.verdict === "suspicious";
  const batchId = ranges.length > 1 ? `DTB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : undefined;
  const created = [];
  const createdPeriods = [];
  const reused = [];
  const pendingPeriods = [];

  for (const r of ranges) {
    const existing = await DTRRequest.findOne({
      employeeId: { $eq: employeeId },
      startDate: new Date(r.startDate),
      endDate: new Date(r.endDate),
      status: { $in: OPEN_STATUSES },
    });
    if (existing) {
      reused.push(existing);
      if (r.period) pendingPeriods.push(r.period);
      continue;
    }
    created.push(
      await DTRRequest.create({
        employeeId,
        startDate: r.startDate,
        endDate: r.endDate,
        email,
        batchId,
        emailVerified,
        status: hold ? "on_hold" : "pending",
        ...(veraEmailCheck ? { veraEmailCheck: { ...veraEmailCheck, checkedAt: new Date() } } : {}),
      })
    );
    if (r.period) createdPeriods.push(r.period);
  }

  const io = getSocketInstance();
  if (io) {
    for (const doc of created) {
      io.emit("newNotification", {
        type: "DTRRequest",
        id: String(doc._id),
        employeeId: doc.employeeId,
        createdAt: doc.createdAt,
        read: !!doc.read,
        hidden: !!doc.hidden,
        batchId: doc.batchId || null,
        startDate: doc.startDate,
        endDate: doc.endDate,
        status: doc.status,
        email: doc.email,
        emailVerified: !!doc.emailVerified,
        veraEmailCheck: doc.veraEmailCheck || null,
        title: `DTR Request - ${doc.employeeId}`,
        body: `${new Date(doc.startDate).toLocaleDateString()} - ${new Date(doc.endDate).toLocaleDateString()}`,
      });
    }
  }

  // One acknowledgment email for the whole submission (Gmail only, non-blocking).
  try {
    const isGmail = /^[^\s@]+@gmail\.com$/i.test(email);
    if (isGmail && created.length) {
      const html = buildRequestAcknowledgmentEmail({
        requestType: "DTR",
        employeeId,
        startDate: created[0].startDate,
        endDate: created[created.length - 1].endDate,
        periodsLabel: createdPeriods.length > 1 ? createdPeriods.map(monthLabel).join(", ") : undefined,
      });
      sendRequestAcknowledgmentEmail({
        to: email,
        subject: `DTR Request Received — ${employeeId}`,
        html,
      }).catch((err) => console.warn("[DTR] Acknowledgment email failed:", err?.message));
    }
  } catch (ackErr) {
    console.warn("[DTR] Could not queue acknowledgment email:", ackErr?.message);
  }

  return { created, reused, createdPeriods, pendingPeriods, batchId: batchId || null, onHold: hold && created.length > 0 };
}

/**
 * POST /dtr-requests — HR / back-office (authenticated).
 * The public portal files through /api/portal/verify (email code + VERA check).
 *
 * Body: { employeeId, email, periods: ["YYYY-MM", ...] }   ← one or more months
 *   or: { employeeId, email, startDate, endDate }          ← single range
 */
export const createDTRRequest = async (req, res) => {
  try {
    const body = req.body || {};
    const employeeId = String(body.employeeId || "").trim().slice(0, 40);
    const email = String(body.email || "").trim().slice(0, 254);

    let ranges = [];
    if (Array.isArray(body.periods)) {
      const { periods, error } = normalizePeriods(body.periods);
      if (error) return res.status(400).json({ success: false, code: "TOO_MANY_MONTHS", message: error });
      ranges = periods.map((p) => ({ period: p, ...monthRange(p) }));
    } else if (body.startDate && body.endDate) {
      ranges = [{ period: null, startDate: body.startDate, endDate: body.endDate }];
    }

    if (!employeeId || !email || !ranges.length) {
      return res.status(400).json({ success: false, message: "employeeId, period(s) and email are required" });
    }

    const r = await fileDtrRequests({ employeeId, email, ranges });
    const all = [...r.created, ...r.reused];
    res.status(r.created.length ? 201 : 200).json({
      success: true,
      data: all.length === 1 ? all[0] : all, // single object for single-range callers
      batchId: r.batchId,
      createdCount: r.created.length,
      reusedCount: r.reused.length,
      createdPeriods: r.createdPeriods,
      pendingPeriods: r.pendingPeriods,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to create DTR request" });
  }
};

export const getDTRRequests = async (_req, res) => {
  try {
    // Only return pending (unsent) requests as active notifications
    const rows = await DTRRequest.find({ status: { $ne: 'sent' } }).sort({ createdAt: -1 });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to fetch DTR requests" });
  }
};

export const markDTRRequestAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const row = await DTRRequest.findById(id);
    if (!row) return res.status(404).json({ success: false, message: "Request not found" });
    row.read = true;
    await row.save();
    res.json({ success: true, data: row });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to mark as read" });
  }
};

export const markAllDTRRequestsAsRead = async (_req, res) => {
  try {
    await DTRRequest.updateMany({}, { $set: { read: true } });
    res.json({ success: true, message: "All dtr requests marked as read" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Failed to mark all as read" });
  }
};

export const updateDTRRequest = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    let caller = null;
    if (callerId) caller = await User.findById(callerId);
    if (!caller && req.user && typeof req.user === 'object') caller = req.user;
    if (!caller) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const allowed = !!(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev || caller.userType === 'developer');
    if (!allowed) return res.status(403).json({ success: false, message: 'Forbidden' });

    const { id } = req.params;
    const body = req.body || {};
    const whitelist = ['hidden'];
    const changes = {};
    Object.keys(body).forEach(k => { if (whitelist.includes(k)) changes[k] = body[k]; });
    const updated = await DTRRequest.findByIdAndUpdate(id, { $set: changes }, { new: true });
    if (!updated) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to update DTR request' });
  }
};

/** "data:application/pdf;base64,AAAA#toolbar" → raw base64 → Buffer */
const pdfBufferFrom = (s) => {
  const str = String(s || "").split("#")[0];
  const m = str.match(/^data:application\/pdf[^,]*,(.*)$/i);
  return Buffer.from((m ? m[1] : str).replace(/\s+/g, ""), "base64");
};

/**
 * POST /dtr-requests/send-batch   { items: [{ id, pdfBase64, filename }], customMessage? }
 *
 * Send the DTRs of one request — usually every month of a multi-month
 * submission — in ONE email with one PDF per month, then mark each request
 * sent. The PDFs are generated in the browser by the same Form 48 generator as
 * every other DTR screen ("Generate & send" on the request notification).
 *
 * All items must belong to the same employee and recipient, and none may be on
 * hold: a held request needs HR to confirm the email first.
 */
const MAX_BATCH = 12;
const MAX_RESENDS = 5;

export const sendDTRBatch = async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ success: false, message: "No DTRs to send." });
    if (items.length > MAX_BATCH) {
      return res.status(400).json({ success: false, message: `Send at most ${MAX_BATCH} DTRs at a time.` });
    }
    if (items.some((i) => !i?.id || !i?.pdfBase64)) {
      return res.status(400).json({ success: false, message: "Each DTR needs its request id and PDF." });
    }

    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller) return res.status(401).json({ success: false, message: "Unauthorized" });

    const ids = [...new Set(items.map((i) => String(i.id)))];
    const rows = await DTRRequest.find({ _id: { $in: ids } });
    if (rows.length !== ids.length) return res.status(404).json({ success: false, message: "A DTR request was not found." });

    const byId = new Map(rows.map((r) => [String(r._id), r]));
    const employees = new Set(rows.map((r) => r.employeeId));
    const emails = new Set(rows.map((r) => String(r.email || "").toLowerCase()));
    if (employees.size !== 1 || emails.size !== 1) {
      return res.status(400).json({ success: false, message: "All DTRs in one email must be for the same employee and address." });
    }
    const held = rows.find((r) => r.status === "on_hold");
    if (held) {
      return res.status(409).json({
        success: false,
        code: "ON_HOLD",
        message: "VERA held this request: confirm the email belongs to the employee and release it before sending.",
      });
    }
    const overLimit = rows.find((r) => r.sentAt && Number(r.resendCount || 0) >= MAX_RESENDS);
    if (overLimit) {
      return res.status(429).json({ success: false, code: "RESEND_LIMIT_REACHED", message: `Resend limit (${MAX_RESENDS}) reached for one of these DTRs.` });
    }

    const ordered = items
      .map((i) => ({ ...i, row: byId.get(String(i.id)) }))
      .sort((a, b) => new Date(a.row.startDate) - new Date(b.row.startDate));
    const first = ordered[0].row;
    const last = ordered[ordered.length - 1].row;

    let employeeDoc = null;
    try {
      employeeDoc = await Employee.findOne({ empId: first.employeeId }).lean();
    } catch (_) {}

    const monthOf = (d) => new Date(d).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
    const periodsLabel = ordered.length > 1 ? ordered.map((o) => monthOf(o.row.startDate)).join(", ") : undefined;

    const html = buildDTREmail({
      startDate: first.startDate,
      endDate: last.endDate,
      employee: employeeDoc,
      customMessage: req.body?.customMessage,
      periodsLabel,
      count: ordered.length,
    });

    const attachments = ordered.map((o, idx) => ({
      filename: String(o.filename || `dtr_${first.employeeId}_${idx + 1}.pdf`).replace(/[^\w.\- ]+/g, "_"),
      content: pdfBufferFrom(o.pdfBase64),
    }));
    if (attachments.some((a) => a.content.length < 100 || a.content.subarray(0, 4).toString() !== "%PDF")) {
      return res.status(400).json({ success: false, message: "One of the DTR files is not a valid PDF. Regenerate and try again." });
    }

    let info;
    let simulated = false;
    try {
      info = await sendDTRDeliveryEmail({
        to: first.email,
        subject:
          ordered.length > 1
            ? `Daily Time Records — ${monthOf(first.startDate)} to ${monthOf(last.startDate)}`
            : `Daily Time Record — ${monthOf(first.startDate)}`,
        html,
        attachments,
      });
      simulated = !!info?.skipped;
    } catch (mailErr) {
      console.error("Failed to send DTR batch email", mailErr);
      return res.status(502).json({ success: false, message: "Failed to send email", error: mailErr.message });
    }

    const now = new Date();
    for (const o of ordered) {
      const row = o.row;
      if (!row.sentAt) row.sentAt = now;
      else {
        row.resendCount = Number(row.resendCount || 0) + 1;
        row.lastSentAt = now;
      }
      row.sentBy = caller._id?.toString() || "unknown";
      row.status = "sent";
      row.emailMessageId = info?.messageId;
      await row.save();
    }

    try {
      await AuditLog.create({
        action: "dtr:email-sent",
        performedBy: caller._id,
        performedByName: caller.name || caller.email,
        details: {
          requestIds: ordered.map((o) => String(o.row._id)),
          empId: first.employeeId,
          periods: ordered.map((o) => ({ startDate: o.row.startDate, endDate: o.row.endDate })),
          email: first.email,
          files: attachments.map((a) => a.filename),
          messageId: info?.messageId,
          batch: true,
        },
      });
    } catch (e) {
      console.warn("Failed to write DTR batch audit log", e);
    }

    if (first.email && first.employeeId) {
      try {
        await Employee.updateOne({ empId: first.employeeId }, { $addToSet: { emails: first.email } });
      } catch (_) {}
    }

    const io = getSocketInstance();
    if (io) for (const o of ordered) io.emit("dtrSent", { id: o.row._id, employeeId: o.row.employeeId, sentAt: o.row.sentAt });

    return res.json({ success: true, sentCount: ordered.length, simulated, ids: ordered.map((o) => String(o.row._id)) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, message: "Unexpected error sending DTRs" });
  }
};

/**
 * Release a request VERA held (status on_hold → pending) after HR confirmed the
 * email belongs to the employee. Shared by the DTR and payslip routes.
 */
export const releaseHeldRequest = (Model, label) => async (req, res) => {
  try {
    const row = await Model.findById(req.params.id);
    if (!row) return res.status(404).json({ success: false, message: `${label} request not found` });
    if (row.status !== 'on_hold') {
      return res.status(409).json({ success: false, message: 'This request is not on hold.' });
    }
    const who = req.user?.name || req.user?.username || 'HR';
    row.status = 'pending';
    row.veraEmailCheck = { ...(row.veraEmailCheck?.toObject?.() || row.veraEmailCheck || {}), releasedByName: who, releasedAt: new Date() };
    await row.save();
    try {
      await AuditLog.create({
        action: `${label.toLowerCase()}:request-released`,
        performedBy: req.user?._id || req.user?.id || null,
        performedByName: who,
        details: { requestId: String(row._id), empId: row.employeeId, email: row.email, reasons: row.veraEmailCheck?.reasons || [] },
      });
    } catch (_) {}
    res.json({ success: true, data: row });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to release the request' });
  }
};

export const releaseDTRRequest = releaseHeldRequest(DTRRequest, 'DTR');

export const deleteDTRRequest = async (req, res) => {
  try {
    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const { id } = req.params;
    const deleted = await DTRRequest.findByIdAndDelete(id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: deleted });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Failed to delete DTR request' });
  }
};

// Send DTR email with attached PDF (base64) and update request status
export const sendDTREmail = async (req, res) => {
  try {
    const { id } = req.params;
    const { pdfBase64, filename = 'dtr.pdf', subject, bodyHtml } = req.body || {};
    if (!pdfBase64) return res.status(400).json({ success: false, message: 'pdfBase64 is required' });

    const callerId = req.user?.id || req.user?._id;
    const caller = callerId ? await User.findById(callerId) : null;
    if (!caller || !(hasAdminBypass(caller) || caller.canManageNotifications || caller.canAccessNotifications || caller.canSeeDev || caller.canViewDTR)) {
      return res.status(403).json({ success: false, message: 'Forbidden: insufficient permissions' });
    }

    const row = await DTRRequest.findById(id);
    if (!row) return res.status(404).json({ success: false, message: 'DTR request not found' });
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
        message: `Resend limit reached. You can resend up to ${maxResends} times for this DTR request.`,
        resendCount: currentResends,
        maxResends,
      });
    }

    // Retrieve employee document for template enrichment
    let employeeDoc = null;
    try {
      if (row.employeeId) {
        employeeDoc = await Employee.findOne({ empId: row.employeeId }).lean();
      }
    } catch (_) {}

    // Use shared corporate template
    const html = buildDTREmail({
      startDate: row.startDate,
      endDate: row.endDate,
      employee: employeeDoc,
      customMessage: bodyHtml,
    });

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

      const startLabel = row.startDate ? new Date(row.startDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '';

      info = await sendDTRDeliveryEmail({
        to: row.email,
        subject: subject || `Daily Time Record — ${startLabel}`,
        html,
        pdfBuffer,
        filename,
      });
      if (info && info.skipped) {
        console.log('[DTR] Email sending disabled (DISABLE_EMAIL). Marking as simulated.');
        simulated = true;
      }
    } catch (mailErr) {
      console.error('Failed to send DTR email', mailErr);
      return res.status(502).json({ success: false, message: 'Failed to send email', error: mailErr.message });
    }

    const now = new Date();
    if (!row.sentAt) {
      row.sentAt = now;
    } else {
      row.resendCount = currentResends + 1;
      row.lastSentAt = now;
    }
    row.sentBy = caller._id?.toString() || caller.id || 'unknown';
    row.status = 'sent';
    row.emailMessageId = info?.messageId;
    await row.save();

    // Audit log
    try {
      await AuditLog.create({
        action: 'dtr:email-sent',
        performedBy: caller?._id,
        performedByName: caller?.name || caller?.email,
        details: {
          requestId: row._id?.toString(),
          empId: row.employeeId,
          startDate: row.startDate,
          endDate: row.endDate,
          email: row.email,
          filename,
          messageId: row.emailMessageId,
          sentAt: row.sentAt,
        },
      });
    } catch (e) {
      console.warn('Failed to write DTR email audit log', e);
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

    const io = getSocketInstance();
    if (io) {
      io.emit('dtrSent', { id: row._id, employeeId: row.employeeId, sentAt: row.sentAt });
    }

    res.json({ success: true, data: row, simulated, resendCount: Number(row.resendCount || 0), maxResends });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Unexpected error sending DTR email' });
  }
};
