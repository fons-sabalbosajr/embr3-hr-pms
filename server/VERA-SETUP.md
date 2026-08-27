# VERA — Setup

VERA (Virtual Environmental Response Assistant) is the in-app assistant. It answers
questions about **how to use the DTRMS** — where a page is, how payroll is
computed, why a day was deducted — grounded in a built-in knowledge base.

It works in two modes:

| Mode | Requires | Behaviour |
|---|---|---|
| **Help library** (default) | nothing | Answers with the best-matching knowledge article. No API key, no network call, no cost. |
| **Model-phrased** | API key + `VERA_ENABLED=true` | The same knowledge, phrased conversationally, with follow-ups, symptom reasoning and page-aware guidance. |

VERA is **available out of the box** in help-library mode. Nothing is sent to a
third party and nothing is spent until you add a key *and* set the master switch.

---

## 1. Add the keys to `server/.env`

```dotenv
# ── VERA assistant ───────────────────────────────────────────────────────────
# Master switch. VERA cannot make a model call unless this is exactly "true",
# whatever the in-app toggle says. This is the spend gate.
VERA_ENABLED=true

# Provider key. Only ONE is needed — whichever provider is selected in
# Settings › Administrator › VERA Assistant.
ANTHROPIC_API_KEY=sk-ant-...
# GEMINI_API_KEY=...

# ── Optional ─────────────────────────────────────────────────────────────────
# Model. Leave unset to use the built-in default per provider.
ANTHROPIC_MODEL=claude-sonnet-5
# GEMINI_MODEL=gemini-2.0-flash

VERA_MAX_TOKENS=1024        # cap on reply length
VERA_TEMPERATURE=0.2        # lower = more consistent
VERA_TIMEOUT_MS=30000       # per-request timeout
VERA_USER_DAILY_LIMIT=100   # messages per user per day (0 = unlimited)
VERA_MAX_HISTORY=8          # conversation turns kept for context

# Public employee request portal (only used if you enable it in Settings)
VERA_PUBLIC_RATE_MAX=8      # messages per minute per IP
VERA_PUBLIC_DAILY_MAX=60    # messages per day per IP
```

Restart the server after editing `.env`.

## 2. Verify in the app

**Settings › Administrator › VERA Assistant**:

1. The status panel should show **Master switch: `VERA_ENABLED=true`** and
   **API key: configured via the server environment**.
2. Press **Test connection** — a low-token round-trip that reports the provider,
   the model and the latency.
3. The header tag should read **Operational**.

HR users then get a floating **VERA** button in the bottom-right corner.

---

## Why the key is not editable in the UI

VERA reads the key **only** from the server environment. There is deliberately no
database fallback and no field to paste one into — the API refuses a key
submitted through it rather than silently ignoring it.

Consequences, all intentional:

- The key cannot be read back through any endpoint.
- It never reaches the browser.
- It is not copied out with a database backup or a settings export.
- Rotating it is a `.env` change plus a restart, with no data migration.

`GET /api/vera/config` reports only *whether* a key was found and the **name** of
the variable expected — never the value or any fragment of it. This is covered by
tests that assert the key string never appears in any response.

---

## What reaches the model

Only three things:

1. The question the user typed (sanitized, capped at 1000 characters).
2. The recent conversation (capped at 8 turns).
3. The **name** of the page the user is on — e.g. `"payroll-management"` — and
   only when *Send the current page name* is on.

Never sent: any employee record, salary, time record or payroll figure; any
environment value; any internal identifier. VERA cannot read the database at all
— it has no data access, which is why it is instructed to explain what things
mean and where to look rather than quoting figures.

---

## Computation help

VERA can work a payroll figure out from numbers an HR user types in the chat:

> *monthly rate 24,304, 17 working days, 51 late minutes — how much is the deduction?*

It answers with the daily / hourly / per-minute rates, each deduction, the tax
and the net pay, plus the one-line formula behind each and a note of anything it
had to assume.

