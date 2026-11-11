/**
 * VERA KNOWLEDGE BASE — DTRMS
 * ===========================
 * The grounding VERA answers from. Everything here is PUBLIC, non-sensitive
 * how-to content about this application: no credentials, no environment values,
 * no employee records, no live figures.
 *
 * Entry shape: { id, category, question, answer, keywords }
 *   • `keywords` is what retrieval scores against — include the words a real HR
 *     user would type, not only the words the UI uses. A keyword missing here is
 *     the usual reason a perfectly answerable question comes back as
 *     "out of scope".
 *   • `answer` should name the exact page, tab, button and order of steps. VERA
 *     is instructed to be specific, and it can only be as specific as this text.
 *
 * Two tiers:
 *   HR_KNOWLEDGE_BASE     — every authenticated HR/operator user.
 *   ADMIN_KNOWLEDGE_BASE  — additionally for admins/developers (settings,
 *                           permissions, lifecycle administration).
 */

export const ASSISTANT_NAME = "VERA";
export const ASSISTANT_FULL_NAME = "Virtual Environmental Response Assistant";
export const SUPPORT_EMAIL = "emb.vera.ember@gmail.com";

// ── Navigation map ───────────────────────────────────────────────────────────
// Route/page key -> the human label VERA uses when it says "go to …". The keys
// are lowercased and hyphenated by the assistant before lookup.
export const PAGE_LABELS = Object.freeze({
  dashboard: "Dashboard",
  home: "Dashboard",
  employees: "Employees",
  "general-info": "Employees › General Information",
  "salary-info": "Employees › Salary Information",
  dtr: "Daily Time Record",
  "dtr-process": "DTR › Generate DTR",
  "dtr-logs": "DTR › Biometric Logs",
  "view-dtr": "DTR › View Daily Time Record",
  "dtr-reports": "DTR › Reports",
  payslip: "DTR Reports › Payslip",
  signatory: "DTR Reports › Payroll Signatories",
  "system-reports": "DTR Reports › System Reports",
  payroll: "Payroll › Payroll Management",
  "payroll-management": "Payroll › Payroll Management",
  trainings: "Trainings",
  holidays: "Holidays, Suspensions, Leaves & WFH",
  "leaves-offsets": "Holidays › Leaves & Offsets",
  settings: "Settings",
  "timekeeping-settings": "Settings › Payroll & Timekeeping",
  "deduction-settings": "Settings › Deductions",
  "user-access": "Settings › User Access",
  notifications: "Notifications",
  messaging: "Messages",
});

// ── PUBLIC (employee request portal) ─────────────────────────────────────────
// The narrowest realm in the system. The visitor is NOT signed in and NOT
// identified, so VERA has no account, no record and no data of any kind here —
// it explains how to submit a request and what to expect, and nothing else.

export const PUBLIC_PAGE_LABELS = Object.freeze({
  requests: "Employee Request Portal",
  request: "Employee Request Portal",
  payslip: "Payslip Request",
  "dtr-employee-request": "DTR Request",
  "dtr-request": "DTR Request",
  signin: "Sign In",
  login: "Sign In",
});

export const PUBLIC_GREETING_REPLY =
  `Hello! I'm ${ASSISTANT_NAME}. I can explain how to request a copy of your payslip or your Daily Time Record, ` +
  `what details you'll need, and what happens after you submit.\n\n` +
  `I can't look anything up about you or your records — for that, contact the HR office directly.`;

export const PUBLIC_OUT_OF_SCOPE_REPLY =
  "I can only help with this request portal — how to request a payslip or a Daily Time Record, and what happens after you submit. " +
  "For anything else, please contact the HR office.";

export const PUBLIC_CANNOT_VERIFY_REPLY =
  "I don't have anything that covers that, and I have no access to any records from this page. " +
  "Please contact the HR office directly and they can help you.";

/**
 * Refused deterministically, not left to the model to decline. Testing on the
 * source system showed a model-dependent refusal was unreliable: with the
 * provider unreachable the rule-based fallback answered with the nearest help
 * article instead of refusing. A boundary this important must not rest on
 * provider uptime.
 */
export const PUBLIC_NO_LOOKUP_REPLY =
  "I can't look that up. I have no access to employee records, time records, payroll or request statuses from this page, and that is deliberate — " +
  "it means nobody can use me to discover information about a member of staff.\n\n" +
  "What I can tell you generally: a request is reviewed by the HR office and the result is emailed to the address you submitted; " +
  "a Daily Time Record can only be issued for a month whose attendance data has already been processed; " +
  "and you cannot submit a new request while an earlier one is still pending.\n\n" +
  `To have your own request or record checked, please contact the HR office directly.`;

export const PUBLIC_CREDENTIAL_REPLY =
  "Please don't share a password or a verification code here — I never need one and I can't act on it. " +
  "Nobody from EMB Region III will ask you for either. If that was a real password, change it now.";

/**
 * Refused deterministically. Confirming whether a given username or account
 * exists — even with a plain yes or no — would let an anonymous caller on the
 * sign-in page enumerate valid staff accounts one guess at a time, which is the
 * first half of a credential-stuffing attack. VERA is never told, so it has
 * nothing to leak, and it says so plainly rather than appearing evasive.
 */
export const PUBLIC_ACCOUNT_PROBE_REPLY =
  "I can't tell you whether any particular account or username exists, and I'm not given that information — deliberately. " +
  "Confirming which accounts are real would help someone guess their way in, so neither I nor the sign-in page will ever say.\n\n" +
  "What I can help with: how to register, what happens while an account is pending approval, and how to reset a forgotten password. " +
  "If you need an account checked, contact the HR office — they can verify who you are first.";

export const PUBLIC_STARTER_QUESTIONS = Object.freeze([
  "How do I request a copy of my payslip?",
  "How do I request my Daily Time Record?",
  "Why does it say my DTR is not available for that month?",
  "How long does a request take?",
  "Can I use a non-Gmail email address?",
]);

/** The sign-in page asks a different set of questions from the request portal. */
export const SIGNIN_STARTER_QUESTIONS = Object.freeze([
  "How do I register for an account?",
  "I forgot my password — how do I reset it?",
  "Why is my account still pending approval?",
  "Do I need an account just to get my payslip?",
  "I didn't receive the verification email.",
]);

export const SIGNIN_GREETING_REPLY =
  `Hello! I'm ${ASSISTANT_NAME}. I can help you get into the system — registering, verifying your email, ` +
  `what "pending approval" means, and resetting a forgotten password.\n\n` +
  `I can't look up or confirm any account, and I'll never ask you for a password. ` +
  `If you only need a copy of your payslip or DTR, you don't need an account at all — just use the request portal.`;

/** Page keys that are the sign-in surface rather than the request portal. */
export const SIGNIN_PAGES = Object.freeze(["signin", "login"]);

/**
 * Deliberately narrow: the vocabulary of the request portal, plus the sign-in
 * page. Both are anonymous surfaces and share the same guards — nothing here
 * widens what VERA may look up, only which questions it recognises as its own.
 */
export const PUBLIC_SCOPE_TERMS = Object.freeze([
  "request", "requests", "portal", "payslip", "pay slip", "pay statement", "salary slip",
  "dtr", "daily time record", "time record", "copy", "print", "printed",
  "submit", "submitted", "submission", "form", "email", "gmail", "address",
  "employee id", "employee number", "name", "month", "period", "pending",
  "status", "process", "processed", "review", "reviewed", "approve", "approved",
  "hr", "hr office", "help", "contact", "correction", "available", "unavailable",
  "receive", "received", "send", "sent", "wait", "how long", "limit",
  // Sign-in page
  "sign in", "signin", "log in", "login", "logon", "account", "register",
  "registration", "sign up", "signup", "username", "forgot", "reset",
  "verification", "verify", "verified", "approval", "locked", "lock out",
  "locked out", "caps lock", "browser", "credentials", "new user", "access",
]);

