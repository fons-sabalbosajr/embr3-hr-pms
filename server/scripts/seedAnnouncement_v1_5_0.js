/**
 * Seed the version 1.5.0 app-update announcement (login page + in-app pop-up).
 *
 * Usage (on the server whose .env points at the database to publish to):
 *   node scripts/seedAnnouncement_v1_5_0.js
 *
 * Safe to run more than once: it skips if an announcement with the same title exists.
 */
import "dotenv/config";
import mongoose from "mongoose";
import Announcement from "../models/Announcement.js";
import connectDB from "../config/db.js";

const TITLE = "What's New in Version 1.5.0 — Easier DTR and Payslip Requests";

const BODY = `<p>We updated the system to make requesting and sending DTRs and payslips faster and safer. Here is what changed, in plain terms.</p>

<h3>For all employees (Request Portal)</h3>
<ul>
  <li><b>Request several months at once.</b> You can now ask for more than one month of DTR or payslip in a single request.</li>
  <li><b>Confirm with a code.</b> We send a 6-digit code to the email you type. Enter it to finish your request. This makes sure the request really comes from you.</li>
  <li><b>Only your name appears.</b> When you type your Employee ID or name, the portal shows only your own record, never other employees.</li>
  <li><b>Download your payslip right away.</b> If HR has turned this on and your record is complete, you can download your payslip immediately instead of waiting for an email.</li>
  <li><b>One email for all your DTRs.</b> If you asked for several months, you receive one email with one PDF per month.</li>
</ul>

<h3>For HR and administrators</h3>
<ul>
  <li><b>Faster sending from Notifications.</b> Open a request and click <b>Generate &amp; send</b>. The system creates the DTR for every month the employee asked for and emails them together.</li>
  <li><b>Check deductions before sending a payslip.</b> The new <b>Check deductions</b> window shows the employee's salary, deductions and allowances. You can fix them on the spot, then preview and send the payslip.</li>
  <li><b>Payslips use the official format.</b> Payslips sent from a request look the same as the ones from the Generate Payslip page, with the same Payslip No. series.</li>
  <li><b>VERA screens requests.</b> If the email on a request does not seem to belong to the employee, VERA puts the request on hold until HR releases it.</li>
  <li><b>Edit the Payroll Summary directly.</b> Daily breakdown, deductions, special days, overrides and remarks can now be edited in the Payroll Summary window.</li>
  <li><b>New header.</b> Today's day and date and your name now appear at the top of the screen.</li>
</ul>

<h3>Sign-in and account recovery</h3>
<ul>
  <li>The sign-in, registration and password recovery pages have a new look.</li>
  <li>Forgot your password? We now email you a one-time code to confirm it is you before you can set a new one.</li>
</ul>

<p>Questions or problems? Please contact the HR/Personnel Unit.</p>`;

async function main() {
  await connectDB();
  try {
    const exists = await Announcement.findOne({ title: TITLE });
    if (exists) {
      console.log("Announcement already exists — skipping.");
      return;
    }
    await Announcement.create({
      title: TITLE,
      body: BODY,
      type: "app-update",
      priority: "high",
      active: true,
      showPopup: true,
      publishPlace: "both",
      createdBy: "System",
    });
    console.log("Version 1.5.0 announcement created.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Failed to seed the announcement:", err);
  process.exit(1);
});
