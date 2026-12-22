# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (MAJOR.MINOR.PATCH).

## [Unreleased]

## [1.7.2] - 2026-12-22

### Security
- The server moves from Mongoose 8.24 to 9.13.6, which brings MongoDB driver 7.9.1. Driver 6.20.0, which
  Mongoose 8 pins, can follow `mongodb+srv://` SRV records outside the expected domain (GHSA-qmhq-mh7j-xr7c,
  critical) and is also hit by GHSA-77w5-j825-v4qm and GHSA-c5cf-gf4q-92vj. Mongoose 9 no longer passes
  `next` to pre hooks, so the `Employee` and `DTRLog` hooks return instead of calling it, and
  `useNewUrlParser`/`useUnifiedTopology` are dropped from `mongoose.connect` (the new driver rejects them).
  Needs Node 20.19 or later.

## [1.7.1] - 2026-12-14

### Security
- Signup requests now need user-management rights. Before, any signed-in user could approve a stranger's
  signup (letting them sign in), reject one, or list every pending applicant's name and email. Now
  `GET /api/users/signups`, `PUT /api/users/:userId/approve` and `PUT /api/users/:userId/reject` require an
  administrator, `canManageUsers` or a developer, the same rule as editing user access. A co-admin with only
  the leftover `isAdmin` flag is refused. The rule lives in one place (`canManageAccounts` in
  `server/utils/permissions.js`) and is shared by those routes, `DELETE /api/users/:userId` and the
  user-access update. Covered by `server/tests/signup-approval-permissions.test.js`.

## [1.7.0] - 2026-12-14

### Added
- Developers can remove the account of an HR user who has resigned: **Administration → User Access →
  Current Accounts → Remove**. In one step it:
  - deletes the login. The user is signed out of every open tab, drops off the Online Users list and the
    dashboard counts, and any token they still hold is refused;
  - keeps their activity logs, still under their name (log entries recorded without a name get it filled
    in first), and records a `user:account-removed` entry with a snapshot of the account (never the
    password);
  - moves their employee record to **Resigned Employees**, with the resignation date and reason entered in
    the dialog. The record is suggested from the account's email or name and can be searched by hand;
    accounts with no employee record can be removed if the developer ticks the box saying so.

  The developer must type the username to confirm and cannot remove their own account. The new routes are
  `GET /api/users/:userId/employee-match` and `POST /api/users/:userId/remove`, and both are developer-only.
  Covered by `server/tests/user-account-removal.test.js`.

### Security
- `DELETE /api/users/:userId` used to accept any signed-in user. It now requires user-management rights and
  only deletes signup requests. An active account cannot be deleted there; it goes through Remove instead.
- A token whose account no longer exists is now rejected. Before, it kept working until it expired.

## [1.6.7] - 2026-12-10

### Added
- VERA can answer from DTRMS's own figures (VERA plugin 1.4.0). New `POST /api/vera-plugin/lookup` lets
  the central VERA ask for four read-only lookups on behalf of the signed-in user who asked it:
  - the attendance summary for a cut-off (the dashboard's own computation; numbers only);
  - one employee's attendance;
  - an employee's leave credits;
  - an employee summary.

  A lookup runs only if the user's DTRMS permissions allow it (checked with DTRMS's own rule) AND VERA's
  clearance for them does. Requests are signed with the existing `VERA_SIGNING_SECRET`; nothing new to
  set up. No email, contact detail, biometric number or pay figure is returned. Covered by
  `server/tests/vera-lookup.test.js`.

## [1.6.6] - 2026-12-09

### Changed
- VERA's System Monitoring reads DTRMS's health numbers with VERA's signature, made with the
  `VERA_SIGNING_SECRET` DTRMS already has for VERA Chat, so no extra key has to be set
  (VERA plugin 1.3.0). `VERA_HEALTH_KEY` is optional.

## [1.6.5] - 2026-12-09