export const PUBLIC_KNOWLEDGE_BASE = Object.freeze([
  {
    id: "pub-overview",
    category: "Request Portal",
    question: "What can I do on this portal?",
    answer:
      "You can submit two kinds of request to the HR office:\n" +
      "1. **Payslip Request** — a copy of your pay statement for one or more months.\n" +
      "2. **DTR Request** — a copy of your Daily Time Record for a month, or a correction to it.\n\n" +
      "Both are reviewed by the HR office and the result is emailed to you. You do not need an account to submit either one.",
    keywords: ["what can i do", "portal", "overview", "options", "requests", "types", "help", "start"],
  },
  {
    id: "pub-payslip",
    category: "Payslip Request",
    question: "How do I request a copy of my payslip?",
    answer:
      "From the request portal choose **Payslip Request**, then:\n" +
      "1. Type your **complete employee ID** or your **full name** as on record. When it matches, your name appears under the box — other employees are never listed.\n" +
      "2. Choose the **month or months** you need.\n" +
      "3. Enter your **Gmail address** — this is where the payslip will be sent.\n" +
      "4. Submit, then enter the **6-digit code** we email to that address. The request is filed only after the code is entered.\n\n" +
      "The HR office reviews the request and emails the payslip to the address you gave.",
    keywords: ["payslip", "pay slip", "request payslip", "copy", "pay statement", "salary slip", "how do i request", "steps", "months"],
  },
  {
    id: "pub-dtr",
    category: "DTR Request",
    question: "How do I request my Daily Time Record?",
    answer:
      "From the request portal choose **DTR Request**, then:\n" +
      "1. Type your **complete employee ID** or your **full name** as on record; your name appears under the box when it matches.\n" +
      "2. Choose the **month or months** you need (up to 12).\n" +
      "3. Enter your **Gmail address**.\n" +
      "4. Submit, then enter the **6-digit code** we email to that address.\n\n" +
      "The portal first checks whether each month's attendance data has been processed. Months that are ready go to the HR office " +
      "and are emailed to you, one DTR per month; any month not yet processed is listed so you can request it later.",
    keywords: ["dtr", "daily time record", "request dtr", "time record", "copy", "month", "how do i request", "steps", "correction"],
  },
  {
    id: "pub-unavailable",
    category: "DTR Request",
    question: "Why does it say my DTR is not available for that month?",
    answer:
      "A Daily Time Record can only be issued once the attendance data for that month has been uploaded and processed by the HR office. " +
      "If you picked a month that has not been processed yet — usually a very recent month — the portal tells you it is unavailable rather than " +
      "sending you an incomplete record.\n\n" +
      "Try an earlier month, or contact the HR office to ask when that month will be ready.",
    keywords: ["unavailable", "not available", "no data", "cannot request", "month not", "why", "denied", "empty", "recent month"],
  },
  {
    id: "pub-email",
    category: "Request Portal",
    question: "Why must I use a Gmail address?",
    answer:
      "The portal currently only accepts **@gmail.com** addresses, because that is what the delivery system is set up to send to reliably. " +
      "If you do not have one, or you need the document sent somewhere else, contact the HR office directly and they can arrange it.",
    keywords: ["gmail", "email", "address", "why gmail", "other email", "non-gmail", "yahoo", "work email", "cannot use"],
  },
  {
    id: "pub-how-long",
    category: "Request Portal",
    question: "How long does a request take, and how will I receive it?",
    answer:
      "Requests are reviewed by the HR office during working hours and the document is emailed to the address you submitted. " +
      "The portal does not give a guaranteed turnaround time, so if a request is urgent or has been waiting longer than you expected, " +
      "contact the HR office directly.\n\n" +
      "Check your spam or junk folder before following up — automated email sometimes lands there.",
    keywords: ["how long", "turnaround", "when", "wait", "waiting", "receive", "delivered", "email", "spam", "junk", "follow up", "days"],
  },
  {
    id: "pub-pending",
    category: "Request Portal",
    question: "It says I already have a pending request. What does that mean?",
    answer:
      "You cannot submit a new request while an earlier one is still waiting to be processed. This stops the same document being requested " +
      "many times over and keeps the queue clear for everyone.\n\n" +
      "Wait until the HR office has processed the request you already sent. If it has been longer than you expected, contact the HR office directly " +
      "rather than submitting again.",
    keywords: ["pending", "already", "limit", "duplicate", "cannot submit", "blocked", "too many", "wait", "again", "429"],
  },
  {
    id: "pub-not-found",
    category: "Request Portal",
    question: "I can't find my name or employee ID in the list.",
    answer:
      "The list only offers names that are on the HR office's employee records. If yours does not appear:\n" +
      "• try your employee ID instead of your name, or the other way round;\n" +
      "• try a shorter part of your surname, in case of a spelling difference;\n" +
      "• if it still does not appear, contact the HR office — your record may be registered under a different spelling or ID.\n\n" +
      "I cannot search for you or confirm whether a particular person is on file.",
    keywords: ["cannot find", "not found", "my name", "employee id", "search", "missing", "list", "no results", "spelling", "wrong id"],
  },
  {
    id: "pub-correction",
    category: "DTR Request",
    question: "My time record looks wrong. How do I get it corrected?",
    answer:
      "Submit a **DTR Request** for the month in question and state what is wrong when you follow up with the HR office. " +
      "Corrections are made by HR against the biometric records, so they will need to know which dates and which times are affected.\n\n" +
      "I cannot see your record, so I cannot tell you what it currently shows or whether a correction has been made.",
    keywords: ["wrong", "incorrect", "correction", "correct", "mistake", "missing day", "absent", "late", "fix", "dispute", "change"],
  },
  {
    id: "pub-privacy",
    category: "Request Portal",
    question: "Can you tell me my salary, my absences, or my request status?",
    answer:
      "No. I have no access to employee records, time records, payroll or request statuses from this page, and that is deliberate — " +
      "it means nobody can use me to find out information about a member of staff.\n\n" +
      "For anything specific to you, contact the HR office directly. They can verify who you are and answer properly.",
    keywords: ["my salary", "my pay", "my absences", "my status", "check my", "how much", "look up", "tell me my", "my record", "privacy", "status of my request"],
  },
  {
    id: "pub-contact",
    category: "Request Portal",
    question: "Who do I contact for help?",
    answer:
      "The HR office of DENR–EMB Region III handles all payslip and DTR requests. Contact them directly for anything specific to you — " +
      "a request that has not arrived, a correction, a record that looks wrong, or a name or ID that does not appear on the portal.",
    // A bare "who" was here and matched anything starting with it — "who won the
    // basketball game" retrieved this article at a confident score.
    keywords: [
      "contact", "who do i contact", "who to contact", "help", "support",
      "hr office", "phone", "email hr", "assistance", "reach",
    ],
  },

  // ── Sign-in page ──────────────────────────────────────────────────────────
  // The login screen is an anonymous surface, so these explain PROCESS only.
  // None of them tells anyone how to obtain access they do not already have,
  // and VERA never confirms whether a given account exists (see the
  // account-probe guard in veraAssistant.js) — that would let an anonymous
  // caller enumerate staff usernames.
  {
    id: "pub-signin",
    category: "Signing In",
    question: "How do I sign in?",
    answer:
      "Enter the **username** and **password** issued to you by the HR office and press *Sign In*. Accounts are for EMB Region III staff who use the system — " +
      "employees who only need a copy of a payslip or a DTR do not need one and should use the request portal instead.\n\n" +
      "If the sign-in is refused, the usual causes are a caps-lock key left on, a browser that filled in an old saved password, " +
      "or an account still awaiting administrator approval.\n\n" +
      "Never give your password to anyone — including me. I never need it and I cannot act on it.",
    keywords: [
      "sign in", "signin", "log in", "login", "how do i sign in", "cannot sign in",
      "can't log in", "unable to login", "wrong password", "invalid credentials",
      "caps lock", "saved password", "browser", "refused", "denied",
    ],
  },
  {
    id: "pub-register",
    category: "Signing In",
    question: "How do I register for an account?",
    answer:
      "Use the **Register** tab on the sign-in card and fill in your full name, username, designation, position, email and a password. " +
      "The password rules are shown as you type.\n\n" +
      "Two things then have to happen before you can sign in:\n" +
      "1. **Verify your email** — a verification message is sent to the address you gave. If it does not arrive, check the spam folder and use *Resend Email*.\n" +
      "2. **Administrator approval** — a new account stays pending until an administrator approves it. You will not be able to sign in until then.\n\n" +
      "If you only need a copy of your payslip or DTR, you do not need an account at all.",
    keywords: [
      "register", "registration", "sign up", "signup", "create account", "new account",
      "new user", "no account", "verification email", "verify email", "resend",
      "did not receive", "spam folder", "password rules",
    ],
  },
  {
    id: "pub-pending-account",
    category: "Signing In",
    question: "It says my account is pending approval. What now?",
    answer:
      "A newly registered account is not usable until an administrator approves it — that is deliberate, so only real staff get access. " +
      "There is nothing further for you to do in the system.\n\n" +
      "If it has been pending longer than you would expect, contact the HR office and ask an administrator to review it. " +
      "I cannot see, check or speed up an account's approval from this page.",
    keywords: [
      "pending", "pending approval", "awaiting approval", "not approved", "approve my account",
      "how long approval", "rejected", "not yet active", "account disabled",
    ],
  },
  {
    id: "pub-forgot-password",
    category: "Signing In",
    question: "I forgot my password. How do I reset it?",
    answer:
      "Click **Forgot password?** on the Sign In page and enter your email address or your username. " +
      "An email with a **6-digit code** and a **Reset Password** button is sent to the address registered on the account — so you need access to that mailbox.\n\n" +
      "Type the code on the Forgot Password page (or click the button in the email), then choose a new password. " +
      "The code and link expire after 15 minutes, five wrong codes cancel it, and you can request a new one after a minute.\n\n" +
      "If the email does not arrive, check the spam folder first. If the address on the account is out of date or no longer reachable, " +
      "the HR office has to update it for you; a reset code cannot be sent anywhere else.\n\n" +
      "Never share the code with anyone. For security, I am not told whether any particular account exists, and I cannot reset a password or send a code myself.",
    keywords: [
      "forgot password", "forgot my password", "reset password", "reset link", "reset code",
      "otp not received", "code expired",
      "password reset", "lost password", "change password", "cannot remember",
      "no email", "wrong email on account",
    ],
  },
  {
    id: "pub-account-security",
    category: "Signing In",
    question: "Someone is asking for my password — is that legitimate?",
    answer:
      "No. Nobody from EMB Region III — not the HR office, not an administrator, not the developer, and not me — will ever ask you for your password or a verification code. " +
      "Any message that does is a phishing attempt.\n\n" +
      "If you have already given a password to someone, or typed it somewhere you now doubt, **change it immediately** using *Forgot password?* and tell the HR office.\n\n" +
      "Please also don't type a password into this chat. I never need one, I cannot act on one, and I will only warn you if you do.",
    keywords: [
      "asking for my password", "phishing", "scam", "suspicious email", "is this legitimate",
      "share password", "gave my password", "compromised", "hacked", "security",
      "verification code", "otp",
    ],
  },
  {
    id: "pub-which-surface",
    category: "Signing In",
    question: "Do I need an account to get my payslip or DTR?",
    answer:
      "No. Requesting a copy of your own payslip or Daily Time Record is done on the **request portal**, which needs no account and no sign-in — " +
      "you give your employee ID or name, the period you need, and a Gmail address to send it to.\n\n" +
      "An account is only for staff who *operate* the system — processing time records, running payroll, and producing reports.",
    keywords: [
      "need an account", "do i need to sign in", "without an account", "no account needed",
      "just want my payslip", "just need my dtr", "which one do i use", "portal or login",
    ],
  },
  {
    id: "pub-email-code",
    category: "Request Portal",
    question: "Why do I need a code, and why is my request on hold?",
    answer:
      "To protect your records, every request is confirmed with a **6-digit code** sent to the email address you entered — only the owner of that inbox can file it. " +
      "Didn't get it? Check Spam, then use **Resend code** after a minute.\n\n" +
      "If the address isn't one HR has on file for you, the request may be **held** until HR confirms the address is yours. " +
      "Using the email HR already has for you avoids the wait. I can't see or change why a particular request was held — please contact the HR office.",
    keywords: [
      "code", "otp", "verification code", "didn't receive code", "resend", "on hold", "held",
      "pending verification", "why hold", "verify email",
    ],
  },
  {
    id: "pub-multi-month-and-instant",
    category: "Request Portal",
    question: "Can I request several months at once, or get my payslip right away?",
    answer:
      "Yes to both. On the DTR and Payslip request forms you can pick **up to 12 months** in one submission; each month is handled as its own request.\n\n" +
      "When the office has instant payslips turned on, I check your record after you submit. If everything for that month is already encoded, " +
      "a 6-digit code is sent to the **email address HR already has for you**, and you can download the payslip on the spot. " +
      "Otherwise HR emails it as usual once they finish encoding. I can't tell you which part of a record is incomplete — please ask the HR office.",
    keywords: [
      "several months", "multiple months", "more than one month", "many months", "instant",
      "right away", "download now", "download code", "payslip code", "immediately",
    ],
  },
]);

