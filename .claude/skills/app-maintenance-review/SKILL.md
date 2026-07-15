---
name: app-maintenance-review
description: Full app health check and improvement pass — connections/CRUD, data optimization, UI trends, user traffic, Cloudflare status, backend cleanup, and versioning. Use when the user says "run my app checkup", "do the routine", "check the app", "let's do the maintenance pass", or opens a project and asks for a general health/status review.
---

# App Maintenance & Improvement Routine

Run this as a structured pass over the currently open project. Work through each
section in order. For each section: report findings first, then propose fixes,
then apply only the ones the user confirms (unless they've said "auto-fix
everything" up front).

## 0. Context gathering (do this first, silently)
- Identify the app: framework, language, package manager, entry point.
- Identify the backend: API layer, database, ORM.
- Check for a `CLAUDE.md`, `README.md`, or `.env.example` for project-specific
  conventions before assuming anything.
- Check if Cloudflare is used (wrangler.toml, CF env vars, DNS references) so
  step 5 knows whether it applies to this project.

## 1. Connections & CRUD health
- Trace CRUD operations (Create/Read/Update/Delete) through the codebase:
  API routes/controllers → service/business logic → data layer.
- Look specifically for:
  - N+1 queries, missing indexes, unbatched loops calling the DB/API.
  - Missing or overly broad error handling around network/DB calls.
  - Loading states: are they present for every async fetch/update, or do some
    UI paths silently hang or double-fire?
  - Optimistic updates vs. actual server confirmation mismatches.
- Report as a table: `Operation | File | Issue | Suggested Fix`.

## 2. UI component review vs. current design trends
- List the core reusable components (buttons, forms, cards, nav, modals).
- For each, note: does it match current UI conventions (spacing, motion,
  contrast, empty/loading/error states, responsive behavior)?
- **This step needs current information, not just training knowledge** — if
  it's been a while, use web search for "current [framework] UI design trends
  [current year]" or similar before making recommendations, since visual
  trends shift faster than a model's training cutoff.
- Flag components that are functional but visually/UX-dated, and propose
  specific, incremental changes (not a full redesign) unless asked otherwise.

## 3. User data traffic check
- Identify where traffic/usage is measured (analytics SDK, server logs,
  Cloudflare Analytics, APM tool).
- Summarize: request volume patterns, peak times, error rate trends, any
  endpoints with unusually high latency or failure rate.
- If no traffic monitoring exists, say so explicitly and suggest a lightweight
  option rather than assuming data is available.

## 4. Cloudflare status check
- If this project uses Cloudflare, check (via dashboard/API/CLI as available):
  - Security: WAF rules, firewall events, any active threats/blocks.
  - Traffic: request volume, cache hit ratio, bandwidth trends.
  - Cache: recommend or perform a purge if stale content is suspected
    (confirm before purging — this affects live traffic).
  - Any other relevant Cloudflare functions in active use (Workers, Page
    Rules, Access, Rate Limiting).
- If Cloudflare isn't configured for this project, skip this section and say so.

## 5. Backend cleanup
- Identify dead code: unused functions, commented-out blocks, unreferenced
  files, deprecated endpoints still deployed.
- Identify duplicated logic that could be consolidated.
- Flag (don't silently remove) anything that's ambiguous — e.g., code that
  looks unused but might be called dynamically or by an external integration.
- Propose a cleanup diff; apply only after confirmation for anything touching
  shared/critical modules.

## 6. Continuous improvement & versioning
This is the step to actively help plan, not just execute:
- Review recent changes/commits to understand what's shipped since the last pass.
- Ask the user (or infer from CHANGELOG/commits) what new features are planned
  or in progress.
- Recommend a version bump following semver (MAJOR.MINOR.PATCH) based on the
  actual nature of changes since the last tag — breaking changes vs. new
  features vs. fixes.
- Draft changelog entries in plain language.
- If there's no versioning system in place yet, propose a simple one
  (e.g., semver + CHANGELOG.md + git tags) rather than assuming one exists.

## Output format
End each full run with a short summary table:

| Area | Status | Key Issues Found | Action Taken / Recommended |
|---|---|---|---|
| CRUD/Connections | | | |
| UI Components | | | |
| Traffic | | | |
| Cloudflare | | | |
| Backend Cleanup | | | |
| Versioning | | | |

Don't apply destructive or production-affecting changes (deploys, cache
purges, deletions) without explicit confirmation, even if earlier steps in
the same run were pre-approved.
