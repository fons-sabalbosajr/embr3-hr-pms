# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (MAJOR.MINOR.PATCH).

## [Unreleased]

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

[Unreleased]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.3...HEAD
[1.0.3]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/releases/tag/v1.0.0
