import nodemailer from "nodemailer";
import dotenv from "dotenv";

dotenv.config();

// Build a robust transport with env-driven configuration
const buildTransport = () => {
  const {
    SMTP_URL,
    EMAIL_SERVICE,
    EMAIL_HOST,
    EMAIL_PORT,
    EMAIL_SECURE,
    EMAIL_USER,
    EMAIL_PASS,
    EMAIL_POOL,
    EMAIL_POOL_MAX_CONNECTIONS,
    EMAIL_POOL_MAX_MESSAGES,
    EMAIL_CONNECTION_TIMEOUT_MS,
    EMAIL_SOCKET_TIMEOUT_MS,
    EMAIL_GREETING_TIMEOUT_MS,
  } = process.env;

  const pool = EMAIL_POOL ? EMAIL_POOL.toLowerCase() !== "false" : true;
  const maxConnections = parseInt(EMAIL_POOL_MAX_CONNECTIONS || "3", 10);
  const maxMessages = parseInt(EMAIL_POOL_MAX_MESSAGES || "100", 10);
  const connectionTimeout = parseInt(EMAIL_CONNECTION_TIMEOUT_MS || "10000", 10);
  const socketTimeout = parseInt(EMAIL_SOCKET_TIMEOUT_MS || "15000", 10);
  const greetingTimeout = parseInt(EMAIL_GREETING_TIMEOUT_MS || "10000", 10);

  // 1) If SMTP_URL is provided, prefer it
  if (SMTP_URL) {
    return nodemailer.createTransport(SMTP_URL, {
      pool,
      maxConnections,
      maxMessages,
      connectionTimeout,
      socketTimeout,
      greetingTimeout,
    });
  }

  // 2) If host is provided, use host/port
  if (EMAIL_HOST) {
    return nodemailer.createTransport({
      host: EMAIL_HOST,
      port: EMAIL_PORT ? Number(EMAIL_PORT) : 587,
      secure: EMAIL_SECURE ? EMAIL_SECURE.toLowerCase() === "true" : false,
      pool,
      maxConnections,
      maxMessages,
      connectionTimeout,
      socketTimeout,
      greetingTimeout,
      auth: EMAIL_USER && EMAIL_PASS ? { user: EMAIL_USER, pass: EMAIL_PASS } : undefined,
    });
  }

  // 3) Fallback: Gmail SMTP host config (works with App Password)
  // Avoid Nodemailer service shortcuts for more control and fewer surprises
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    pool,
    maxConnections,
    maxMessages,
    connectionTimeout,
    socketTimeout,
    greetingTimeout,
    auth: EMAIL_USER && EMAIL_PASS ? { user: EMAIL_USER, pass: EMAIL_PASS } : undefined,
  });
};

/**
 * The SMTP transport is POOLED (`pool: true` by default), which means it owns
 * live sockets and an internal keep-alive timer for as long as it exists.
 *
 * It used to be constructed at module import time, which had three costs:
 *   • every process that imported this module — including one that never sends
 *     mail, and including the test runner — paid for a connection pool;
 *   • it was built even when DISABLE_EMAIL was set or no SMTP was configured;
 *   • nothing ever closed it, so the pool's handle kept the process alive
 *     (this is what stopped the test runner from exiting) and a deploy/restart
 *     killed sockets instead of draining them.
 *
 * It is now created on first use and cached, and can be closed explicitly.
 */
let transporter = null;

const getTransport = () => {
  if (!transporter) transporter = buildTransport();
  return transporter;
};

/** True when no SMTP destination is configured at all. */
const hasSmtpConfig = () =>
  Boolean(process.env.SMTP_URL || process.env.EMAIL_HOST || process.env.EMAIL_USER);

/**
 * Release the SMTP connection pool. Safe to call more than once, and safe to
 * call when no transport was ever built. Call this on graceful shutdown so
 * pooled connections are closed rather than severed.
 */
export const closeEmailTransport = () => {
  if (!transporter) return;
  try {
    transporter.close();
  } catch (err) {
    console.error("[Email] Failed to close the SMTP transport:", err?.message || err);
  } finally {
    transporter = null;
  }
};