**The model never does the arithmetic.** Language models are unreliable at it and
this is money. [`veraCalculator.js`](utils/veraCalculator.js) derives every figure
using the payroll engine's own rate ladder (`resolveCutoffBasis` — the same
function a payroll run uses), hands the model a block of already-computed
numbers, and instructs it to explain them and never to recalculate. With no model
configured the same figures are rendered directly, so the calculator works either
way.

`veraCalculator.test.js` asserts the calculator and the payroll engine produce
**identical** figures for identical inputs, across five salary/late scenarios and
an absence case. If the payroll pipeline changes and the calculator drifts, that
test fails rather than VERA quietly quoting a stale formula.

It triggers only when the message shows an arithmetic intent **and** supplies a
monthly rate — so *"how are late deductions computed?"* still gets the article
that explains the rule, not a calculator with nothing to work from. Anything the
user omits is filled from Settings › Payroll & Timekeeping and stated as an
assumption. The calculator is staff-only; the portal blocks payroll topics
entirely.

VERA still has **no data access** — every figure is one the user typed. It never
looks an employee up, and it says so: the saved payroll record remains the record
of truth.

---

## Who gets told what

Four tiers. `public` is not "HR minus a bit" — it is a separate, deliberately
tiny corpus, because the portal visitor is unauthenticated and unidentified.

| Tier | Where | Knowledge | Never gets |
|---|---|---|---|
| **public** | Employee request portal (`/requests`, `/payslip`, `/dtr-employee-request`) **and the sign-in page** (`/admin`) | How to request a payslip or DTR, what the form needs, why a month is unavailable, who to contact — plus, on the sign-in page: how to register, email verification, what pending approval means, resetting a forgotten password | Any lookup about a person or record; **whether an account or username exists**; payroll rules, deductions, biometrics, settings, permissions; anything internal |
| **hr_user** | Signed-in staff | Operating the system: DTR, Flash Fill, payroll, holidays, deductions, overrides, reports | Configuration articles; internal construction (schema, endpoints, source, deployment); secrets |
| **admin** | `canAccessSettings` / admin | + configuration: settings map, working days, day-marker treatment, override policy, audit, deduction types | Internal construction; secrets |
| **developer** | `userType: "developer"` | **Maximised** — + architecture, the authoritative payroll path, how VERA itself is wired, APIs, diagnostics | Actual secret **values** — still blocked |

Two things hold for **every** tier, including developers:

- Actual credentials, keys, tokens, `.env` values, connection strings and the
  internal prompt are refused outright.
- VERA has no database access at all, so it can never quote an employee record,
  a salary or a payroll figure — for anyone.

### The public surfaces

Off by default. Enable with the single switch in **Settings › Administrator ›
VERA Assistant › Public Pages**. It covers **both** unauthenticated surfaces —
the employee request portal and the sign-in page — because they share one
knowledge base and one guard set. Enabling it is a conscious decision.

The sign-in page and the portal differ only in the opening greeting and the
starter chips, chosen from the page key the client sends (`signin` vs the portal
pages). Widening the corpus per page was deliberately avoided: one boundary to
keep correct is safer than two.

On those surfaces the server refuses, before a model is ever reached:

- **Record lookups** — "what is my salary", "how many absences do I have", "is
  my request approved", "check if x@y.com is registered". Refused
  deterministically, not left to the model: on the source system the refusal was
  found to be provider-dependent, and with the provider unreachable the fallback
  answered with the nearest help article instead.
- **Account probes** — "does the account jdelacruz exist", "is there an account
  for Juan Dela Cruz", "list the usernames", "who has an account". On a sign-in
  page, confirming which usernames are real is the account-enumeration step of a
  credential-stuffing attack, and a "no such account" is still a leak. This has
  its own guard because the record-lookup guard requires a first-person or
  possessive reference, which an account probe does not carry.
- **Internal topics** — payroll, deductions, tax, premium, overrides,
  biometrics, Flash Fill, settings, permissions, audit.
