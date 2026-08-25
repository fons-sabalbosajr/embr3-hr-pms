# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (MAJOR.MINOR.PATCH).

## [Unreleased]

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

[Unreleased]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/fons-sabalbosajr/embr3-hr-pms/releases/tag/v1.0.0