// Optional: verify transport at startup for clearer diagnostics
export const verifyEmailTransport = async () => {
  // Allow disabling verify on platforms where outbound SMTP may be blocked
  if ((process.env.EMAIL_VERIFY_ON_BOOT || "").toLowerCase() === "false") {
    console.log("[Email] Skipping SMTP verify at boot (EMAIL_VERIFY_ON_BOOT=false)");
    return;
  }
  if ((process.env.DISABLE_EMAIL || "").toLowerCase() === "true") {
    console.log("[Email] Email disabled via DISABLE_EMAIL env; skipping verify.");
    return;
  }
  // If no SMTP URL, host, or user is configured, avoid attempting a network verify
  if (!hasSmtpConfig()) {
    console.log("[Email] No SMTP configuration detected; skipping verify.");
    return;
  }
  const maxAttempts = 3;
  let attempt = 0;
  let lastErr;
  while (attempt < maxAttempts) {
    try {
      // verify() opens a connection and checks the server greeting
      await getTransport().verify();
      console.log("[Email] SMTP transport ready for", process.env.EMAIL_USER || process.env.EMAIL_HOST || "configured host");
      return;
    } catch (err) {
      lastErr = err;
      attempt += 1;
      const delay = Math.min(2000 * attempt, 8000);
      console.error(`
[Email] SMTP transport verification failed (attempt ${attempt}/${maxAttempts}): ${err?.message || err}
Retrying in ${delay}ms...`);
      await new Promise((res) => setTimeout(res, delay));
    }
  }
  console.error("[Email] SMTP transport verification failed after retries:", lastErr?.message || lastErr);
};

// Generic send with retry, honoring DISABLE_EMAIL for demo/maintenance
const sendWithRetry = async (mailOptions, label = "email") => {
  if ((process.env.DISABLE_EMAIL || "").toLowerCase() === "true") {
    console.log(`[Email] Email disabled; skipping send (${label}). To:`, mailOptions?.to);
    return { skipped: true };
  }
  // Without any SMTP destination, sending would open a connection to the Gmail
  // fallback host and fail three times with a confusing timeout. Say so once
  // instead — and never build a connection pool the deployment cannot use.
  if (!hasSmtpConfig()) {
    console.warn(
      `[Email] No SMTP configuration detected; skipping send (${label}). To:`,
      mailOptions?.to
    );
    return { skipped: true, reason: "no-smtp-config" };
  }
  const maxAttempts = 3;
  let attempt = 0;
  while (attempt < maxAttempts) {
    try {
      return await getTransport().sendMail(mailOptions);
    } catch (err) {
      attempt += 1;
      const delay = Math.min(1000 * attempt, 5000);
      console.error(`[Email] Failed to send ${label} (attempt ${attempt}/${maxAttempts}): ${err?.message || err}`);
      if (attempt >= maxAttempts) throw err;
      await new Promise((res) => setTimeout(res, delay));
    }
  }
};

