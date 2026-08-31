import React from "react";
import { Link } from "react-router-dom";
import emblogo from "../../assets/emblogo.svg";
import "./privacy.css";

/**
 * PUBLIC PRIVACY POLICY
 * =====================
 * Reachable without signing in, because it exists to be read by people who are
 * not users: Google requires a published OAuth app to link a privacy policy, and
 * that link has to render an actual policy. Pointing it at the admin login would
 * satisfy a reachability check and fail a human one.
 *
 * Kept as plain markup rather than fetched from PRIVACY.md so it renders with no
 * network call and no dependency on a file the SPA does not ship. The two must
 * be edited together — see PRIVACY.md at the repository root.
 */
const LAST_UPDATED = "31 August 2026";

const PrivacyPolicy = () => (
  <div className="privacy">
    <header className="privacy__head">
      <img src={emblogo} alt="" className="privacy__logo" />
      <div>
        <h1 className="privacy__title">Privacy Policy</h1>
        <p className="privacy__sub">
          EMB R3 DTR &amp; Payroll Management System · Last updated {LAST_UPDATED}
        </p>
      </div>
    </header>

    <main className="privacy__body">
      <p>
        The EMB R3 DTR &amp; Payroll Management System (&ldquo;the System&rdquo;) is an
        internal human-resources application operated by the{" "}
        <strong>
          Department of Environment and Natural Resources – Environmental Management
          Bureau, Region III
        </strong>{" "}
        (EMB R3) for its own personnel administration. It is not a public service and
        is not offered to users outside the Bureau.
      </p>

      <h2>Who this applies to</h2>
      <p>
        The System is used by authorised EMB R3 HR personnel and administrators. The
        records it holds describe EMB R3 employees and personnel engaged under
        contract of service.
      </p>

      <h2>What the System stores</h2>
      <ul>
        <li>
          <strong>Employee records</strong> — name, employee number, position,
          division, section or unit, employment type, and contact details recorded by
          HR.
        </li>
        <li>
          <strong>Attendance records</strong> — biometric time logs, daily time
          records, work-from-home filings, leave and offset filings, training
          attendance, holidays and work suspensions.
        </li>
        <li>
          <strong>Payroll records</strong> — salary rates, deductions, computed pay
          for each cut-off, and any adjustments made by an authorised officer.
        </li>
        <li>
          <strong>Uploaded documents and images</strong> — scanned forms, supporting
          attachments and user profile photographs supplied by HR personnel.
        </li>
        <li>
          <strong>Account information</strong> — the username, email address and
          access permissions of each System user.
        </li>
      </ul>

      <h2>Use of Google services</h2>
      <p>
        The System can store uploaded documents and images in <strong>Google Drive</strong>{" "}
        instead of on its own server.
      </p>
      <ul>
        <li>
          The System requests the <code>https://www.googleapis.com/auth/drive</code>{" "}
          scope. It uses this <strong>only</strong> to create, read, replace and delete
          the files the System itself stores in the specific Drive folders configured
          by the Bureau&rsquo;s administrator.
        </li>
        <li>
          Authorisation is granted once by the administrator of the Google account
          that owns those folders. The System acts as that account when storing files.
        </li>
        <li>Uploaded files are owned by, and stored in, that Google account&rsquo;s own Drive.</li>
        <li>
          Google account credentials are never seen or stored by the System. Only a
          refresh token issued by Google is held, in server configuration, and it can
          be revoked at any time at{" "}
          <a
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noopener noreferrer"
          >
            myaccount.google.com/permissions
          </a>
          .
        </li>
        <li>
          No data obtained from Google APIs is used for advertising, sold, or
          transferred to any third party.
        </li>
      </ul>
      <p>
        The System&rsquo;s use of information received from Google APIs adheres to the{" "}
        <a
          href="https://developers.google.com/terms/api-services-user-data-policy"
          target="_blank"
          rel="noopener noreferrer"
        >
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>How information is used</h2>
      <p>
        Information in the System is used solely to administer attendance, timekeeping
        and payroll for EMB R3 personnel — producing daily time records, computing
        pay, and generating the reports required for those purposes. It is not used
        for any other purpose, and it is not sold, rented or shared with third
        parties.
      </p>

      <h2>Disclosure</h2>
      <p>Records are disclosed only:</p>
      <ul>
        <li>
          to authorised EMB R3 personnel, according to the access permissions
          configured in the System; and
        </li>
        <li>
          where disclosure is required by Philippine law or lawful order, including
          the Data Privacy Act of 2012 (Republic Act No. 10173) and the rules of the
          Civil Service Commission and the Commission on Audit.
        </li>
      </ul>

      <h2>Retention</h2>
      <p>
        Records are retained for as long as required for personnel administration and
        government auditing, in line with the retention rules applying to EMB R3.
        Uploaded files remain in the configured Google Drive folders until removed by
        an authorised administrator.
      </p>

      <h2>Security</h2>
      <p>
        Access requires an account issued by an EMB R3 administrator, and each account
        carries only the permissions granted to it. Access to payroll figures,
        employee records and settings is controlled separately. Administrative actions
        such as payroll overrides are recorded in an audit log.
      </p>

      <h2>Your rights</h2>
      <p>
        EMB R3 personnel may request access to, correction of, or information about
        the records the System holds about them, in accordance with the Data Privacy
        Act of 2012. Requests should be directed to the EMB R3 Personnel Unit.
      </p>

      <h2>Changes</h2>
      <p>
        Any change to this policy will be published at this address with an updated
        revision date.
      </p>

      <h2>Contact</h2>
      <p>
        <strong>Personnel Unit, DENR–EMB Region III</strong>
        <br />
        Government Center, Maimpis, City of San Fernando, Pampanga, Philippines
      </p>
      <p>
        For questions about this policy or about the System, contact the EMB R3
        Personnel Unit or the System administrator.
      </p>
    </main>

    <footer className="privacy__foot">
      <Link to="/">Return to the EMB R3 Online Systems home page</Link>
    </footer>
  </div>
);

export default PrivacyPolicy;