### Added
- VERA System Monitoring can now show DTRMS's traffic, server errors, CPU, memory,
  disk, database ping and busiest routes. The VERA plugin (1.2.0) adds
  `GET /api/vera-plugin/health`; the numbers are returned only to VERA, with the
  `VERA_HEALTH_KEY` set in `server/.env` (without it the route answers `{"status":"ok"}`).
  Routes are reported by pattern, never with ids or personal data.

## [1.6.4] - 2026-12-09

### Changed
- The "Ask VERA" button drops its moving border light and takes the same shape as
  ESWMP's VERA button: a pill with a thin border and soft shadow that lifts on
  hover. On phones it is a round button with VERA alone.

## [1.6.3] - 2026-12-09

### Changed
- The "Ask VERA" button shows VERA's bot avatar (the VERA flame with a face) instead
  of the plain flame, matching her avatar in the chat window. She winks when the
  button appears, smiles on hover and after the chat closes, follows the pointer
  with her eyes and dozes when the page is idle.

## [1.6.2] - 2026-12-09

### Fixed
- VERA recognizes signed-in users again. The VERA plugin (v1.1.0) removed its
  own sign-in token source while loading the chat, so VERA answered every
  signed-in user, developers included, as a guest and refused data questions
  ("this chat reached me without your sign-in"). Plugin v1.1.1 from
  `embr3-vera_ai` keeps it; the chat header now reads "Signed in as <name>".

## [1.6.1] - 2026-12-09

### Fixed
- VERA recognizes a developer whose account is flagged as a demo user. The
  VERA token route sent any demo account as role `demo`, which is in no VERA
  role list, so VERA asked a signed-in developer to sign in as an EMB employee.
  Developers now stay `developer`, as they already bypass demo mode elsewhere
  in DTRMS.

## [1.6.0] - 2026-12-09

### Changed
- VERA now comes from the central VERA platform (`embr3-onlinesystems.cloud`)
  through the VERA plugin (v1.1.0 from `embr3-vera_ai`). The AI models and
  keys, knowledge library, guardrails, access to DTRMS data and monitoring live
  in VERA's admin; DTRMS keeps a token route and a loader. Signed-in pages
  (HomePage) tell VERA who the user is with a 10-minute signed token
  (`GET /api/vera-plugin/token`, needs `VERA_SIGNING_SECRET` in `server/.env`);
  the sign-in, request and payslip pages show VERA as a guest assistant.
- VERA's look follows DTRMS: the "Ask VERA" launcher with the animated flame
  and border beam, and a chat panel in DTRMS's primary colour, header colour,
  font and light/dark mode, restyled when the theme changes. The header shows
  "Signed in as <name>" when VERA knows the user.
- VERA's answers show no sources, render Markdown tables for records and
  breakdowns, and show computations step by step. HR starter questions for
  staff and for the public pages.

### Added
- `docs/vera-knowledge/`: DTRMS's HR help (public portal, HR guide, admin
  guide, developer notes) and the payroll computation rules with worked
  examples, as Markdown for VERA's RAG Knowledge page.
- `VITE_VERA_CHAT_KEY` (front-end, public) and `VERA_SIGNING_SECRET` (server)
  in the `.env.example` files.

### Removed
- The built-in VERA: the `/api/vera` routes, controller and assistant engine
  (providers, guardrails, model usage, semantic cache, in-chat calculator,
  knowledge base), the chat component, the Settings › VERA Assistant page and
  the `Settings.vera` configuration. `GROQ_API_KEY`, `GEMINI_API_KEY`,
  `ANTHROPIC_API_KEY` and `VERA_ENABLED` are no longer read and can be removed
  from `server/.env`. The email-ownership check and the payslip self-service
  readiness check stay: they are DTRMS features, not chat.

## [1.5.1] - 2026-11-30

### Added
- Christmas decorations, shown automatically from Dec 1 to Jan 6
  (Asia/Manila): snow falling in the sider, a Santa hat on the EMB logo, a
  garland under the logo, and parols (star, capiz and Pampanga-style) hanging in
  the header's empty middle. The sign-in and account-recovery pages (AuthShell)
  get snow, hanging parols, a Santa hat on the EMB logo and a garland on the
  card. Same design as EMBR3 ESWMP.