export const sendVerificationEmail = async (to, name, verificationLink) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Verify your Email Address",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
        <h2 style="color: #1890ff;">Welcome to EMB Region III Payroll Management System</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Thank you for registering in the <strong>EMB Region III Payroll Management System</strong>.</p>
        <p>Please confirm your email by clicking the button below:</p>
        <div style="text-align: center; margin: 20px 0;">
          <a href="${verificationLink}" style="
            padding: 12px 24px;
            background-color: #1890ff;
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-weight: bold;
            display: inline-block;
          ">Verify My Email</a>
        </div>
        <p style="font-size: 13px; color: #666;">If you didn’t sign up for this account, you can safely ignore this email.</p>
        <hr style="border: none; border-top: 1px solid #ddd;" />
        <p style="font-size: 12px; color: #999; text-align: center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</p>
      </div>
    `,
  }, "verification");
};

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Password reset email: a 6-digit code (typed into the Forgot Password page)
 * and a link (opens the reset page directly). Either one works; both expire
 * after `ttlMinutes`. Palette matches the app: navy #001529, brand #003d6b.
 */
export const sendResetPasswordEmail = async (to, name, resetLink, otp = "", ttlMinutes = 15) => {
  const safeName = escapeHtml(name);
  const code = String(otp || "");
  const codeBlock = code
    ? `
        <p style="margin:0 0 8px;color:#3a4a5c;font-size:14px;">Your verification code:</p>
        <div style="font-family:'Consolas','Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#001529;background:#f0f5fb;border:1px dashed #9fb7d1;border-radius:10px;padding:14px 0;text-align:center;margin:0 0 20px;">${escapeHtml(code)}</div>
        <p style="margin:0 0 18px;color:#3a4a5c;font-size:14px;">Enter it on the <strong>Forgot Password</strong> page, or use the button below instead.</p>`
    : `<p style="margin:0 0 18px;color:#3a4a5c;font-size:14px;">Click the button below to choose a new password.</p>`;

  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: code ? `${code} is your password reset code` : "Password Reset Request",
    html: `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e3e9f1;border-radius:12px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#001529 0%,#003d6b 60%,#00553a 100%);padding:22px 28px;color:#ffffff;">
          <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:.75;">DENR · EMB Region III</div>
          <div style="font-size:20px;font-weight:700;margin-top:4px;">Reset your password</div>
        </div>
        <div style="padding:26px 28px;background:#ffffff;">
          <p style="margin:0 0 14px;color:#141414;font-size:15px;">Hi <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;color:#3a4a5c;font-size:14px;line-height:1.6;">We received a request to reset the password of your DTR Management System account.</p>
          ${codeBlock}
          <div style="text-align:center;margin:0 0 20px;">
            <a href="${resetLink}" style="display:inline-block;padding:12px 28px;background:#003d6b;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Reset Password</a>
          </div>
          <p style="margin:0;color:#8c8c8c;font-size:12.5px;line-height:1.6;">This code and link expire in ${ttlMinutes} minutes. If you didn’t request a reset, ignore this email — your password stays the same. Never share this code with anyone, including HR staff or VERA.</p>
        </div>
        <div style="padding:12px 28px;background:#f5f7fa;color:#8c8c8c;font-size:11.5px;text-align:center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</div>
      </div>
    `,
    text:
      `Hi ${name},\n\n` +
      (code ? `Your password reset code is: ${code}\n\nOr open this link:\n` : `Use the link below to reset your password:\n`) +
      `${resetLink}\n\nThis expires in ${ttlMinutes} minutes. If you didn’t request this, you can ignore this email.`,
  }, "password-reset");
};

/**
 * Request portal: the code that confirms the requester owns this address.
 * Nothing is filed until it is entered.
 */
export const sendPortalRequestCodeEmail = async ({ to, name, code, requestLabel, ttlMinutes = 10 }) => {
  const safeName = escapeHtml(name || "Employee");
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: `${code} is your ${requestLabel} request code`,
    html: `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e3e9f1;border-radius:12px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#001529 0%,#003d6b 60%,#00553a 100%);padding:22px 28px;color:#ffffff;">
          <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:.75;">DENR · EMB Region III</div>
          <div style="font-size:20px;font-weight:700;margin-top:4px;">Confirm your ${escapeHtml(requestLabel)} request</div>
        </div>
        <div style="padding:26px 28px;background:#ffffff;">
          <p style="margin:0 0 14px;color:#141414;font-size:15px;">Hi <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;color:#3a4a5c;font-size:14px;line-height:1.6;">Someone asked for your ${escapeHtml(requestLabel)} on the EMB Region III request portal and gave this email address. If that was you, enter this code on the request page:</p>
          <div style="font-family:'Consolas','Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#001529;background:#f0f5fb;border:1px dashed #9fb7d1;border-radius:10px;padding:14px 0;text-align:center;margin:0 0 20px;">${escapeHtml(code)}</div>
          <p style="margin:0;color:#8c8c8c;font-size:12.5px;line-height:1.6;">The code expires in ${ttlMinutes} minutes. <strong>If you did not make this request, ignore this email</strong> — nothing is filed without the code. Never share it with anyone.</p>
        </div>
        <div style="padding:12px 28px;background:#f5f7fa;color:#8c8c8c;font-size:11.5px;text-align:center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</div>
      </div>
    `,
    text: `Hi ${name || "Employee"},\n\nYour ${requestLabel} request code is: ${code}\n\nIt expires in ${ttlMinutes} minutes. If you did not make this request, ignore this email.`,
  }, "portal-request-code");
};

/**
 * Self-service payslip: the one-time code that unlocks the instant download on
 * the request portal. Sent only to an address already on the employee's record.
 */
export const sendPayslipDownloadCodeEmail = async ({ to, name, code, periodsLabel, ttlMinutes = 15 }) => {
  const safeName = escapeHtml(name || "Employee");
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: `${code} is your payslip download code`,
    html: `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e3e9f1;border-radius:12px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#001529 0%,#003d6b 60%,#00553a 100%);padding:22px 28px;color:#ffffff;">
          <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:.75;">DENR · EMB Region III</div>
          <div style="font-size:20px;font-weight:700;margin-top:4px;">Your payslip is ready</div>
        </div>
        <div style="padding:26px 28px;background:#ffffff;">
          <p style="margin:0 0 14px;color:#141414;font-size:15px;">Hi <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 18px;color:#3a4a5c;font-size:14px;line-height:1.6;">VERA checked your record and your payslip for <strong>${escapeHtml(periodsLabel)}</strong> can be downloaded right away. Enter this code on the request page:</p>
          <div style="font-family:'Consolas','Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#001529;background:#f0f5fb;border:1px dashed #9fb7d1;border-radius:10px;padding:14px 0;text-align:center;margin:0 0 20px;">${escapeHtml(code)}</div>
          <p style="margin:0;color:#8c8c8c;font-size:12.5px;line-height:1.6;">The code works once and expires in ${ttlMinutes} minutes. If you didn't request a payslip, ignore this email. Never share this code with anyone.</p>
        </div>
        <div style="padding:12px 28px;background:#f5f7fa;color:#8c8c8c;font-size:11.5px;text-align:center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</div>
      </div>
    `,
    text: `Hi ${name || "Employee"},\n\nYour payslip download code for ${periodsLabel} is: ${code}\n\nIt works once and expires in ${ttlMinutes} minutes.`,
  }, "payslip-download-code");
};

export const sendPasswordChangeVerificationEmail = async (to, name, confirmLink, token) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Confirm Your Password Change",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
        <h2 style="color: #1890ff;">Confirm Password Change</h2>
        <p>Hi <strong>${name}</strong>,</p>
  <p>You recently requested to change your password. For security reasons, please confirm this action by clicking the button below, or paste the token into the app:</p>
        <div style="text-align: center; margin: 20px 0;">
          <a href="${confirmLink}" style="
            padding: 12px 24px;
            background-color: #1890ff;
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-weight: bold;
            display: inline-block;
          ">Confirm Password Change</a>
        </div>
  <p style="font-size: 13px; color: #666;">Verification token (copy & paste into the app if needed):</p>
  <pre style="background:#f7f7f7;border:1px solid #eee;padding:10px;border-radius:6px;white-space:pre-wrap;word-break:break-all;">${token || ''}</pre>
  <p style="font-size: 13px; color: #666;">If you did not initiate this request, you can safely ignore this email. Your password will remain unchanged.</p>
        <hr style="border: none; border-top: 1px solid #ddd;" />
        <p style="font-size: 12px; color: #999; text-align: center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</p>
      </div>
    `,
    text: `Hi ${name},\n\nYou requested a password change. Confirm using this link: ${confirmLink}\nIf you did not request this, ignore this email.`,
  }, "password-change-verify");
};