export const GREETING_REPLY =
  `Hello! I'm ${ASSISTANT_NAME}, the assistant for the DTRMS. I can help you find your way around and explain how things work — ` +
  `uploading biometric logs, filling missing time records, generating DTR forms, running payroll, holidays and suspensions, ` +
  `deductions, overrides and reports.\n\nWhat would you like to do?`;

export const OUT_OF_SCOPE_REPLY =
  "I can only help with the DTRMS — employees, daily time records, payroll, deductions, trainings, holidays and the reports this system produces. " +
  "I can't help with that topic.";

export const CANNOT_VERIFY_REPLY =
  "I don't have anything in my help library that covers that, and I can't see individual records, so I'd rather not guess. " +
  `Tell me which page you're on and what you're trying to do and I'll point you to the right place — or contact ${SUPPORT_EMAIL}.`;

export const STARTER_QUESTIONS = Object.freeze([
  "How do I generate payroll for a cut-off?",
  "Compute this: monthly rate 24,304, 17 working days, 51 late minutes",
  "Why is an employee showing as absent when they were present?",
  "What does Flash Fill do?",
  "How do I correct a wrong payroll figure?",
  "Are holidays and suspensions paid?",
]);

export const ADMIN_STARTER_QUESTIONS = Object.freeze([
  "How do I change the working days per month?",
  "How do I lock a payroll period?",
  "Who can override a payroll figure?",
  "How do I configure the withholding tax rate?",
  "What do the payroll statuses mean?",
]);

/** Vocabulary that makes a question read as in-scope on its own words. */
export const HR_SCOPE_TERMS = Object.freeze([
  // App areas
  "dtrms", "dtr", "daily time record", "timekeeping", "payroll", "payslip", "employee",
  "employees", "personnel", "training", "trainings", "holiday", "holidays", "suspension",
  "settings", "report", "reports", "dashboard", "notification", "message", "signatory",
  // DTR / attendance
  "biometric", "logs", "log", "punch", "punches", "time in", "time out", "break",
  "attendance", "absent", "absence", "late", "undertime", "overtime", "tardiness",
  "rendered", "cutoff", "cut-off", "cut off", "period", "flash fill", "fill", "autofill",
  "auto fill", "missing", "incomplete", "blank", "resolution", "correction", "cto",
  "offset", "offsets", "rso", "wfh", "work from home", "leave", "leaves", "wellness",
  "vacation leave", "sick leave", "half day", "with pay", "without pay",
  // Payroll / money
  "salary", "rate", "monthly", "daily rate", "hourly", "gross", "net", "net pay",
  "deduction", "deductions", "tax", "withholding", "premium", "sss", "pagibig",
  "pag-ibig", "philhealth", "loan", "cash advance", "override", "adjust", "adjustment",
  "compute", "computation", "recalculate", "approve", "lock", "release", "register",
  "working days", "equivalent", "fund", "assignment", "position",
  // Actions. Deliberately domain-bearing only: bare "how do i", "where" and
  // "find" were here and made EVERY "how do I …" question read as in-scope,
  // including "how do I cook adobo".
  "generate", "export", "upload", "download", "print", "encode", "navigate",
]);