- Settings › Application Settings › Appearance: "Christmas decorations" switch
  (`general.holidayDecorEnabled`, default on), served to the sign-in pages by
  the public `GET /api/public/holiday-decor` (returns only `{ enabled }`).
- Dependency `react-snowfall` pinned at exactly `2.4.0` (one dependency, no
  install scripts), lazy-loaded so it is only downloaded in season. All other
  artwork is inline SVG in `components/Holiday/`.

### Fixed
- CI: the server test step ran out of memory near the end of the suite on
  some runs (one process, ~2 GB heap), which failed `main` and would have
  blocked tagged deploys. The step now runs with a 4 GB Node heap limit.

## [1.5.0] - 2026-11-11

### Added
- Request Portal: DTR and payslip requests for more than one month at once.
- Request Portal identity checks: the employee lookup only ever shows the
  requester's own record (exact ID / name match, no list of other employees),
  and every request is confirmed by a one-time code emailed to the address
  entered. VERA rates the email against the employee's record and files
  suspicious requests as "on hold" until HR releases them.
- Settings › Payslip self-service: when on, VERA checks that the employee's
  salary, deductions and time records are encoded, and an employee whose record
  is complete can download the payslip right away with an emailed code.
- HR notification modal: "Generate & send" builds the DTR (CS Form 48) for
  every month of a request and sends them in one email, one PDF per month;
  "Preview DTR" opens it without sending. Corrections from both cut-offs of a
  month are merged.
- HR notification modal: "Check deductions" window to review and edit an
  employee's deductions, see the defaults and allowances that apply and VERA's
  readiness, then preview and send the payslip.
- Payroll Summary: daily breakdown, deductions, special days, overrides and
  remarks are editable in the modal and update the employee's record.
- Password recovery by one-time code emailed to the account address.
- Admin header shows today's day and date and the signed-in user's name.
- `server/scripts/seedAnnouncement_v1_5_0.js`: the release announcement.

### Changed
- Payslips issued from a request (HR send or self-service download) use the
  official payslip format of the Generate Payslip page and draw from the same
  Payslip No. series (`recordPayslipDoc`).
- Redesigned sign-in, registration and recovery pages (shared `AuthShell`,
  Bagong Pilipinas logo, aligned fields, smooth transitions) and the Request
  Portal and landing page, which now link to the portal.
- `CLIENT_ORIGIN` is only the CORS / Socket.IO allowlist; email links use
  `FRONTEND_URL` (falls back to the first `CLIENT_ORIGIN`). `SERVER_PUBLIC_URL`
  has no `/api` suffix.
- Public create endpoints for DTR / payslip requests are HR-only; the portal
  files requests through `/api/portal/verify`.

### Fixed
- The notification modal's "Send DTR" / "Send Payslip" never sent (they read a
  PDF that was never generated).
- HR "Send Payslip" from DTR Reports always failed with 400.
- The public by-employee-ID route exposed employee emails; removed.
- Editing only the times of a day erased its work-status marker.
- Employees with 3-digit ID suffixes, accented names or a comma before a name
  suffix could not be found on the portal.
- Generated DTR form no longer prints the Remarks line.

## [1.4.1] - 2026-11-03

### Fixed
- CI: the server test run exited with code 1 although every test passed. A
  VERA usage notice scheduled by the router tests fired after Jest had torn the
  file down; the tests now cancel it. 1.4.0 was never deployed because of this,
  so 1.4.1 is the first release that carries the 1.4.0 changes.

## [1.4.0] - 2026-11-03

### Added
- Settings › Payroll & Timekeeping › Work Schedule › "Compressed Work Week":
  a fixed schedule (default Mon–Thu, 7:00 AM–6:00 PM, Friday off). When on,
  late / undertime minutes in payroll and on the printed DTR are measured
  against that schedule: nothing before the start or after the end is
  credited, so staying past 6:00 PM no longer cancels a late arrival. Days
  outside the schedule (Friday) are rest days, and required hours follow from
  the schedule. Off by default; the flexi 7:00–7:00 window is unchanged.