- **Pasted credentials** — answered locally with a warning; the text never
  reaches the model or any log.

VERA also never explains how to obtain access someone does not already have:
no way around administrator approval, no signing in as another person, and a
password reset link always goes to the address already registered on the
account.

It is rate limited by IP (per-minute and per-day) rather than per user, since
there is no user to attribute a quota to. A visitor's IP is **not** stored in the
log.

## Guards

Applied on the server, before anything could reach a vendor:

- **Secret topics** — refused for *every* role, including developers. Asking to
  be shown a key, token, `.env` value, connection string or the internal prompt
  is only ever a request for a secret value.
- **Ordinary account help still works** — "I forgot my password, how do I reset
  it?" is answered, not refused.
- **Developer topics** — server configuration, debug tooling and source
  structure are refused for non-developers.
- **Scope** — anything unrelated to the DTRMS is declined.
- **Role scoping** — HR users never receive administration or developer
  articles; admins never receive developer articles.
- **Rate limits** — a per-user daily cap plus a duplicate-submission guard,
  above the provider's own timeout.

## Activity log

**Settings › Administrator › VERA Assistant › Activity Log.**

Every message is counted for the daily limit and listed in the log, but the
**question and answer are never stored**. Each row holds metadata only: when,
which action, which role and page, which knowledge articles matched, whether the
AI model answered or a guard refused, character count, token cost and duration.
Portal rows are attributed to "Portal visitor" and carry no IP.

That is deliberate — an assistant log that captured message content would become
a second copy of whatever staff typed into it, sitting in the audit collection.
Tests assert the question text never appears in the audit entry or in the log
response.

Filterable by action, role, how the answer was produced, model use, date range,
and a search over user / page / matched article. Four actions are recorded:

| Action | Meaning |
|---|---|
| `vera:chat` | A signed-in staff message |
| `vera:public-chat` | A portal visitor message |
| `vera:test` | A connection test from the settings page |
| `vera:settings:updated` | A configuration change, with the fields that changed |

---

## Adding to the knowledge base

`server/utils/veraKnowledge.js`. Each entry:

```js
{
  id: "pay-something",              // unique, stable
  category: "Payroll",
  question: "How do I …?",
  answer: "Name the exact page, tab and button, in numbered steps.",
  keywords: ["words", "a real user", "would actually type"],
}
```

Two things matter most:

- **Keywords** are what retrieval scores against. Include the words HR actually
  uses, not only the words the UI uses — a missing keyword is the usual reason a
  perfectly answerable question comes back as "out of scope".
- **Answers must be specific.** VERA is instructed to name exact pages and
  steps, and it can only be as specific as the article.

Put content in the right tier — this is the access-control decision, not a
filing decision:

| Corpus | Served to |
|---|---|
| `PUBLIC_KNOWLEDGE_BASE` | Portal visitors. Nothing internal, nothing about a person. |
| `HR_KNOWLEDGE_BASE` | Every signed-in user, and inherited upward. |
| `ADMIN_KNOWLEDGE_BASE` | Admins and developers. Configuration. |
| `DEVELOPER_KNOWLEDGE_BASE` | Developers only. Architecture and internals. |

Never put a credential, a connection string or a real key in any of them — the
knowledge base is sent to a third-party model, and a test enforces this.

Two traps worth knowing about, both found by the tests:

- **Generic keywords leak scope.** A bare `"who"` on the contact article made
  "who won the basketball game" retrieve it at a confident score; `"how do i"` in
  the scope vocabulary made *every* "how do I…" question in-scope, including
  "how do I cook adobo". Keep keywords domain-bearing.
- **Broad internal terms refuse real questions.** `INTERNAL_TOPIC_TERMS` uses
  specific technical phrases ("database schema", "api endpoint") rather than
  single generic words, because "how is payroll computed" must still be answered
  for HR.

`server/tests/vera.test.js` covers retrieval quality; add a case there when you
add an article whose phrasing you want protected.