export const sendNoTimeRecordReminderEmail = async ({ to, name, empId, date, remarks, missing } = {}) => {
  const safeName = name || 'Employee';
  const dateStr = new Date(date).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });
  const subject = `Reminder: No Time Record on ${dateStr}`;
  const preheader = `Our records show no time entry for ${dateStr}.`;
  const bodyRemarks = remarks ? `<p style="margin-top:10px;white-space:pre-wrap">${remarks}</p>` : '';
  const missingHtml = (Array.isArray(missing) && missing.length)
    ? `<p style="margin-top:8px"><strong>Missing entries:</strong> ${missing.join(', ')}</p>`
    : '';
  return sendWithRetry({
    from: `"EMB Region III - HRPMS" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;border:1px solid #e6e6e6;border-radius:8px;overflow:hidden">
        <div style="background:#1890ff;color:#fff;padding:16px 20px">
          <h2 style="margin:0;font-weight:600;font-size:18px">EMB Region III • HRPMS</h2>
          <div style="opacity:0.9;font-size:12px">${preheader}</div>
        </div>
        <div style="padding:20px">
          <p>Good day <strong>${safeName}</strong>${empId ? ` (ID: <strong>${empId}</strong>)` : ''},</p>
          <p>We noticed that there is <strong>no recorded time entry</strong> for <strong>${dateStr}</strong> in the Daily Time Record system.</p>
          ${missingHtml}
          <p>If you reported for duty on that date, please coordinate with HR or your immediate supervisor to update your record accordingly.</p>
          ${bodyRemarks}
          <p style="margin-top:16px">Thank you,<br/>HR Unit, EMB Region III</p>
        </div>
        <div style="background:#fafafa;border-top:1px solid #eee;color:#888;padding:12px 20px;font-size:12px;text-align:center">
          This is an automated reminder from the EMB Region III HRPMS.
        </div>
      </div>
    `,
    text: `Good day ${safeName}${empId ? ` (ID: ${empId})` : ''},\n\nWe noticed that there is no recorded time entry for ${dateStr} in the DTR system.\n${Array.isArray(missing) && missing.length ? `Missing entries: ${missing.join(', ')}\\n\\n` : ''}If you reported for duty on that date, please coordinate with HR or your immediate supervisor to update your record.\n\n${remarks || ''}\n\nThank you,\nHR Unit, EMB Region III`,
  }, "no-time-record-single");
};