- HR-approved attendance exemptions: a designated HR approver (new
  "Can Approve Attendance Exemptions" permission, no admin or developer
  bypass, nobody can exempt themselves) can waive an employee's late /
  undertime deductions in payroll with a memo reference and an effective
  period. Recorded times and the printed DTR are never changed; payroll records
  the waived minutes and raises an info exception. A developer-only master
  switch (Administrator › Developer Settings) turns the feature on.
- VERA: model router with fallback across Groq, Gemini and Anthropic, input /
  output guardrails (prompt injection, secret and credential redaction), a
  semantic answer cache, per-model usage tracking (new Models tab) and a
  developer-only model picker. Redesigned chat and VERA mark.

### Changed
- VERA configuration, usage, models and logs are developer-account only.
- Portal DTR / payslip requests moved out of the developer-only Administrator
  group on the home page.
- Dependency updates: axios 1.21, vite 7.3, multer 2.5, nodemailer 10,
  sharp 0.35.5; `date-holidays` removed (holidays come from the Nager.Date API).

### Fixed
- View DTR time-record edits: times are validated and must run forward
  through the day (a wrong AM/PM no longer saves and turns into a shortfall),
  a hand-typed correction is labelled manual rather than biometric, "Remove"
  only drops an entry once the server has deleted it, and "Fill All" skips and
  names days whose scan is out of order instead of rejecting the whole batch.
- Oversized or malformed uploads return 413 / 400 instead of a logged 500.

## [1.3.1] - 2026-10-22

### Added
- Account credentials email (`buildAccountCredentialsEmail` /
  `sendAccountCredentialsEmail`) for accounts an administrator creates: login
  link, username, password, what the account can and can't do, and a reminder
  to change the password. `seedPismuAccount.js --send-credentials` emails it to
  `PISMU_EMAIL`; `--preview=<file.html>` writes it to a file instead.

## [1.3.0] - 2026-10-22

### Added
- PISMU (ORD) account: `server/scripts/seedPismuAccount.js` creates or
  re-syncs it from the `PISMU_*` variables in `server/.env`. It has every HR
  and payroll function (salaries, deductions, overrides) but no developer
  tools, no time-record editing and no user management.
- Settings › Payroll & Timekeeping › DTR Generation › "Undertime printed on
  the form": per day and period total (default), period total only, per day
  only, or hidden. Hidden figures leave their cells blank; the Undertime
  columns and the Total row are still drawn, and payroll deductions are not
  affected. Applies to single, batch and public-preview DTR forms.

- CI/CD with GitHub Actions. CI (server tests, front-end lint and build) runs
  on every push and pull request to `main` and `UAT`. Pushing a `vX.Y.Z` tag
  runs CI, then `deploy.sh` on the VPS over a key that may only run
  `deploy.sh`. One-time setup in `docs/CI-CD.md`.
- `deploy.sh` loads nvm itself (non-interactive SSH has no `~/.bashrc`), fails
  if the API does not answer `/healthz` within 60 s of the restart, and prints
  the deployed version.

### Security
- `PUT /api/users/preferences` let any signed-in user grant themselves Edit
  Time Records (`canManipulateBiometrics`). It no longer accepts that field;
  the permission is set only through User Access.

### Fixed
- `PUT /api/settings/dtr-form` rewrote the whole `dtrForm` block from the
  supervisor label alone; it now keeps the undertime choice when it isn't sent.

## [1.2.2] - 2026-09-29

### Changed
- Landing page wording: the hero title now reads "Daily Time Records and
  Payroll Management System"; VERA is introduced by its correct name,
  "Virtual Environmental Response Assistant" (as in `docs/VERA-SETUP.md`);
  and the office is named "EMB Central Luzon" instead of "EMB Region III".

## [1.2.1] - 2026-09-29

UAT of 1.2.0 in a browser (local stack on a throwaway in-memory database):
sign-in, Auto-Fill "Specific employees", SweetAlert stacking over modals, and
the DTR form through View DTR → Preview all passed, with no console errors,
page errors or failed requests.