export const ADMIN_SCOPE_TERMS = Object.freeze([
  ...HR_SCOPE_TERMS,
  "permission", "permissions", "access", "role", "user", "users", "audit", "audit log",
  "lifecycle", "status", "workflow", "configure", "configuration", "rule", "rules",
  "backup", "maintenance", "announcement", "demo mode",
]);

// ── HR knowledge ─────────────────────────────────────────────────────────────
export const HR_KNOWLEDGE_BASE = Object.freeze([
  // ---- Getting around ----
  {
    id: "nav-overview",
    category: "Navigation",
    question: "What can I do in the DTRMS and where is everything?",
    answer:
      "The system has five main areas:\n" +
      "1. **Employees** — employee profiles (General Information) and pay rates (Salary Information).\n" +
      "2. **Daily Time Record** — upload biometric logs, review and correct time records, and generate DTR forms.\n" +
      "3. **Payroll › Payroll Management** — compute, review, adjust, approve and lock payroll for a cut-off, and produce payroll reports.\n" +
      "4. **DTR Reports** — payslips, payroll signatories and system reports.\n" +
      "5. **Settings** — payroll and timekeeping rules, deductions, and user access.\n" +
      "Holidays & Suspensions and Trainings are separate pages; what you record there feeds straight into payroll.",
    keywords: ["navigate", "where", "menu", "overview", "modules", "areas", "what can i do", "getting started", "sections"],
  },
  {
    id: "nav-payroll-order",
    category: "Navigation",
    question: "What is the correct order of work for a cut-off?",
    answer:
      "Work in this order — each step depends on the one before it:\n" +
      "1. **Employees › Salary Information** — every employee needs a monthly rate, or payroll is disabled for them.\n" +
      "2. **Holidays & Suspensions** — record any declared holiday or suspension of work in the period.\n" +
      "3. **Trainings** — record attendance for official trainings.\n" +
      "4. **DTR › Biometric Logs** — upload the biometric file for the cut-off.\n" +
      "5. **DTR › Generate DTR** — run Fill Time Records (Flash Fill) to complete days the scanner missed, then correct anything left in View DTR.\n" +
      "6. **Payroll › Payroll Management** — select the cut-off, Generate Payroll, review, adjust if needed, Save, Approve, Lock.\n" +
      "7. **Reports** — payroll register, summary, payroll slips and the override report.",
    keywords: ["order", "sequence", "workflow", "steps", "process", "first", "before", "start", "procedure", "how to run payroll"],
  },

  // ---- DTR / time records ----
  {
    id: "dtr-upload",
    category: "Daily Time Record",
    question: "How do I upload biometric logs for a cut-off?",
    answer:
      "Go to **DTR › Biometric Logs** and upload the export from the biometric device. The upload is attached to a DTR record " +
      "with a cut-off date range, which is the same record you later pick in Payroll Management. " +
      "After uploading, open **DTR › Generate DTR** and select that record to see per-employee coverage. " +
      "If Payroll Management warns that no biometric records were found for the period, the cut-off you selected does not match the range you uploaded.",
    keywords: ["upload", "biometric", "logs", "import", "device", "dat", "file", "cutoff record", "dtr record", "attendance data"],
  },
  {
    id: "dtr-flash-fill",
    category: "Daily Time Record",
    question: "What is Flash Fill / Fill Time Records and when should I use it?",
    answer:
      "Flash Fill (the **Fill Time Records** tool on DTR › Generate DTR) completes days where the biometric scan is missing or incomplete. " +
      "For each employee it re-searches the biometric logs for the days that have no Time In or no Time Out and saves the punches it finds.\n\n" +
      "Use it right after uploading, before generating DTR forms or running payroll. It is safe to re-run — it only touches days that are still incomplete. " +
      "Payroll uses filled days exactly as the printed DTR form does, and Payroll Management shows how many days came from a fill " +
      "(the **Records** column and the *filled* tag in the header), so you can always see which figures rest on a fill rather than a raw scan.",
    keywords: ["flash fill", "fill time records", "auto fill", "autofill", "fill", "missing punches", "incomplete", "complete days", "bulk fill", "re-run"],
  },
  {
    id: "dtr-missing-punch",
    category: "Daily Time Record",
    question: "Why is an employee absent in payroll when they were present?",
    answer:
      "A working day only counts as rendered when all four punches are present (Time In, Break Out, Break In, Time Out). " +
      "A day missing any of them is treated as a full-day deduction. The usual causes, in order of likelihood:\n" +
      "1. The scan is incomplete — run **Fill Time Records** on DTR › Generate DTR.\n" +
      "2. Still incomplete after filling — correct the day by hand in **DTR › View Daily Time Record**.\n" +
      "3. The day was deliberately left **blank** so the employee can hand-write it. Blank days carry no times, so payroll deducts them; Payroll Management flags this as an exception.\n" +
      "4. The day should be paid without attendance — mark it CTO, RSO, Holiday or Leave in View DTR and payroll will pay it.\n" +
      "5. The employee's biometric ID does not match their profile — check the employee's ID and alternate IDs.",
    keywords: ["absent", "present", "wrong", "missing", "why absent", "shows absent", "deducted", "incomplete", "no record", "not counted", "punch missing"],
  },
  {
    id: "dtr-manual-correction",
    category: "Daily Time Record",
    question: "How do I correct a wrong or missing time record?",
    answer:
      "Open **DTR › View Daily Time Record**, select the employee and the DTR record, then edit the day. You can:\n" +
      "• type the correct Time In / Break Out / Break In / Time Out — this is a manual correction and it overrides the scan;\n" +
      "• set a **work status** (ABSENT, HOLIDAY, RSO, CTO, Leave, Wellness) to say how the day should be treated;\n" +
      "• leave the day **blank** so the employee writes it on the printed form.\n\n" +
      "Corrections flow into both the generated DTR form and payroll, so you only need to fix a day once.",
    keywords: ["correct", "edit", "fix", "change time", "manual", "view dtr", "wrong time", "encode", "adjust time", "amend"],
  },
  {
    id: "dtr-day-status",
    category: "Daily Time Record",
    question: "What do the day markers ABSENT, HOLIDAY, RSO, CTO and Wellness mean?",
    answer:
      "These are the work statuses you can type on a day in View DTR, and payroll honours each one:\n" +
      "• **ABSENT** — without pay. A full day is deducted.\n" +
      "• **HOLIDAY** — with pay, credited as a full rendered day.\n" +
      "• **RSO** — Regional Special Order / official business. With pay.\n" +
      "• **CTO** (also *Offset*) — compensatory time off. With pay.\n" +
      "• **SUSPENSION** — suspension of work. With pay.\n" +
      "• **WELLNESS** — wellness programme. With pay.\n" +
      "• **LEAVE** — approved vacation or sick leave. With pay.\n\n" +
      "Everything except ABSENT is paid without requiring attendance. An administrator can change any of these treatments in Settings › Payroll & Timekeeping › Attendance.",
    keywords: ["status", "marker", "absent", "holiday", "rso", "cto", "offset", "wellness", "leave", "suspension", "with pay", "without pay", "day type", "codes"],
  },
  {
    id: "dtr-generate-form",
    category: "Daily Time Record",
    question: "How do I generate and print DTR forms?",
    answer:
      "Go to **DTR › Generate DTR**, choose the DTR record (cut-off), then select the employees you need and generate. " +
      "You can add employees to the printer tray to produce a batch in one PDF. " +
      "The form shows exactly what View DTR shows — biometric punches, Flash Fill completions and manual corrections — plus the signature block " +
      "configured in Settings › Payroll & Timekeeping › DTR Generation and DTR Reports › Payroll Signatories.",
    keywords: ["generate dtr", "print", "form", "pdf", "batch", "printer tray", "dtr form", "signature"],
  },

  // ---- Payroll ----
  {
    id: "pay-generate",
    category: "Payroll",
    question: "How do I generate payroll for a cut-off?",
    answer:
      "On **Payroll › Payroll Management**:\n" +
      "1. In the toolbar, leave the source on **DTR Record** and pick the cut-off (or switch to **Manual** for a custom date range).\n" +
      "2. Optionally narrow by Division, Section, Type or specific employees under **More**.\n" +
      "3. Press **Generate Payroll**. Nothing is saved yet — this is a preview computed on the server.\n" +
      "4. Review the summary cards, the exceptions panel and the Holidays & Suspensions panel.\n" +
      "5. Press **Save** to persist the computations, then **Review**, **Approve** and **Lock** as the period is signed off.\n\n" +
      "Payroll is always computed on the server, so the figures on screen, in the Excel export and in every report are the same numbers.",
    keywords: ["generate payroll", "compute", "run payroll", "payroll management", "preview", "recalculate", "how to", "process payroll"],
  },
  {
    id: "pay-cutoff-salary",
    category: "Payroll",
    question: "How is the cut-off salary computed?",
    answer:
      "By default the cut-off salary is the monthly rate divided by the number of cut-offs per month — for a semi-monthly scheme that is **monthly ÷ 2**, " +
      "the same amount every cut-off regardless of how many working days it happens to contain. Late and absence deductions are then taken off that amount.\n\n" +
      "A full-month range pays the full monthly rate. An administrator can switch the method to *proportional* (daily rate × working days in the range) " +
      "in Settings › Payroll & Timekeeping › Salary.",
    keywords: ["cutoff salary", "cut-off pay", "half month", "basic", "how computed", "gross", "monthly rate", "divided", "semi-monthly", "method"],
  },
  {
    id: "pay-deductions",
    category: "Payroll",
    question: "How are late and absence deductions computed?",
    answer:
      "Both come from the monthly rate and the working days per month:\n" +
      "• **Absence** = monthly salary ÷ working days per month × absent days.\n" +
      "• **Late / undertime** = monthly salary ÷ required hours per day ÷ 60 ÷ working days per month × shortfall minutes.\n\n" +
      "The *shortfall* is how far the day fell below the required rendered hours — not simply how late the employee arrived. " +
      "Rendered time is only credited inside the creditable window (by default 7:00 AM to 7:00 PM, less the 12:00–1:00 PM break), " +
      "so arriving before the window opens earns no extra credit. All of these values are configurable in Settings › Payroll & Timekeeping.",
    keywords: ["late deduction", "absence deduction", "how computed", "formula", "undertime", "minutes", "shortfall", "daily rate", "per minute", "rendered hours", "working days"],
  },
  {
    id: "pay-tax",
    category: "Payroll",
    question: "How is withholding tax computed, and how do I exempt someone?",
    answer:
      "Tax is a percentage (3% by default) of the cut-off salary **after** late and absence deductions have been taken off. " +
      "An administrator can change the rate, or switch the basis to the full gross, in Settings › Payroll & Timekeeping › Tax.\n\n" +
      "To exempt an individual, tick **Tax exempt** on their record in Employees › Salary Information — exemption normally requires a certificate on file, " +
      "which is why it is a per-employee flag rather than something inferred from the salary amount. Payroll shows an *exempt* tag in the Tax column for those employees.",
    keywords: ["tax", "withholding", "3%", "exempt", "exemption", "certificate", "rate", "taxable", "how computed", "250k", "annual"],
  },
  {
    id: "pay-holidays",
    category: "Payroll",
    question: "Are holidays and suspensions paid, and how do I record them?",
    answer:
      "Yes — declared holidays and suspensions of work are paid in full and require no attendance, so they never reduce the cut-off salary. " +
      "Each is credited as a full rendered day.\n\n" +
      "Record them on the **Holidays & Suspensions** page (national holidays come from the Philippine holiday calendar automatically). " +
      "After generating payroll, open the **Holidays & Suspensions** panel on Payroll Management to confirm exactly which days the run applied and what each one did — " +
      "*Paid*, *Attendance required*, or *Rest day (no effect)*. A holiday landing on a rest day displaces no work and changes nothing.",
    keywords: ["holiday", "holidays", "suspension", "suspensions", "paid", "with pay", "declared", "closure", "typhoon", "no work", "record holiday", "panel"],
  },
  {
    id: "pay-leave-offset",
    category: "Payroll",
    question: "How do I file a leave or an offset (CTO) so payroll counts it?",
    answer:
      "Open **Holidays, Suspensions, Leaves & WFH › Leaves & Offsets** and click *File Leave / Offset*. " +
      "It applies to Regular and COS employees alike.\n\n" +
      "Fill in:\n" +
      "• **Type** — *Leave* (vacation, sick, maternity, and the rest) or *Offset* (CTO / offset of overtime).\n" +
      "• **Employee** and the **date**, or a date range for a multi-day leave. Tick *Half day* for a half-day filing.\n" +
      "• **Status** — only **Approved** filings affect payroll. A *Pending*, *Rejected* or *Cancelled* filing is recorded but changes no figure, so it is safe to log a request before it is signed.\n" +
      "• **With pay** — leave this on for a paid leave. An *unpaid* leave is left to the ordinary absence rules and will be deducted.\n" +
      "• **Attachment** — upload the scanned, signed form (PDF or image, up to 10 MB). The upload is a separate step from saving, so a failed upload never loses the filing.\n\n" +
      "An approved, with-pay filing marks each covered working day as **LEAVE** or **CTO** in the payroll run: the day is credited as fully rendered, no lateness or undertime is charged, and it is no longer an absence. " +
      "Weekends and rest days inside a range are skipped — they displace no work.\n\n" +
      "One precedence rule to remember: if a day *also* carries an explicit marker typed on the DTR itself, the DTR marker wins, because it is the more specific record of what happened that day.",
    keywords: [
      "file a leave", "leave", "leaves", "offset", "offsets", "cto", "compensatory time off",
      "vacation leave", "sick leave", "maternity", "leave form", "upload form", "attachment",
      "half day", "with pay", "unpaid leave", "approved", "pending", "leave credit", "absence",
    ],
  },
  {
    id: "pay-premium",
    category: "Payroll",
    question: "What is the premium and how is it computed?",
    answer:
      "The premium is a separate earning: a percentage (20% by default) of the pay already released to the employee inside the premium period. " +
      "The system totals the net pay of every saved cut-off earlier in the payroll year, applies the rate, and offers the result as that employee's premium. " +
      "It is taxed at the same rate as salary unless an administrator turns that off.\n\n" +
      "Premium is **off** by default — an administrator enables it in Settings › Payroll & Timekeeping › Premium. " +
      "You can override the amount for an individual from the payroll row's HR override.",
    keywords: ["premium", "20%", "bonus", "incentive", "accrual", "how computed", "enable premium", "release"],
  },
  {
    id: "pay-other-deductions",
    category: "Payroll",
    question: "How do SSS, Pag-IBIG, PhilHealth and loans get deducted?",
    answer:
      "There are two places:\n" +
      "• **Settings › Deductions** defines deduction types. A type marked as *default/mandatory* is applied automatically to everyone it is applicable to, as a fixed amount or a percentage of the cut-off salary.\n" +
      "• **Per-employee deductions** (Settings › Deductions › Employee Deductions, and the Deductions list on the employee's salary record) cover amounts that differ per person — an individual SSS contribution, a loan, a cash advance.\n\n" +
      "All of them appear in the payroll row's **Other** deduction column and are itemised in the Deductions tab of the payroll breakdown and on the payslip. " +
      "If a figure is wrong for one cut-off only, use an HR override on **Other Deductions** rather than changing the standing configuration.",
    keywords: ["sss", "pagibig", "pag-ibig", "philhealth", "loan", "cash advance", "other deductions", "deduction type", "mandatory", "contribution", "per employee"],
  },
  {
    id: "pay-deduction-cutoff",
    category: "Payroll",
    question: "How do I make a deduction come out of one cut-off only, not both?",
    answer:
      "Every deduction — a type in **Settings › Deductions** and a per-employee deduction alike — has a **Deduct on** setting with three choices:\n" +
      "• **Every cut-off** — taken in both halves of the month. This is the default.\n" +
      "• **1st cut-off only (1–15)**.\n" +
      "• **2nd cut-off only (16–end)**.\n\n" +
      "This is what you want for a COS deduction that the office withholds once a month: set it to the half it is actually taken in, and the other cut-off's payroll leaves it out entirely instead of charging it twice. " +
      "The payroll table shows the setting as a tag in the *Deduct on* column, and the Deductions tab of the breakdown lists only the deductions that applied to the cut-off being viewed.\n\n" +
      "A run that covers a whole month rather than a single half applies all three, since both cut-offs fall inside it.",
    keywords: [
      "deduct on", "cut off only", "cutoff only", "first cut off", "second cut off", "1st cutoff",
      "2nd cutoff", "once a month", "twice", "double deducted", "cos deduction", "deduction schedule",
      "which cutoff", "monthly deduction",
    ],
  },
  {
    id: "pay-no-rate",
    category: "Payroll",
    question: "An employee shows \"No rate\" or payroll is disabled for them. Why?",
    answer:
      "Their monthly rate is not encoded, so the system refuses to compute rather than quietly paying them zero. " +
      "Go to **Employees › Salary Information** for that employee and encode the monthly rate " +
      "(*Rate per Month* for Contract of Service, *Basic Salary* for Regular), then Generate Payroll again. " +
      "Employees in this state are listed in the exceptions panel and are skipped when you Save.",
    keywords: ["no rate", "not set", "disabled", "missing salary", "cannot compute", "zero", "skipped", "salary not encoded"],
  },
  {
    id: "pay-override",
    category: "Payroll",
    question: "How do I correct a payroll figure that is wrong?",
    answer:
      "Use an **HR override**. Save the payroll period first, then press the pencil icon on the employee's row. Choose the value " +
      "(monthly rate, working days, cut-off salary, late minutes, late deduction, absent days, absence deduction, premium, other deductions or tax), " +
      "enter the correct figure and give a reason.\n\n" +
      "The system keeps both numbers — the machine figure and yours — and recomputes everything downstream (tax, total deductions, net pay) from the value you entered. " +
      "Overriding *late minutes* re-derives the peso amount from the rate; overriding *late deduction* sets the peso amount directly. " +
      "Overrides show in the payroll breakdown, on the payslip and in the Override Report, and they can be removed to restore the computed value.\n\n" +
      "If the underlying data is wrong, fix that instead — correct the DTR and recalculate. Overrides are for adjustments that cannot be expressed in the data.",
    keywords: ["override", "wrong figure", "correct payroll", "adjust", "adjustment", "fix amount", "manual", "change net pay", "reason", "remove override"],
  },
  {
    id: "pay-status",
    category: "Payroll",
    question: "What do the payroll statuses mean?",
    answer:
      "A payroll record moves through:\n" +
      "• **Unsaved** — computed as a preview only, nothing stored.\n" +
      "• **Calculated** — saved from the current data.\n" +
      "• **Under Review** — being checked.\n" +
      "• **Adjusted** — carries at least one HR override.\n" +
      "• **Approved** — signed off; overrides are blocked and a recalculation will not touch it.\n" +
      "• **Locked** — released; nothing can change it. Unlocking needs an administrator and a written reason.\n\n" +
      "Recalculating a period deliberately leaves approved and locked records untouched, and tells you which ones it preserved.",
    keywords: ["status", "statuses", "draft", "calculated", "under review", "adjusted", "approved", "locked", "lifecycle", "workflow", "meaning", "states"],
  },
  {
    id: "pay-lock",
    category: "Payroll",
    question: "How do I approve and lock a payroll period, and can I undo it?",
    answer:
      "On Payroll Management, after saving: press **Review**, then **Approve** (a reason is recorded), then **Lock**. " +
      "You can act on the whole period or tick specific rows first to act on the selection only.\n\n" +
      "A locked record cannot be recalculated, adjusted or deleted. To reopen one, an administrator uses **Unlock** and must give a reason, " +
      "which is written to the audit trail. **Reopen** takes an approved period back to Calculated so it can be adjusted again.",
    keywords: ["approve", "lock", "unlock", "reopen", "release", "sign off", "finalize", "undo", "cannot edit", "locked"],
  },
  {
    id: "pay-exceptions",
    category: "Payroll",
    question: "What is the exceptions panel telling me?",
    answer:
      "Payroll never silently returns zero — anything that could make a figure wrong is reported. You may see:\n" +
      "• **Missing salary configuration** — no monthly rate encoded (payroll disabled for that employee).\n" +
      "• **No attendance record** — no DTR at all for any working day, so the whole cut-off is deducted.\n" +
      "• **Blank DTR days** — days deliberately left blank carry no times and are deducted.\n" +
      "• **Range not aligned** — the selected dates are not a whole number of cut-offs.\n" +
      "• **Negative net pay** — deductions exceed gross pay; review before releasing.\n\n" +
      "Work through these before approving. Each one names the employee it applies to.",
    keywords: ["exception", "exceptions", "warning", "error", "panel", "problem", "flag", "negative net", "not aligned", "blank days"],
  },
  {
    id: "pay-reports",
    category: "Payroll",
    question: "What payroll reports can I produce?",
    answer:
      "From the **Reports** button on Payroll Management, in PDF or Word (DOCX):\n" +
      "• **Payroll Register** — every employee in the period, one row each, with totals.\n" +
      "• **Payroll Summary** — period totals plus a per-section breakdown and the exception list.\n" +
      "• **All Payroll Slips** — one slip per employee, one per page.\n" +
      "• **Override Report** — every HR adjustment with the original value, the override, the difference, the reason, who made it and when.\n\n" +
      "A single employee's slip is available from the document icon on their row. **Export** produces the Excel worksheet. " +
      "Report headers, signatories and formats come from Settings › Payroll & Timekeeping › Reports.",
    keywords: ["report", "reports", "register", "summary", "slip", "slips", "override report", "pdf", "docx", "word", "excel", "export", "print payroll"],
  },
  {
    id: "pay-table",
    category: "Payroll",
    question: "How do I read the Payroll Management table?",
    answer:
      "The columns are grouped into three blocks:\n" +
      "• **Attendance** — days present out of attendance-required working days, where the time records came from (Records), paid non-working days, late minutes and absences.\n" +
      "• **Deductions** — late, absence, other, tax and the total.\n" +
      "• **Pay** — monthly rate, cut-off salary, premium, gross and net pay.\n\n" +
      "Click any numeric column heading to sort by it. Expand a row (the arrow on the left) for the figures hidden on narrow screens. " +
      "The eye icon opens the full breakdown including the day-by-day record; the pencil applies an HR override; the document icon prints that employee's slip. " +
      "An orange stripe marks an adjusted row and a red stripe a locked one.",
    keywords: ["table", "columns", "read", "understand", "sort", "expand", "row", "icons", "grouped", "meaning of columns", "layout"],
  },
  {
    id: "pay-records-column",
    category: "Payroll",
    question: "What does the Records column show?",
    answer:
      "Where that employee's time records came from, for the days that bear on pay:\n" +
      "• **scan** — straight from the uploaded biometric file.\n" +
      "• **filled** — completed by Flash Fill from the biometric logs.\n" +
      "• **manual** — corrected by hand in View DTR.\n" +
      "• **blank** — deliberately left blank, so the day is deducted.\n\n" +
      "Hover for the exact day counts. The same breakdown appears in the header for the whole period and per day in the payroll breakdown's Daily Breakdown tab, " +
      "so you can see which figures rest on a fill or a correction before approving.",
    keywords: ["records column", "source", "scan", "filled", "manual", "blank", "provenance", "where from", "flash fill column", "detect"],
  },
  {
    id: "pay-payslip",
    category: "Payroll",
    question: "How do I produce a payslip for an employee?",
    answer:
      "Two routes:\n" +
      "• **Payroll Management** — the document icon on the employee's row produces their payroll slip (PDF or DOCX) from the computed payroll.\n" +
      "• **DTR Reports › Payslip** — the payslip tool, where you select the employee and cut-off, adjust the earnings and deduction lines, preview, and email the payslip to them.\n\n" +
      "The payslip tool seeds its cut-off rate, daily rate and tax from the same Payroll Settings the payroll engine uses, so the two agree.",
    keywords: ["payslip", "pay slip", "employee slip", "email payslip", "send", "generate payslip", "preview"],
  },

  {
    id: "pay-calc-help",
    category: "Payroll",
    question: "Can you compute a payroll figure for me?",
    answer:
      "Yes. Give me the figures and I will work it through step by step using this system's configured rules. " +
      "The most useful ones to include are:\n" +
      "• **monthly rate** — required, nothing can be derived without it;\n" +
      "• **working days per month** — the divisor for absences (I'll use the configured value if you omit it);\n" +
      "• **late / undertime minutes** and **absent days**;\n" +
      "• optionally the **required hours per day**, the **tax rate**, a **premium**, or **other deductions**.\n\n" +
      "For example: *\"monthly rate 24,304, 17 working days, 51 late minutes — how much is the deduction?\"* " +
      "I'll show the daily, hourly and per-minute rates, each deduction, the tax and the net pay, and I'll say which values I assumed.\n\n" +
      "The arithmetic is done by the payroll engine itself, not by me guessing, so it agrees with what a payroll run would produce. " +
      "The saved payroll record is still the record of truth — use this to check a figure or explain one, not to replace it.",
    // Deliberately PHRASES that request a computation, not the bare words
    // "compute" / "computed". Bare terms here outranked the specific articles:
    // "how are deductions computed?" and "where is payroll computed?" both
    // matched this explainer instead of the article that actually answers them.
    keywords: [
      "can you compute", "help me compute", "can you calculate",
      "how much is", "check a figure", "verify a figure",
      "simulate", "what if", "calculator",
    ],
  },
  {
    id: "pay-verify-figure",
    category: "Payroll",
    question: "How do I verify a payroll figure looks right?",
    answer:
      "Work from the inside out:\n" +
      "1. **Check the inputs first.** Open the employee's breakdown (the eye icon) and confirm the monthly rate, the working-day divisor, the days present and the late minutes. A wrong figure is almost always a wrong input, not a wrong formula.\n" +
      "2. **Check the day.** The Daily Breakdown tab shows every day's four times, where they came from, the shortfall in minutes and the deduction in pesos. The per-day amounts always add up to the totals, so you can trace any figure back to the day that produced it.\n" +
      "3. **Re-derive it.** Give me the monthly rate, working days and minutes and I will compute the expected amount, so you can compare.\n" +
      "4. **Then decide.** If the DTR is wrong, correct it and recalculate — that fixes it at the source. Only use an HR override for an adjustment that cannot be expressed in the data.",
    keywords: [
      "verify", "check figure", "looks wrong", "confirm", "trace", "audit", "reconcile",
      "expected", "compare", "prove", "does not match", "sanity check", "is this right",
    ],
  },

  // ---- Employees ----
  {
    id: "emp-salary",
    category: "Employees",
    question: "How do I encode or change an employee's salary?",
    answer:
      "Go to **Employees**, open the employee, then the **Salary Information** tab. Encode the **monthly** rate — " +
      "*Rate per Month* for Contract of Service, *Basic Salary* for Regular. The cut-off rate shown alongside is only a preview (monthly ÷ 2); " +
      "the system always stores and works from the monthly figure.\n\n" +
      "You can also set the TIN, SSS, PhilHealth and Pag-IBIG numbers, the tax-exempt flag, and per-employee deductions here. " +
      "Changing a salary does **not** change payroll periods that were already saved — each payroll record keeps a snapshot of the salary it was computed from.",
    keywords: ["salary", "encode", "rate", "monthly", "basic", "rate per month", "change salary", "salary info", "tin", "sss number", "pay rate"],
  },
  {
    id: "emp-add",
    category: "Employees",
    question: "How do I add a new employee or mark one as resigned?",
    answer:
      "On **Employees › General Information**, use **Add Employee** and fill in the name, employee ID, employment type, position, division and section. " +
      "The employee ID must match the ID the biometric device reports, otherwise their scans will not be matched — if the device uses a different number, " +
      "add it under alternate IDs.\n\n" +
      "To retire someone, edit them and mark them **resigned** with a date and reason. Resigned employees are excluded from payroll by default.",
    keywords: ["add employee", "new employee", "create", "resigned", "resignation", "remove", "deactivate", "employee id", "alternate id", "biometric id"],
  },

  // ---- Trainings ----
  {
    id: "train-payroll",
    category: "Trainings",
    question: "How do trainings affect payroll?",
    answer:
      "A day an employee attended an official training is treated as a paid rendered day — no attendance record is needed and nothing is deducted. " +
      "Record the training on the **Trainings** page with its participants and the exact dates each person attended; " +
      "for a multi-day training only the dates that person actually attended are credited. " +
      "The reference (RSO number) is shown against the day in the payroll breakdown's Special Days tab.",
    keywords: ["training", "trainings", "seminar", "attended", "participant", "rso", "paid", "affects payroll", "official"],
  },

  // ---- Troubleshooting ----
  {
    id: "trouble-no-biometric",
    category: "Troubleshooting",
    question: "Payroll says no biometric records were found for the period.",
    answer:
      "The cut-off you selected does not overlap any uploaded biometric data, so everyone will appear absent. Check that:\n" +
      "1. the biometric file for that period was uploaded (**DTR › Biometric Logs**);\n" +
      "2. the DTR record you picked in Payroll Management is the one that upload was attached to;\n" +
      "3. if you used a **Manual** date range, the dates actually cover the uploaded data.\n\n" +
      "Fix the selection or upload the missing file, then Generate Payroll again.",
    keywords: ["no biometric", "not found", "empty", "all absent", "everyone absent", "no data", "warning", "no logs"],
  },
  {
    id: "trouble-figures-differ",
    category: "Troubleshooting",
    question: "The payroll figure differs from what I expected. How do I trace it?",
    answer:
      "Open the employee's breakdown (the eye icon on their row):\n" +
      "• **Summary** shows the rates used and the full Net Pay Breakdown, line by line.\n" +
      "• **Daily Breakdown** shows every day — the four times, where they came from, rendered minutes, the deduction in minutes and in pesos.\n" +
      "• **Deductions** itemises every configured deduction applied.\n" +
      "• **Special Days** lists holidays, suspensions, trainings, WFH, CTO and RSO in the period.\n" +
      "• **Overrides** shows any HR adjustment with the system value beside it.\n" +
      "• **Remarks** shows the computation method, the rates, the time-record sources and any exceptions.\n\n" +
      "The per-day peso deductions always add up to the totals, so you can follow any figure back to the day that produced it.",
    keywords: ["differs", "wrong amount", "trace", "check", "breakdown", "verify", "audit", "explain", "why is net pay", "reconcile", "does not match"],
  },
  {
    id: "trouble-permissions",
    category: "Troubleshooting",
    question: "I can't see Payroll, or the buttons are disabled.",
    answer:
      "Access is controlled per user. Viewing payroll needs the *view payroll* permission; computing, saving, adjusting, approving and locking need the " +
      "*process payroll* permission; unlocking a released period needs administrator access. " +
      "Payroll may also be restricted to developer accounts while the module is being validated.\n\n" +
      "Ask an administrator to review your access in **Settings › User Access**. " +
      "The server enforces these rules independently of the screen, so a hidden button is not something that can be worked around.",
    keywords: ["cannot see", "permission", "access", "denied", "forbidden", "disabled button", "greyed out", "not allowed", "403", "user access"],
  },
]);