export const sendNoTimeRecordBulkEmail = async ({ to, name, empId, dates = [], periodLabel, remarks } = {}) => {
  const safeName = name || 'Employee';
  const subject = `Reminder: No Time Records${periodLabel ? ` for ${periodLabel}` : ''}`;
  const listItems = (dates || []).map(d => {
    // support both simple date strings and objects {date, missing}
    const dateVal = (d && typeof d === 'object' && d.date) ? d.date : d;
    const missing = (d && typeof d === 'object' && Array.isArray(d.missing)) ? d.missing : [];
    const ds = new Date(dateVal).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });
    return `<li>${ds}${missing.length ? ` <div style="font-size:12px;color:#666;margin-top:4px">Missing: ${missing.join(', ')}</div>` : ''}</li>`;
  }).join('');
  const bodyRemarks = remarks ? `<p style="margin-top:10px;white-space:pre-wrap">${remarks}</p>` : '';
  return sendWithRetry({
    from: `"EMB Region III - HRPMS" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;border:1px solid #e6e6e6;border-radius:8px;overflow:hidden">
        <div style="background:#1890ff;color:#fff;padding:16px 20px">
          <h2 style="margin:0;font-weight:600;font-size:18px">EMB Region III • HRPMS</h2>
          <div style="opacity:0.9;font-size:12px">Our records show no time entries on the following dates${periodLabel ? ` for ${periodLabel}` : ''}.</div>
        </div>
        <div style="padding:20px">
          <p>Good day <strong>${safeName}</strong>${empId ? ` (ID: <strong>${empId}</strong>)` : ''},</p>
          <p>Please review the dates below where no time record was found (missing entries shown):</p>
          <ul style="margin:10px 0 0 18px; padding:0;">${listItems}</ul>
          <p style="margin-top:12px">If you reported for duty on any of these dates, kindly coordinate with HR or your immediate supervisor to update your record.</p>
          ${bodyRemarks}
          <p style="margin-top:16px">Thank you,<br/>HR Unit, EMB Region III</p>
        </div>
        <div style="background:#fafafa;border-top:1px solid #eee;color:#888;padding:12px 20px;font-size:12px;text-align:center">
          This is an automated reminder from the EMB Region III HRPMS.
        </div>
      </div>
    `,
    text: `Good day ${safeName}${empId ? ` (ID: ${empId})` : ''},\n\nOur records show no time entries on the following dates${periodLabel ? ` for ${periodLabel}` : ''}:\n${(dates||[]).map(d => {
    const dateVal = (d && typeof d === 'object' && d.date) ? d.date : d;
    const missing = (d && typeof d === 'object' && Array.isArray(d.missing)) ? d.missing : [];
    return `- ${new Date(dateVal).toLocaleDateString('en-PH')}${missing.length ? ` (Missing: ${missing.join(', ')})` : ''}`;
  }).join('\n')}\n\nIf you reported for duty on any of these dates, please coordinate with HR or your immediate supervisor to update your record.\n\n${remarks || ''}\n\nThank you,\nHR Unit, EMB Region III`,
  }, "no-time-record-bulk");
};