### Fixed
- Every toast logged "SweetAlert2: The parameter "heightAuto" is
  incompatible with toasts" (1.2.0 derived the toast helper from the
  configured instance). Toasts are built on the plain base again; their
  stacking still comes from CSS.

## [1.2.0] - 2026-09-29

### Added
- **DTR form (CS Form 48) now prints Undertime hours and minutes** for each
  day with a shortfall, and the period total on the Total row (always printed,
  so "0 / 0" certifies a period with none). The figure is the same clamped
  shortfall payroll deducts (7:00–19:00 window, lunch excluded, 10-hour day).
- **Auto-Fill chooser: "Specific employees"** alongside All / Regular /
  Contract of Service — a searchable multi-select of the employees who have
  missing time records this cut-off, with their type and missing-day count.
- `server/scripts/payrollWorkbookParity.js`: runs every worked example in
  `feature/payroll computation.xlsx` through the payroll engine (2,489 checks,
  all matching at release).

### Fixed
- DTR undertime read every 7:00–11:59 PM time-out as a morning time (the form
  prints times without AM/PM), so a full 8:00 AM–7:00 PM day computed as six
  hours of undertime. Undertime is now computed from 24-hour times. The bug was
  latent while the Undertime columns were blank.
- SweetAlert popups rendered behind nested modals and drawers (Ant Design
  lifts each nesting level by 100 above SweetAlert's 1060), behind
  ProfileModal (1100), and behind the global loading overlay (9999) — dimmed
  and unclickable. They now sit above all of them.
- SweetAlert's default `heightAuto` forced `height: auto` on html/body while
  a dialog was open, collapsing the full-height layout; every popup now goes
  through one configured instance with it off.
- Auto-Fill counted employees without an employee type under Regular, but
  "Regular" then skipped them; both now use one rule (anything not Contract of
  Service is Regular).
- The DTR PDF generator used dayjs plugins it never registered, relying on
  another module having loaded them first.

## [1.1.3] - 2026-09-29

### Fixed
- Sign-in returned 500 for every account once the MongoDB Atlas cluster went
  over its 512 MB free-tier quota: Atlas then refuses all writes, and sign-in
  wrote the user's online status (and auto-approval for legacy / developer
  accounts) before issuing the token. Those writes are now best-effort — a
  failure is logged as `[login] … not saved` and the user still signs in.
  Other saves still fail until storage is freed. Login errors are now logged
  server-side instead of only returned to the browser.

### Changed
- `dtrlogs` no longer declares single-field indexes on `normalizedAcNo`,
  `normalizedName` and `DTR_ID`; each is the prefix of a compound index that
  serves the same queries. `scripts/dropRedundantDtrLogIndexes.js` drops those
  and the equally redundant `AC-No_1` from the database (~7 MB).

### Added
- `scripts/dbStorageReport.js` (read-only): size of every database on the
  cluster, this database's collections largest first, and the age of log
  records — what counts against the Atlas quota.

## [1.1.2] - 2026-09-29

Deployment tooling only. No application code changes.

### Fixed
- `deploy.sh` finished every run with the version it started as: bash reads
  the script while running it, and `git pull` replaced the file mid-run. The
  1.1.1 deploy therefore printed 1.1.0's warning suggesting a whole-file nginx
  copy. After pulling, the script now re-runs its freshly pulled copy.

### Changed
- `deploy.sh` backs up `server/uploads` before pulling (keeping the last
  five archives in `~`), restores anything the pull removed, pulls with
  `--ff-only`, fetches tags, and prints the release it is deploying. The
  manual `tar` steps are gone from the guides.
- Stray Python bytecode removed from the repository; `__pycache__/` ignored.

## [1.1.1] - 2026-09-29

Production nginx fixes. No application code changes.

### Fixed
- Behind Cloudflare, nginx saw every visitor as a Cloudflare address, so the
  10 r/s per-IP API limit was shared by all users on the same edge (503s on
  sign-in and dashboard loads), and the `nginx-limit-req` Fail2Ban jail
  banned Cloudflare addresses, cutting off everyone routed through them.
  `nginx/cloudflare-realip.conf` restores the real visitor address.