// ── Admin knowledge ──────────────────────────────────────────────────────────
export const ADMIN_KNOWLEDGE_BASE = Object.freeze([
  ...HR_KNOWLEDGE_BASE,
  {
    id: "adm-settings-map",
    category: "Administration",
    question: "What can I configure in Payroll & Timekeeping settings?",
    answer:
      "**Settings › Payroll & Timekeeping** is organised as tabs:\n" +
      "• **Work Schedule** — required rendered hours per day, grace period, working days of the week, reference hours, and the creditable window and break.\n" +
      "• **Payroll Period** — the cut-off scheme (semi-monthly / monthly / weekly).\n" +
      "• **Salary** — the salary computation method, the working-day divisor, the annual multiplier and the salary-equivalence rule.\n" +
      "• **Attendance** — incomplete-punch handling, how holidays / suspensions / trainings / WFH are treated, and the paid/unpaid treatment of each DTR day marker.\n" +
      "• **Tax** — enabled, rate, basis and the automatic exemption threshold.\n" +
      "• **Premium** — enabled, rate, taxable, and which cut-off it is released on.\n" +
      "• **Overrides** — whether HR overrides are allowed, whether a reason is required, whether approval is required.\n" +
      "• **Reports** — organisation name, office, header/footer notes, signatories, date and currency formats.\n" +
      "• **DTR Generation** — the supervisor label printed on DTR forms.\n\n" +
      "Changes apply to every future computation. Saved payroll records keep a snapshot of the rules they were computed under.",
    keywords: ["settings", "configure", "payroll settings", "timekeeping", "tabs", "rules", "what can i change", "options", "administration"],
  },
  {
    id: "adm-working-days",
    category: "Administration",
    question: "How do I change the working days per month or the required hours?",
    answer:
      "**Settings › Payroll & Timekeeping**. The working-day divisor is on the **Salary** tab (*Working days / month*) and the required rendered hours " +
      "are on the **Work Schedule** tab. Both drive the deduction rates: absence uses monthly ÷ working days, and late uses " +
      "monthly ÷ required hours ÷ 60 ÷ working days.\n\n" +
      "The compressed 7 AM–7 PM schedule is a 10-hour day; the flexible 8–5, 7–4 and 9–6 schedules are 8 hours. " +
      "If the divisor should differ for one employee in one cut-off only, use an HR override on *Working Days / Month* rather than changing the setting for everyone.",
    keywords: ["working days", "per month", "divisor", "required hours", "10 hours", "8 hours", "change", "22", "17", "18", "daily rate", "compressed", "flexible"],
  },
  {
    id: "adm-day-status-config",
    category: "Administration",
    question: "How do I change whether a day marker is paid?",
    answer:
      "**Settings › Payroll & Timekeeping › Attendance**, under **DTR Day Markers**. Each marker (ABSENT, HOLIDAY, RSO, CTO, SUSPENSION, WELLNESS, LEAVE) " +
      "can be set to *With pay (full day credited)* or *Without pay (full-day deduction)*.\n\n" +
      "Office-wide holidays and suspensions have their own settings in the same tab under **Office-Wide Day Types**; setting either to " +
      "*Non-paid / deduct if absent* makes that day require attendance, which is a departure from the reference payroll rules — Payroll Management warns when it is set that way.",
    keywords: ["day marker", "paid", "unpaid", "change treatment", "cto", "rso", "holiday handling", "suspension handling", "attendance tab", "configure status"],
  },
  {
    id: "adm-override-policy",
    category: "Administration",
    question: "How do I control who can override payroll and whether reasons are required?",
    answer:
      "**Settings › Payroll & Timekeeping › Overrides** has three switches: *Allow HR override* (turning it off blocks overrides system-wide, " +
      "including through the API), *Require a reason*, and *Require approval before release*.\n\n" +
      "Who may override is separate, and set per user in **Settings › User Access** — it needs the *process payroll* permission. " +
      "Every override is recorded with the original value, the new value, the reason, the user and the timestamp, in the record's own history and in the audit log, " +
      "and is reportable through the Override Report.",
    keywords: ["override policy", "who can", "require reason", "approval", "allow override", "disable override", "permission", "audit", "control"],
  },
  {
    id: "adm-audit",
    category: "Administration",
    question: "What payroll activity is recorded for audit?",
    answer:
      "Every payroll calculation, override, override removal, review, approval, lock, unlock, reopen and deletion is written to the audit log with the user and timestamp. " +
      "Each payroll record also carries its own append-only history, plus snapshots of the timekeeping settings, the payroll rules and the salary it was computed from — " +
      "so a historical payroll can always be explained even after the configuration or the employee's salary has changed.",
    keywords: ["audit", "log", "history", "who changed", "trail", "recorded", "tracking", "accountability", "snapshot"],
  },
  {
    id: "adm-deduction-types",
    category: "Administration",
    question: "How do I set up deduction types?",
    answer:
      "**Settings › Deductions**. For each type set the name, whether it is a deduction or an incentive, who it applies to " +
      "(Regular, Contract of Service, or Both), and how it is calculated — a fixed amount or a percentage of the cut-off salary. " +
      "Marking a type as *default/mandatory* applies it automatically to everyone it is applicable to.\n\n" +
      "Amounts that differ per person (individual SSS, loans, cash advances) belong in **Employee Deductions** instead, where you can set an effective date and " +
      "deactivate a deduction without deleting its history.",
    keywords: ["deduction type", "set up", "configure deduction", "mandatory", "default", "percentage", "fixed", "applicable", "incentive", "employee deduction"],
  },
  {
    id: "adm-payslip-self-service",
    category: "Administration",
    question: "How does payslip self-service (instant download) work?",
    answer:
      "Turn it on in **Settings › Payslip Self-Service**. When an employee requests a payslip on the public portal, I check each month: " +
      "a monthly rate in Salary Information, **deductions encoded** for the employee, and uploaded time records covering the whole month. " +
      "If everything is there and the email they typed is already on their record, they get a one-time code at that email and can download the payslip immediately — " +
      "computed from their **current** deductions, incentives and allowances.\n\n" +
      "If anything is missing, the request comes to you as usual and the request card shows what to encode. " +
      "The **VERA readiness check** on the same settings page lists every employee for a month with what is still missing, so you can encode ahead of time. " +
      "An employee gets an email on file automatically the first time you email them a DTR or payslip.",
    keywords: [
      "self-service", "self service", "instant payslip", "automatic payslip", "download payslip",
      "readiness", "vera check", "complete record", "auto download",
    ],
  },
]);

