# EMBR3 DTRMS (Daily Time Records Management System)

> Daily Time Record Management System with Payroll, Employee Management, and Messaging

**Version 1.6.7** — see [CHANGELOG.md](CHANGELOG.md) for release history.

## Overview

A full-stack web application for managing HR operations including employee records, daily time records (DTR), payslip generation, announcements, real-time messaging, and administrative settings.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Front-End | React 18, Vite 7, Ant Design 5, React Router 7 |
| Landing | React 19, Vite 7 |
| Back-End | Node.js 20, Express 5 |
| Database | MongoDB (Mongoose ODM) |
| Real-Time | Socket.IO |
| Auth | JWT + bcrypt |
| Email | Nodemailer (SMTP) |
| Process Mgmt | PM2 |
| Web Server | Nginx (reverse proxy) |

## Project Structure

```
embr3-hr-pms/
├── server/              ← Node.js API (Express)
├── front-end/           ← React SPA (Vite)
├── landing/             ← Public landing page (Vite)
├── nginx/               ← Nginx config template
├── agents/              ← AI agent prompts (dev tooling)
├── ecosystem.config.cjs ← PM2 process config
├── render.yaml          ← Render.com blueprint (UAT)
├── CHANGELOG.md         ← Release history
├── docs/                ← deployment & setup guides (start at docs/README.md)
```

## Key Features

- **Employee Management** — General info, documents, salary, trainings
- **DTR Processing** — Biometric log import, work calendar, leave/overtime requests
- **Payslip Generation** — PDF generation for regular & contract staff, email delivery
- **Real-Time Messaging** — 1:1 and group chats, @mentions, confidential/urgent flags, E2E encryption (AES-256-GCM)
- **Announcements** — Company-wide announcements with scheduling
- **Admin Settings** — User access/roles, deduction types, backup/restore, system maintenance
- **Security** — Encrypted client storage, JWT auth, CORS allowlist, Helmet, per-IP throttling on public submission endpoints

The admin sign-in page is served at `/admin`. Public request portals
(`/requests`, `/dtr-employee-request`, `/payslip`) require no sign-in.

## Quick Start (Local Development)

### Prerequisites

- Node.js 20+
- MongoDB (local or Atlas)
- Git

### 1. Clone

```bash
git clone https://github.com/<your-org>/embr3-hr-pms.git
cd embr3-hr-pms
```

### 2. Server

```bash
cd server
npm install
cp .env.example .env    # Edit with your values
npm run dev             # Starts on http://localhost:5000
```

### 3. Front-End

```bash
cd front-end
npm install
cp .env.example .env    # Set VITE_API_URL=http://localhost:5000/api
npm run dev             # Starts on http://localhost:5175
```

### 4. Landing Page (optional)

```bash
cd landing
npm install
npm run dev
```

## Deployment

| Target | Guide |
|--------|-------|
| **Hostinger VPS** (Production) | [docs/DEPLOYMENT-VPS.md](docs/DEPLOYMENT-VPS.md) |
| **Render.com** (UAT) | [docs/DEPLOYMENT-UAT.md](docs/DEPLOYMENT-UAT.md) |

## Environment Variables

See the `.env.example` files in each sub-project:

- [server/.env.example](server/.env.example) — API config, DB, auth, email, storage
- [front-end/.env.example](front-end/.env.example) — API URL, encryption secrets

## Documentation

- [CHANGELOG.md](CHANGELOG.md) — Release history and versioning
- [Server README](server/README.md) — API endpoints, storage, email, avatar flow
- [Front-End README](front-end/README.md) — Components, secure storage, conventions
- [Landing README](landing/README.md) — Public landing page
- [docs/APP-UPDATE-RELEASE.md](docs/APP-UPDATE-RELEASE.md) — One-command release workflow
- [docs/UPDATE-GUIDE.md](docs/UPDATE-GUIDE.md) — Day-to-day VPS update workflow
- [docs/DEPLOYMENT-PRODUCTION.md](docs/DEPLOYMENT-PRODUCTION.md) — Generic production checklist

## Secrets and Credentials

No credentials are stored in this repository. Google service-account and OAuth
client JSON files belong in `server/config/` and are ignored by git
(`server/.gitignore`); alternatively supply them through the
`GOOGLE_SERVICE_ACCOUNT_KEY` / `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` environment
variables. Runtime artifacts under `server/uploads/backups/` are ignored too —
they may contain employee data and must not be committed.

`front-end/.env.production` is committed and therefore holds placeholders only.
Override `VITE_ENCRYPT_SECRET` and `VITE_KEY_SALT` per server via a local,
untracked `front-end/.env.production.local` before building.

## License

Proprietary — EMB Region III

---

*Last updated: 2026-10-22 — v1.3.1*
