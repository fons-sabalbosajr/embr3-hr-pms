# Documentation

## Which deployment guide do I want?

The three deployment documents describe **three different environments**. Picking
the wrong one is easy — they have similar names and only one describes the live
system — so start here.

| If you are… | Read | Environment |
|---|---|---|
| Releasing the already-updated app | **[APP-UPDATE-RELEASE.md](APP-UPDATE-RELEASE.md)** | One local command → GitHub Actions → Hostinger VPS |
| Updating the **live system** manually | [UPDATE-GUIDE.md](UPDATE-GUIDE.md) | Hostinger VPS · `embr3-onlinesystems.cloud` |
| Setting up that VPS **from scratch** | [DEPLOYMENT-VPS.md](DEPLOYMENT-VPS.md) | Hostinger VPS · Ubuntu 24.04, Nginx + PM2 |
| Setting up or debugging **automatic deploys** | [CI-CD.md](CI-CD.md) | GitHub Actions → the same VPS |
| Working on the **Render UAT** site | [DEPLOYMENT-UAT.md](DEPLOYMENT-UAT.md) | Render.com · `*.onrender.com` |
| Wanting a generic pre-release checklist | [DEPLOYMENT-PRODUCTION.md](DEPLOYMENT-PRODUCTION.md) | Any VPS |

> **Day to day, use `APP-UPDATE-RELEASE.md`.** It is the new release approach:
> finish the app update, commit it, then run one command from VS Code.
> `UPDATE-GUIDE.md` remains the detailed manual/VPS operations guide.
>
> `DEPLOYMENT-UAT.md` is **not** about the VPS despite covering "UAT" — it
> describes a separate Render deployment.

## Service setup

| Guide | Covers |
|---|---|
| [GOOGLE-DRIVE-SETUP.md](GOOGLE-DRIVE-SETUP.md) | Storing uploads in Google Drive: OAuth client, consent, refresh token, folder routing, troubleshooting |
| [VERA-SETUP.md](VERA-SETUP.md) | The VERA assistant: how DTRMS connects to the central VERA platform, its keys and troubleshooting |

## Elsewhere in the repo

| File | Purpose |
|---|---|
| [`../README.md`](../README.md) | Project overview and structure |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Release history |
| [`../PRIVACY.md`](../PRIVACY.md) | Privacy policy — mirrors the page served at `/hrpms/privacy` |
| [`../server/README.md`](../server/README.md) | API: routes, models, environment |
| [`../front-end/README.md`](../front-end/README.md) | Front-end: structure and build |

## Keeping things in step

- `PRIVACY.md` and `front-end/src/pages/Privacy/PrivacyPolicy.jsx` are the same
  text in two places. Edit both, or the published policy and the repository copy
  will disagree.
- `feature/` holds the source documents the code is written against —
  `DTR_Form_48.docx` (CS Form 48 geometry), `payroll computation.xlsx` (payroll
  rules) and `attendance.jpg` (dashboard design). Code comments cite them by
  path, so they stay in the repository. Generated output, sample payroll
  workbooks and screenshots do **not** — they are ignored, because they contain
  real employee data.