- Avatars and locally stored leave / WFH forms returned 404: the live site
  had no `/uploads/` location, so requests never reached the API.
- HR-PMS API: burst raised to 60 with a 429 (not 503) when exceeded,
  helmet's duplicate security headers hidden, 25 MB request limit, 300 s
  proxy timeout. The stale-chunk fix from 1.1.0 (`/hrpms/assets/` 404s, SPA
  shell not cached) is now actually applied on the server.

### Changed
- The live `embr3-hr-pms` nginx site is one server block shared with OCSM,
  AQM, ESWMP, IIS and WQMS, so `nginx/embr3-hr-pms.conf` (a whole site file,
  which would have taken those apps down if installed) is replaced by
  `nginx/hrpms-locations.conf` plus `nginx/apply-hrpms-nginx.py`, which edits
  only the HR-PMS location blocks, runs `nginx -t`, restores on failure and
  reloads. `deploy.sh` now reports whether those blocks are current instead
  of suggesting a file copy.
- `www` is redirected by a Cloudflare Redirect Rule rather than on the
  origin (the certificate covers only the apex).

## [1.1.0] - 2026-09-29

Everything built on `main` / `UAT` since 1.0.3. The live server was running a
build of this work (commit `441a2a8`, 3 September) that still reported itself
as 1.0.3; this release gives it a version of its own.

### Added
- **VERA**, the in-app help assistant. Answers "how do I…" and "why was this
  day deducted" questions from a built-in knowledge base with no API key; an
  optional model-phrased mode is off unless configured (see
  `docs/VERA-SETUP.md`). VERA settings and logs under Settings.
- **Attendance dashboard**: KPI strip, attendance trend, status breakdown,
  by-unit panel and heatmap, backed by a new attendance summary API
  (`/api/attendance`) that also classifies Philippine national holidays.
- **Leaves & offsets**: record leave / CTO offsets with the signed form
  attached (`/api/leave-offsets`), shown under Holidays.
- **Payroll**: HR override editor (the server re-runs the computation with
  the override as an input), and payroll reports — employee slip, register,
  summary and override report — as PDF and Word (.docx).
- Payroll rules (time windows, 10-hour day, tax rate, cut-off split,
  premium) are configurable settings instead of literals in the engine.
- **DTR import** resolves employees by biometric AC-No when an export leaves
  the name column blank.
- **Attachments** fall back to local storage on the server when Google Drive
  is not configured for the service account, with separate Drive folders for
  leave, WFH, images and files when it is (see `docs/GOOGLE-DRIVE-SETUP.md`).
- Upload progress bars for file uploads.
- Organizational chart settings rebuilt as a branch table with an edit dialog.
- Privacy policy page (`/privacy`, `PRIVACY.md`).
- Version badge in the sidebar showing version, build commit and build time.
- Sliding session: an active user's token is renewed in the background, so
  busy HR users are no longer signed out at the session-timeout mark.
- `GET /healthz` reachable through nginx (process and database status).

### Fixed
- Accounts created before the approval system existed were refused as
  "pending approval". They are auto-approved on sign-in again, and fields
  those accounts never stored (e.g. `showSalaryAmounts`, `userType`) now come
  back with their defaults instead of missing.
- A 403 from any background request redirected the whole app to
  `/unauthorized`, signing HR users out seconds after logging in. A 403 now
  affects only the request that got it.
- An expired session could strand the user on the dashboard with no way to
  reach the sign-in page short of a hard refresh.
- The session renewal ran after the token had already expired when the
  session timeout was 10 minutes or less, logging out active users.
- A Socket.IO failure during sign-in turned a valid login into a 500.
- After each deploy, open tabs failed to load pages (the sign-in page
  included): nginx answered missing script files with the HTML shell, which
  Cloudflare cached. Missing assets are now a 404, the app reloads once onto
  the new build, and the HTML shell is never cached.

### Changed
- nginx site config (`nginx/embr3-hr-pms.conf`) now matches production:
  HTTPS, `www` and HTTP redirected to the apex, no duplicated security
  headers, 25 MB request limit, longer API timeouts. The stale root
  `nginx.conf` (which served the app at `/`) is removed.