// Generic bug report email sender
export const sendBugReportEmail = async ({ to, from, subject, message, meta = {}, screenshotBase64 }) => {
  const lines = [];
  if (message) lines.push(`<p style="white-space:pre-wrap">${(message || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`);
  const metaList = Object.entries(meta)
    .filter(([k,v]) => v != null && v !== "")
    .map(([k, v]) => `<li><strong>${k}:</strong> ${(String(v)).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</li>`)
    .join("");
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;border:1px solid #e6e6e6;border-radius:8px;overflow:hidden">
      <div style="background:#f5222d;color:#fff;padding:14px 18px">
        <h3 style="margin:0">Bug Report</h3>
        <div style="opacity:0.9;font-size:12px">Submitted via HRPMS</div>
      </div>
      <div style="padding:18px">
        <h4 style="margin:0 0 8px">${(subject || 'Bug Report')}</h4>
        ${lines.join('')}
        ${metaList ? `<ul style="margin-top:12px;padding-left:18px">${metaList}</ul>` : ''}
      </div>
      <div style="background:#fafafa;border-top:1px solid #eee;color:#888;padding:10px 16px;font-size:12px;text-align:center">
        Automated email from EMBR3 DTRMS
      </div>
    </div>`;

  const attachments = [];
  if (screenshotBase64 && typeof screenshotBase64 === 'string' && screenshotBase64.includes(',')) {
    try {
      const [metaPrefix, dataPart] = screenshotBase64.split(',');
      const mime = (metaPrefix.match(/data:(.*);base64/) || [])[1] || 'image/png';
      attachments.push({ filename: `screenshot.${mime.split('/')[1] || 'png'}`, content: dataPart, encoding: 'base64', contentType: mime });
    } catch (_) { /* ignore bad image */ }
  }

  return sendWithRetry({
    from: `EMBR3 DTRMS <${process.env.EMAIL_USER}>`,
    to,
    replyTo: from || undefined,
    subject: subject || 'Bug Report',
    html,
    attachments,
  }, "bug-report");
};

// Feature suggestion box on the public HomePage. Recipient is fixed server-side
// (never trust a client-supplied "to") so this can't be abused as a mail relay.
export const sendFeatureSuggestionEmail = async ({ title, description, submittedBy }) => {
  const to = process.env.FEATURE_SUGGESTION_EMAIL || process.env.EMAIL_USER;
  return sendWithRetry({
    from: `"EMBR3 System" <${process.env.EMAIL_USER}>`,
    to,
    subject: `Feature Suggestion: ${title}`,
    text: `Submitted by: ${submittedBy}\n\n${description}`,
  }, "feature-suggestion");
};

// ─── Announcement & App-Update email templates ────────────────────────────────

const announcementHtml = ({ title, body, type, priority }) => {
  const isUpdate = type === 'app-update';
  const isMaintenance = type === 'maintenance';
  const headerBg = isMaintenance ? '#fa8c16' : isUpdate ? '#52c41a' : '#1890ff';
  const headerLabel = isMaintenance ? 'Maintenance Notice' : isUpdate ? 'App Update' : 'Announcement';
  const priorityBadge = priority === 'critical'
    ? '<span style="display:inline-block;background:#ff4d4f;color:#fff;font-size:11px;padding:2px 8px;border-radius:4px;margin-left:8px;vertical-align:middle;">CRITICAL</span>'
    : priority === 'high'
    ? '<span style="display:inline-block;background:#fa8c16;color:#fff;font-size:11px;padding:2px 8px;border-radius:4px;margin-left:8px;vertical-align:middle;">HIGH</span>'
    : '';
  const safeTitle = String(title || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeBody = String(body || '')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');

  return `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;border:1px solid #e6e6e6;border-radius:8px;overflow:hidden">
      <div style="background:${headerBg};color:#fff;padding:16px 20px">
        <h2 style="margin:0;font-weight:600;font-size:18px">EMB Region III &bull; HRPMS</h2>
        <div style="opacity:0.9;font-size:12px;margin-top:2px">${headerLabel}</div>
      </div>
      <div style="padding:20px">
        <h3 style="margin:0 0 12px">${safeTitle}${priorityBadge}</h3>
        <div style="line-height:1.6;color:#333">${safeBody}</div>
      </div>
      <div style="background:#fafafa;border-top:1px solid #eee;color:#888;padding:12px 20px;font-size:12px;text-align:center">
        &copy; ${new Date().getFullYear()} EMB Region III &mdash; Human Resource Payroll Management System
      </div>
    </div>`;
};

export const sendAnnouncementEmail = async ({ to, title, body, type, priority }) => {
  return sendWithRetry({
    from: `"EMB Region III - HRPMS" <${process.env.EMAIL_USER}>`,
    to,
    subject: `[Announcement] ${title}`,
    html: announcementHtml({ title, body, type, priority }),
    text: `${title}\n\n${body}`,
  }, "announcement");
};

export const sendAppUpdateEmail = async ({ to, title, body, type, priority }) => {
  return sendWithRetry({
    from: `"EMB Region III - HRPMS" <${process.env.EMAIL_USER}>`,
    to,
    subject: `[App Update] ${title}`,
    html: announcementHtml({ title, body, type: type || 'app-update', priority }),
    text: `${title}\n\n${body}`,
  }, "app-update");
};

/**
 * Send a payslip email with PDF attachment through the shared transport.
 * @param {{ to: string, subject: string, html: string, pdfBuffer: Buffer, filename: string }} opts
 * @returns {Promise<object>} nodemailer info or { skipped: true }
 */
export const sendPayslipDeliveryEmail = async ({ to, subject, html, pdfBuffer, filename }) => {
  const fromName = process.env.EMAIL_FROM_NAME || "EMBR3 DTRMS Personnel";
  const fromAddress = process.env.EMAIL_USER || "no-reply@example.local";
  return sendWithRetry({
    from: `"${fromName} (No-Reply)" <${fromAddress}>`,
    to,
    subject,
    html,
    attachments: [
      {
        filename,
        content: pdfBuffer,
        contentType: "application/pdf",
        contentDisposition: "attachment",
      },
    ],
  }, "payslip-delivery");
};

// ── Signup Approval / Rejection Emails ──────────────────────────────────────

/**
 * Send a DTR email with PDF attachment through the shared transport.
 * @param {{ to: string, subject: string, html: string, pdfBuffer: Buffer, filename: string }} opts
 * @returns {Promise<object>} nodemailer info or { skipped: true }
 */
/**
 * DTR delivery. One PDF (`pdfBuffer` + `filename`), or several via
 * `attachments: [{ filename, content }]` for a multi-month request.
 */
export const sendDTRDeliveryEmail = async ({ to, subject, html, pdfBuffer, filename, attachments }) => {
  const fromName = process.env.EMAIL_FROM_NAME || "EMBR3 DTRMS Personnel";
  const fromAddress = process.env.EMAIL_USER || "no-reply@example.local";
  const files = Array.isArray(attachments) && attachments.length ? attachments : [{ filename, content: pdfBuffer }];
  return sendWithRetry({
    from: `"${fromName} (No-Reply)" <${fromAddress}>`,
    to,
    subject,
    html,
    attachments: files.map((f) => ({
      filename: f.filename,
      content: f.content,
      contentType: "application/pdf",
      contentDisposition: "attachment",
    })),
  }, "dtr-delivery");
};

/**
 * Send a request acknowledgment email (no attachment).
 * Used when employees submit DTR/Payslip requests from the public portal.
 * @param {{ to: string, subject: string, html: string }} opts
 * @returns {Promise<object>} nodemailer info or { skipped: true }
 */
export const sendRequestAcknowledgmentEmail = async ({ to, subject, html }) => {
  const fromName = process.env.EMAIL_FROM_NAME || "EMBR3 DTRMS Personnel";
  const fromAddress = process.env.EMAIL_USER || "no-reply@example.local";
  return sendWithRetry({
    from: `"${fromName} (No-Reply)" <${fromAddress}>`,
    to,
    subject,
    html,
    headers: { 'X-Auto-Response-Suppress': 'All' },
  }, "request-acknowledgment");
};

export const sendSignupApprovedEmail = async (to, name, loginLink) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Your Account Has Been Approved",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
        <h2 style="color: #52c41a;">Account Approved!</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Your account registration for the <strong>EMB Region III Payroll Management System</strong> has been <strong style="color:#52c41a;">approved</strong> by an administrator.</p>
        <p>You can now log in and start using the system:</p>
        <div style="text-align: center; margin: 20px 0;">
          <a href="${loginLink}" style="
            padding: 12px 24px;
            background-color: #52c41a;
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-weight: bold;
            display: inline-block;
          ">Log In Now</a>
        </div>
        <p style="font-size: 13px; color: #666;">Your access permissions will be configured by your system administrator.</p>
        <hr style="border: none; border-top: 1px solid #ddd;" />
        <p style="font-size: 12px; color: #999; text-align: center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</p>
      </div>
    `,
    text: `Hi ${name},\n\nYour account has been approved! You can now log in at: ${loginLink}`,
  }, "signup-approval");
};

