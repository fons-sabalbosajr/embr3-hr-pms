---
name: backend-health-check
description: DTRMS backend and API health validation — CRUD correctness, API/data-loading bottlenecks, email flow, media upload handling, and general backend issues (unhandled errors, auth gaps, blocking ops). Use when the user says "check backend health", "audit the API", "check for slow endpoints", "check email sending", "check file uploads", or wants a targeted backend diagnostic (not a full app checkup — see app-maintenance-review for that).
---

# DTRMS Backend Health Check

Targeted diagnostic pass over `server/` (routes → controllers → models). Only
inspect files relevant to the section being checked — do not scan the whole
repo. Report findings before fixing anything.

## Scope discipline
- Read only the routes/controllers/middleware/models tied to the area under
  review (e.g. payroll, DTR, biometrics, email, uploads, auth).
- Do not modify working CRUD logic. Do not speculative-optimize.
- Fix CRITICAL/HIGH only when the fix is small, localized, and clearly safe.
  Report MEDIUM/LOW instead of fixing, unless they break functionality now.

## A. CRUD health
For each endpoint touched, verify:
- Create/Read/Update/Delete all actually persist/retrieve as expected.
- Validation errors return a proper 4xx with the app's existing error shape
  (check `res.status(...).json({ success, message })` patterns already in use).
- Failed operations don't silently succeed (missing `await`, unchecked
  `.catch()`, swallowed exceptions).

## B. API & data-loading health
Look for evidence-based issues, not speculation:
- Queries inside loops (N+1), missing `.lean()` on read-heavy queries,
  missing indexes for filters used in `find`/`aggregate`.
- Endpoints returning unbounded result sets (no `.limit()`/pagination).
- Duplicate/redundant queries fetching the same data twice in one request.
- Missing query filters causing full-collection scans.
- Expensive aggregation pipelines with no `$match` early stage.
- Frontend polling (`setInterval`, repeated `useEffect` fetches) hitting the
  same endpoint excessively.

## C. Email health
Inspect the mail transport/service module and its callers:
- Transport config is read from env vars, never hardcoded — do not print or
  log SMTP credentials, API keys, or passwords in findings.
- Every send call is `await`ed or has a `.catch()`; unhandled promise
  rejections around email sends are a HIGH finding.
- Check for duplicate-send risk (e.g. a retry loop or double-trigger from a
  route handler and a hook/observer both firing).
- Email failures should not block or crash the main request/response cycle
  unless that's the deliberate design.

## D. Media/file upload health
Inspect the relevant multer/upload middleware and controller:
- File type and size limits are enforced server-side, not just client-side.
- Filenames are sanitized/generated safely (no path traversal, no raw
  user-supplied filename written to disk).
- Failed uploads clean up any partial/temp file instead of leaking disk space.
- Storage path or external storage (e.g. cloud bucket) integration handles
  write failures with a proper error response.

## E. General backend issues
- Unhandled exceptions in async route handlers (missing try/catch or an
  error-handling wrapper).
- Auth/permission gaps: routes that touch sensitive data without
  `verifyToken`/`requirePermissions`/equivalent already used elsewhere in
  `server/middleware/`.
- Blocking synchronous work (heavy loops, sync file I/O) on the request path.
- Broken middleware ordering (e.g. body-parser after the route that needs it).

## Output format
Report every finding as:

```
[SEVERITY] Location: file:line
Problem: ...
Evidence: <code excerpt or reasoning>
Impact: ...
Minimal fix: ...
```

Group by CRITICAL / HIGH / MEDIUM / LOW. End with a one-line summary of what
was fixed vs. what's reported-only, and why.