- `deploy.sh` warns when the installed nginx site config differs from the
  repository copy.
- Runtime uploads (`server/uploads/`) are no longer tracked in git. Two files
  committed by mistake were untracked; see the upgrade note below.

### Upgrade notes
- No new required environment variables. New optional ones: the
  `GOOGLE_DRIVE_FOLDER_ID_*` folders, `ATTACHMENT_UPLOAD_DIR`,
  `GOOGLE_DRIVE_REQUIRED`, and the VERA settings.
- Back up `server/uploads/` before pulling: git removes files it stops
  tracking, and one avatar and one leave form were tracked. Restore them from
  the backup after the pull (`docs/UPDATE-GUIDE.md` has the exact commands).

## [1.0.3] - 2026-08-25

### Fixed
- Developers could not toggle a notification's `dataVisible` or `hidden` flag.
  `updateNotification` re-checked permissions inline, and those two branches
  omitted `canAccessDeveloper` / `userType === 'developer'` even though the
  route guard and the sibling `deleteNotification` both treat developers as
  privileged. A developer could edit a notification's title but not its
  visibility, and the endpoint returned 403.
- `npm test` in `server/` never terminated. `backupWorker.js` scheduled a
  self-renewing `setTimeout` on import, which held the Node event loop open
  forever. Poll timers are now `unref()`'d, and the worker skips its database
  query while Mongo is disconnected instead of throwing
  `MongoNotConnectedError` against a torn-down test database.
- Developer Settings could crash with "Rendered more hooks than during the
  previous render". Two early returns (`if (error)` and the `canSeeDev`
  permission gate) sat above roughly a dozen hooks, so the hook count changed
  once the async-loaded `user` resolved and `canSeeDev` flipped. Both guards
  now sit below every hook.
- The "Earn for the period" row of the generated payslip had a stray comma
  producing a sparse array, giving that row six columns with an undefined hole
  where every other row has five.
- DTR Logs column filters (date, AC-No, employee name) called `useState`
  inside Ant Design `filterDropdown` render props, which are not components.
  Extracted into `DateFilterDropdown` and `TextFilterDropdown`.
- Removed two dead `|| "/unauthorized"` / `|| "/admin"` fallbacks in
  `axiosInstance` that could never be reached, since a template literal with a
  literal suffix is always truthy.

### Changed
- ESLint config aligned with the codebase's conventions: `caughtErrors: 'none'`
  (ESLint 9 changed this default, which turned the existing `catch (_) {}`
  idiom into ~270 errors), `allowEmptyCatch`, Node globals for build config
  files, and `react-refresh/only-export-components` disabled for
  `src/context/**`, where exporting a context and its hook beside the provider
  is the idiomatic pattern.
- Removed unused imports, variables, state setters, and dead functions across
  the front-end. `npm run lint` now reports 0 errors (33
  `react-hooks/exhaustive-deps` warnings remain, deliberately untouched —
  changing dependency arrays can introduce render loops or stale closures).

## [1.0.2] - 2026-08-25

First release cut from `main`. The accumulated UAT work (1.0.0 and 1.0.1) is
now merged into `main`, and this entry covers the changes made after 1.0.1.

### Changed
- Admin sign-in moved from `/auth` to `/admin`. All in-app redirects
  (`ProtectedRoute`, `AuthContext`, the axios 401 handler, and the email
  verification / reset-password / confirm-password-change pages) now point at
  the new path. Public request portals (`/requests`, `/payslip`,
  `/dtr-employee-request`) are unaffected and still need no sign-in.
- `front-end/.env.production` now carries placeholder values for
  `VITE_ENCRYPT_SECRET` and `VITE_KEY_SALT`. Because that file is committed,
  real per-server values belong in an untracked
  `front-end/.env.production.local`, which Vite loads at higher precedence.

### Fixed
- Reset-password page styling.

### Security
- Untracked `server/config/service-account.json` and
  `server/config/oauth-client.json`. Both were committed on `main` despite
  being listed in `server/.gitignore`, exposing a live Google service-account
  private key and an OAuth client secret. **These credentials remain in git
  history and must be rotated in Google Cloud.**
