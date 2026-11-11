// Utility for building consistent HTML email templates for payslip delivery
// Corporate-styled wrapper with header, content card, and footer.

export function buildPayslipEmail({ period, employee, customMessage, logoUrl, logoCid }) {
  const name = employee?.name || 'Employee';
  const position = employee?.position || '';
  const designationLine = position ? `<div style="margin-top:4px;color:#5f6b7a;font-size:13px;">${escapeHtml(position)}</div>` : '';

  const brandPrimary = '#1890ff';
  const brandDark = '#1677d9';
  const borderColor = '#E6ECF1';
  const textColor = '#1F2937';
  const muted = '#6B7280';

  const normalizedMessage = normalizeCustomMessage(customMessage);

  const defaultMessage = `
    <p style="margin:0 0 12px 0;">Dear ${escapeHtml(name)},</p>
    ${designationLine}
    <p style="margin:0 0 12px 0;">Attached is your payslip for the period <strong>${escapeHtml(period || '')}</strong>.</p>
    <p style="margin:0 0 12px 0;">If you have questions or concerns, you may reply to this email.</p>
    <p style="margin:16px 0 0 0;">Regards,<br/>HR Personnel</p>
  `;

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Payslip ${escapeHtml(period || '')}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f8fb;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f8fb;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${borderColor};border-radius:8px;overflow:hidden;">
            <tr>
              <td style="background:${brandPrimary};padding:14px 20px;color:#ffffff;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="vertical-align:middle;">
                      <div style="display:flex;align-items:center;gap:10px;">
                        <div style="font-size:18px;font-weight:700;letter-spacing:.2px;">EMB Region III • DTRMS</div>
                      </div>
                      <div style="font-size:12px;opacity:.9;margin-top:2px;">Payslip ${escapeHtml(period || '')}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:20px;color:${textColor};">
                ${normalizedMessage || defaultMessage}
                <div style="margin-top:16px;padding:12px 14px;background:#F1F5FF;border:1px solid #D9E3FF;border-radius:6px;color:#334155;font-size:13px;">
                  Important: This payslip is for reference only and is NOT valid without a wet signature. Please proceed to the Head of Personnel Unit to obtain the required wet signature.
                </div>
                <div style="margin-top:18px;padding-top:12px;border-top:1px dashed ${borderColor};color:${muted};font-size:12px;">
                  The PDF payslip is attached to this email.
                </div>
              </td>
            </tr>
            <tr>
              <td style="background:#fafbfc;border-top:1px solid ${borderColor};padding:14px 20px;color:${muted};font-size:12px;">
                <div>Confidential &mdash; For intended recipient only.</div>
                <div style="margin-top:4px;">&copy; ${new Date().getFullYear()} HR Department</div>
              </td>
            </tr>
          </table>
          <div style="font-size:12px;color:${muted};margin-top:10px;">Having trouble viewing this email? Try a different email client.</div>
        </td>
      </tr>
    </table>
  </body>
  </html>`;
}

function normalizeCustomMessage(input) {
  if (!input) return '';
  try {
    const str = String(input);
    // If full HTML provided, try to extract body content; fallback to raw
    const bodyMatch = str.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const inner = bodyMatch ? bodyMatch[1] : str;
    // Basic safeguard: strip outer html/head tags if present
    return inner.replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<\/?html[^>]*>/gi, '').replace(/<\/?head[^>]*>[\s\S]*?<\/?head>/gi, '');
  } catch (_) {
    return String(input);
  }
}

/**
 * Build corporate HTML email for request acknowledgment (DTR or Payslip).
 * Sent immediately after a public portal submission.
 */
export function buildRequestAcknowledgmentEmail({ requestType = 'DTR', employeeId, period, startDate, endDate, periodsLabel, recipientEmail }) {
  const brandPrimary = '#1890ff';
  const borderColor = '#E6ECF1';
  const textColor = '#1F2937';
  const muted = '#6B7280';
  const year = new Date().getFullYear();

  const typeLabel = requestType === 'Payslip' ? 'Payslip' : 'DTR';
  // periodsLabel: a pre-formatted list for multi-month requests ("May 2026, June 2026").
  const periodDisplay = periodsLabel
    ? periodsLabel
    : requestType === 'Payslip'
    ? (period || '')
    : (startDate && endDate
      ? `${new Date(startDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} – ${new Date(endDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`
      : '');

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${typeLabel} Request Received</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f8fb;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f8fb;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${borderColor};border-radius:8px;overflow:hidden;">
            <!-- Header -->
            <tr>
              <td style="background:${brandPrimary};padding:14px 20px;color:#ffffff;">
                <div style="font-size:18px;font-weight:700;letter-spacing:.2px;">EMB Region III &bull; DTRMS</div>
                <div style="font-size:12px;opacity:.9;margin-top:2px;">${typeLabel} Request Acknowledgment</div>
              </td>
            </tr>
            <!-- Body -->
            <tr>
              <td style="padding:24px 20px;color:${textColor};">
                <p style="margin:0 0 14px 0;font-size:15px;">Your <strong>${typeLabel} request</strong> has been received and is now being processed by the HR Personnel Unit.</p>
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 16px 0;">
                  <tr>
                    <td style="padding:8px 12px;background:#F8FAFC;border:1px solid ${borderColor};border-radius:6px;">
                      <table role="presentation" cellspacing="0" cellpadding="4" border="0" style="width:100%;font-size:13px;color:${textColor};">
                        <tr><td style="font-weight:600;width:120px;color:${muted};">Employee ID</td><td>${escapeHtml(employeeId || '')}</td></tr>
                        <tr><td style="font-weight:600;color:${muted};">Request Type</td><td>${typeLabel}</td></tr>
                        ${periodDisplay ? `<tr><td style="font-weight:600;color:${muted};">Period</td><td>${escapeHtml(periodDisplay)}</td></tr>` : ''}
                        <tr><td style="font-weight:600;color:${muted};">Status</td><td><span style="display:inline-block;padding:2px 10px;background:#FFF7E6;color:#D48806;border-radius:4px;font-size:12px;font-weight:600;">Pending</span></td></tr>
                      </table>
                    </td>
                  </tr>
                </table>
                <div style="margin:16px 0;padding:12px 14px;background:#F1F5FF;border:1px solid #D9E3FF;border-radius:6px;color:#334155;font-size:13px;">
                  <strong>What happens next?</strong>
                  <ol style="margin:8px 0 0 0;padding-left:18px;line-height:1.8;">
                    <li>HR will review and verify your request.</li>
                    <li>Your ${typeLabel.toLowerCase()} will be sent to this email address once processed.</li>
                    <li>Please allow <strong>1–3 working days</strong> for processing.</li>
                  </ol>
                </div>
                <div style="margin-top:14px;padding:10px 14px;background:#FFF2F0;border:1px solid #FFCCC7;border-radius:6px;color:#CF1322;font-size:12px;">
                  <strong>Security Notice:</strong> This is an automated message. Do not reply to this email. If you did not submit this request, please contact the HR office immediately.
                </div>
              </td>
            </tr>
            <!-- Footer -->
            <tr>
              <td style="background:#fafbfc;border-top:1px solid ${borderColor};padding:14px 20px;color:${muted};font-size:12px;">
                <div>This is a system-generated email. Please do not reply.</div>
                <div style="margin-top:4px;">&copy; ${year} EMB Region III &mdash; Environmental Management Bureau</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/**
 * Build corporate HTML email for DTR delivery with PDF attachment.
 */
export function buildDTREmail({ startDate, endDate, employee, customMessage, periodsLabel, count = 1 }) {
  const name = employee?.name || 'Employee';
  const position = employee?.position || '';
  const designationLine = position ? `<div style="margin-top:4px;color:#5f6b7a;font-size:13px;">${escapeHtml(position)}</div>` : '';

  const brandPrimary = '#1890ff';
  const borderColor = '#E6ECF1';
  const textColor = '#1F2937';
  const muted = '#6B7280';
  const year = new Date().getFullYear();

  // periodsLabel: a pre-formatted list for a multi-month request ("May 2026, June 2026").
  const periodDisplay = periodsLabel
    ? periodsLabel
    : startDate && endDate
    ? `${new Date(startDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} – ${new Date(endDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`
    : '';

  const normalizedMessage = normalizeCustomMessage(customMessage);

  const attachedLine = count > 1
    ? `Attached are your Daily Time Records (DTR) — one PDF per month — for <strong>${escapeHtml(periodDisplay)}</strong>.`
    : `Attached is your Daily Time Record (DTR) for the period <strong>${escapeHtml(periodDisplay)}</strong>.`;

  const defaultMessage = `
    <p style="margin:0 0 12px 0;">Dear ${escapeHtml(name)},</p>
    ${designationLine}
    <p style="margin:0 0 12px 0;">${attachedLine}</p>
    <p style="margin:0 0 12px 0;">If you have questions or concerns, you may contact the HR Personnel Unit directly.</p>
    <p style="margin:16px 0 0 0;">Regards,<br/>HR Personnel Unit</p>
  `;

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>DTR ${escapeHtml(periodDisplay)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f8fb;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f8fb;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${borderColor};border-radius:8px;overflow:hidden;">
            <tr>
              <td style="background:${brandPrimary};padding:14px 20px;color:#ffffff;">
                <div style="font-size:18px;font-weight:700;letter-spacing:.2px;">EMB Region III &bull; DTRMS</div>
                <div style="font-size:12px;opacity:.9;margin-top:2px;">Daily Time Record</div>
              </td>
            </tr>
            <tr>
              <td style="padding:20px;color:${textColor};">
                ${normalizedMessage || defaultMessage}
                <div style="margin-top:16px;padding:12px 14px;background:#F1F5FF;border:1px solid #D9E3FF;border-radius:6px;color:#334155;font-size:13px;">
                  Important: This DTR is for reference only and is NOT valid without proper authorization and signature from the Head of Office.
                </div>
                <div style="margin-top:18px;padding-top:12px;border-top:1px dashed ${borderColor};color:${muted};font-size:12px;">
                  The PDF copy of your DTR is attached to this email.
                </div>
              </td>
            </tr>
            <tr>
              <td style="background:#fafbfc;border-top:1px solid ${borderColor};padding:14px 20px;color:${muted};font-size:12px;">
                <div>Confidential &mdash; For intended recipient only.</div>
                <div style="margin-top:4px;">&copy; ${year} EMB Region III &mdash; Environmental Management Bureau</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

// Credentials for an account created by an administrator (no self-signup).
// `canDo` / `cannotDo` are plain-text bullet lists describing the account's access.
export function buildAccountCredentialsEmail({ name, username, email, password, loginLink, canDo = [], cannotDo = [] }) {
  const year = new Date().getFullYear();
  const list = (items) => items.map((i) => `<li style="margin:2px 0;">${escapeHtml(i)}</li>`).join('');
  const row = (label, value, mono) =>
    `<tr><td style="padding:8px 12px;font-weight:bold;width:110px;color:#555;">${label}</td>` +
    `<td style="padding:8px 12px;${mono ? "font-family:Consolas,'Courier New',monospace;font-size:15px;" : ''}">${escapeHtml(value)}</td></tr>`;

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e6e6e6; padding: 20px; border-radius: 8px;">
      <h2 style="color: #1890ff;">Your EMBR3 DTRMS Account</h2>
      <p>Hi <strong>${escapeHtml(name)}</strong>,</p>
      <p>An account has been created for you in the <strong>EMBR3 DTR and Payroll Management System</strong>. Your login details are below.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#f7f9fc;border:1px solid #e6ecf5;border-radius:6px;">
        ${row('Username', username, true)}
        ${row('Password', password, true)}
        ${email ? row('Email', email) : ''}
      </table>
      <p style="font-size:13px;color:#666;">You can sign in with either the username or the email address.</p>
      <div style="text-align: center; margin: 20px 0;">
        <a href="${escapeHtml(loginLink)}" style="padding: 12px 24px; background-color: #1890ff; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Log In</a>
      </div>
      ${canDo.length ? `<p style="margin-bottom:4px;"><strong>What you can do</strong></p><ul style="margin-top:0;padding-left:20px;">${list(canDo)}</ul>` : ''}
      ${cannotDo.length ? `<p style="margin-bottom:4px;"><strong>What you can't do</strong></p><ul style="margin-top:0;padding-left:20px;">${list(cannotDo)}</ul>` : ''}
      <div style="background:#fffbe6;border:1px solid #ffe58f;border-radius:6px;padding:10px 14px;margin:16px 0;font-size:13px;">
        <strong>Please change your password after your first login</strong> (Settings &rarr; Account Preferences &rarr; Change Password), then delete this email.
      </div>
      <p style="font-size: 13px; color: #666;">If you have trouble signing in, reply to this email.</p>
      <hr style="border: none; border-top: 1px solid #ddd;" />
      <p style="font-size: 12px; color: #999; text-align: center;">&copy; ${year} EMB Region III. All rights reserved.</p>
    </div>`;

  const bullets = (items) => items.map((i) => `  - ${i}`).join('\n');
  const text = [
    `Hi ${name},`,
    '',
    'An account has been created for you in the EMBR3 DTR and Payroll Management System.',
    '',
    `Login page: ${loginLink}`,
    `Username:   ${username}`,
    `Password:   ${password}`,
    ...(email ? [`Email:      ${email} (can be used in place of the username)`] : []),
    ...(canDo.length ? ['', 'What you can do:', bullets(canDo)] : []),
    ...(cannotDo.length ? ['', "What you can't do:", bullets(cannotDo)] : []),
    '',
    'Please change your password after your first login (Settings > Account Preferences > Change Password), then delete this email.',
    '',
    'If you have trouble signing in, reply to this email.',
  ].join('\n');

  return { html, text };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