export const sendAccountCredentialsEmail = async ({ to, subject, html, text }) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: subject || "Your EMBR3 DTRMS Account",
    html,
    text,
  }, "account-credentials");
};

export const sendSignupRejectedEmail = async (to, name, reason) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Account Registration Update",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
        <h2 style="color: #ff4d4f;">Registration Not Approved</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>We regret to inform you that your account registration for the <strong>EMB Region III Payroll Management System</strong> has not been approved at this time.</p>
        ${reason ? `<p><strong>Reason:</strong> ${reason}</p>` : ""}
        <p>If you believe this was a mistake, please contact your system administrator for assistance.</p>
        <hr style="border: none; border-top: 1px solid #ddd;" />
        <p style="font-size: 12px; color: #999; text-align: center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</p>
      </div>
    `,
    text: `Hi ${name},\n\nYour account registration has not been approved.${reason ? ` Reason: ${reason}` : ""}\n\nPlease contact your administrator if you have questions.`,
  }, "signup-rejection");
};

export const sendNewSignupNotificationEmail = async (to, newUserName, newUserEmail, dashboardLink) => {
  return sendWithRetry({
    from: `"EMB Region III Payroll Management System" <${process.env.EMAIL_USER}>`,
    to,
    subject: `New Account Signup: ${newUserName}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
        <h2 style="color: #1890ff;">New Account Pending Approval</h2>
        <p>A new user has registered and is awaiting your approval:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 12px 0;">
          <tr><td style="padding: 6px 8px; font-weight: bold; width: 100px;">Name:</td><td style="padding: 6px 8px;">${newUserName}</td></tr>
          <tr><td style="padding: 6px 8px; font-weight: bold;">Email:</td><td style="padding: 6px 8px;">${newUserEmail}</td></tr>
        </table>
        <div style="text-align: center; margin: 20px 0;">
          <a href="${dashboardLink}" style="
            padding: 12px 24px;
            background-color: #1890ff;
            color: #ffffff;
            text-decoration: none;
            border-radius: 6px;
            font-weight: bold;
            display: inline-block;
          ">Review in Dashboard</a>
        </div>
        <hr style="border: none; border-top: 1px solid #ddd;" />
        <p style="font-size: 12px; color: #999; text-align: center;">© ${new Date().getFullYear()} EMB Region III. All rights reserved.</p>
      </div>
    `,
  }, "new-signup-notification");
};