- Untracked `server/uploads/backups/dtrlogs-1768975445666.json`, a 12.6 MB
  runtime dump of employee DTR logs, and added `/uploads/backups/` and
  `/uploads/tmp/` to `server/.gitignore` so future dumps are not committed.

### Documentation
- `README.md`: added the current version, a landing-page row in the tech-stack
  table (React 19), `CHANGELOG.md` / `UPDATE-GUIDE.md` /
  `DEPLOYMENT-PRODUCTION.md` in the project structure and doc index, a
  "Secrets and Credentials" section, and a note on where admin vs. public
  routes live. Corrected the security summary: throttling is per-IP on public
  submission endpoints, not global rate limiting.
- `server/README.md`: corrected the `STORAGE_PROVIDER` default (`local`, not
  `drive`, per `utils/storageProvider.js`) and replaced a hard-coded Google
  Drive folder ID with a placeholder.
- `landing/README.md`: corrected the React version (19, not 18).
- `DEPLOYMENT-VPS.md`: added SSH deploy-key setup, HTTPS→SSH remote migration,
  and notes on how `.env.production` is consumed at build time.

## [1.0.1] - 2026-07-16

### Fixed
- Messaging inbox: unread-count calculation ran one database query per
  conversation; now computed in a single aggregation query.
- DTR Data merge (merge / preview / background merge job): duplicate-log
  detection ran one database query per source log; now batches lookups into
  a small, fixed number of queries regardless of log count.
- `/api/dtrlogs` and `/api/dtr-generation-logs` were both mounted at the same
  path, which silently shadowed the DTR generation log endpoints (`create`,
  `update`, `delete`, `mark read`) behind the DTR log controller's routes of
  the same shape. Generation log routes now have their own path.
- "Mark all as read" for DTR requests and payslip requests was routing into
  the single-item update handler (`PUT /:id` was registered before
  `PUT /read-all`), causing a 500 error instead of marking items read.

### Security
- `POST /api/features/suggest` accepted a client-supplied `emailTo`, letting
  anyone send arbitrary email through the app's SMTP credentials to any
  address. The recipient is now fixed server-side, inputs are validated, and
  the endpoint is rate-limited per IP.
- Removed the unauthenticated `/api/public/instructions` endpoint, which
  served the raw contents of `DEPLOYMENT-UAT.md` (internal env var names and
  service details) to anyone. The authenticated `/api/dev/deployment-notes`
  equivalent remains for developer use.

### Removed
- Unused `moment` dependency from the front-end (superseded by `dayjs`,
  which was already in use everywhere).
- Stray empty `-p` directory at the repo root.
- Dead, broken `utils/normalizeAttendance.js` (CommonJS syntax in an ESM
  package, unreferenced anywhere).
- Leftover commented-out debug logging in `employeeController.js` and
  `dtrWorkCalendarController.js`.

## [1.0.0] - 2026-07-09

Baseline release. This tag marks the first point at which the project adopts
semantic versioning and a changelog; it does not represent a single change,
but the accumulated feature set of the HR-PMS system to date, including:

- Employee records, salary, deductions, and document management.
- DTR (Daily Time Record) upload, processing, resolution, and reporting.
- Payroll computation.
- Real-time messaging and notifications (Socket.IO).
- Announcements, training records, work-from-home and suspension tracking.
- Public request portals (DTR requests, payslip requests) with email
  confirmation.
- Role/permission-based access control and a developer/demo mode.
- VPS deployment via Nginx + PM2.

[Unreleased]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.7.2...HEAD
[1.7.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.7...v1.7.0
[1.6.7]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.6...v1.6.7
[1.6.6]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.5...v1.6.6
[1.6.5]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.4...v1.6.5
[1.6.4]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.3...v1.6.4
[1.6.3]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.2...v1.6.3
[1.6.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/6130b02...v1.6.0
[1.5.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.5.0...6130b02
[1.5.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.1.3...v1.2.0
[1.1.3]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/releases/tag/v1.0.0