/** Developer-facing extras. Only served to verified developer accounts. */
export const DEVELOPER_KNOWLEDGE_BASE = Object.freeze([
  {
    id: "dev-payroll-path",
    category: "Developer",
    question: "Where is payroll actually computed?",
    answer:
      "There is one authoritative path. `server/utils/payrollEngine.js` holds the computation; " +
      "`server/controllers/payrollController.js` gathers the inputs (employees, biometric logs, DTR resolutions, holidays, suspensions, trainings, WFH, deductions) " +
      "and calls it; the API returns the result; and the React pages, the Excel export and every PDF/DOCX report render that result without recomputing anything. " +
      "`server/utils/payrollSettings.js` holds the configurable rules and the mapping from the reference workbook to each rule. " +
      "The engine is covered by tests that assert values taken directly from that workbook.",
    keywords: [
      // "where computed" reduces to one token after stopword removal, so it
      // scores as a single word — the two-token phrasings below are what make a
      // developer's natural question reach this article instead of the
      // HR-facing "how do I generate payroll" one.
      "where is payroll computed", "payroll computed", "payroll engine",
      "computation path", "authoritative path", "single source of truth",
      "which module", "which file", "engine", "architecture", "payroll path",
      "code", "module", "controller",
    ],
  },
  {
    id: "dev-vera",
    category: "Developer",
    question: "How is VERA wired up?",
    answer:
      "`server/utils/veraProvider.js` calls the model vendor over REST using the platform's global fetch — no vendor SDK. " +
      "The API key is read only from the server environment and never stored in the database or returned to a caller. " +
      "`server/utils/veraKnowledge.js` is the knowledge base; `server/utils/veraAssistant.js` does retrieval, scope and secret guarding, prompt building, " +
      "and falls back to the best-matching knowledge article when no model is configured. " +
      "Non-secret configuration lives under `Settings.vera` and is edited in Settings › VERA Assistant. " +
      "A model call needs BOTH the VERA_ENABLED environment switch and the stored toggle.",
    keywords: ["vera", "assistant", "how does vera work", "wired", "provider", "knowledge base", "configuration", "chatbot", "ai"],
  },
]);

export const DEVELOPER_SCOPE_TERMS = Object.freeze([
  "architecture", "engine", "module", "endpoint", "api", "route", "controller", "schema",
  "model", "index", "query", "test", "tests", "code", "implementation", "vera", "provider",
]);
