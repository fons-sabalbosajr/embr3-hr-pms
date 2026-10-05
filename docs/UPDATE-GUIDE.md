# VPS Update & Deployment Guide

> How to push updates from your local VS Code to the live VPS server.

---

## Server Quick Reference

| Item            | Value                                             |
| --------------- | ------------------------------------------------- |
| SSH             | `ssh root@72.61.125.232`                          |
| App Directory   | `/var/www/embr3-hr-pms`                           |
| Branch          | `main` (production; `UAT` is merged into it)      |
| Releases        | git tags `vMAJOR.MINOR.PATCH` on `main`           |
| PM2 Process     | `embr3-hr-api`                                    |
| Live URL        | `https://embr3-onlinesystems.cloud/hrpms/`        |
| API URL         | `https://embr3-onlinesystems.cloud/api`           |

The running version is shown at the foot of the sidebar (hover it for the
build commit and time). A trailing `+` on the commit means the server built
from a working tree with uncommitted changes — fix that before trusting it.

---

## Versioning

Versions follow [Semantic Versioning](https://semver.org/) and are recorded in
three places that must agree: `CHANGELOG.md`, the `version` in
`server/`, `front-end/` and `landing/` `package.json`, and an annotated
git tag.

| Change                                      | Bump  | Example        |
| ------------------------------------------- | ----- | -------------- |
| Bug fixes only                              | PATCH | 1.1.0 → 1.1.1  |
| New features, backwards compatible          | MINOR | 1.1.0 → 1.2.0  |
| Breaking change (data migration, removed API) | MAJOR | 1.1.0 → 2.0.0 |

---

## Standard Update Workflow

For the new normal path, use the one-command release guide:
[APP-UPDATE-RELEASE.md](APP-UPDATE-RELEASE.md).

The detailed manual workflow remains below for troubleshooting, emergency
deploys and cases where you need to understand each step.

### Step 1 — Work on UAT, then merge into main (local, VS Code)

```bash
git checkout UAT
git add <files>
git commit -m "fix(payroll): describe the change"
git push origin UAT

# after testing on UAT
git checkout main
git merge --ff-only UAT        # or: git merge --no-ff UAT
```

### Step 2 — Cut a release (local)

Preferred:

```powershell
.\scripts\release.ps1 -Version 1.1.1 -Summary "Short release summary"
```

Manual equivalent:

```bash
V=1.1.1                                   # pick the next version (table above)

# 1. Move the "Unreleased" notes in CHANGELOG.md under "## [$V] - <date>"
#    and add the compare link at the bottom.
# 2. Bump every package.json (and its lockfile) to the same version:
for d in server front-end landing; do (cd $d && npm version $V --no-git-tag-version); done
# 3. Update "Version X" and "Last updated" in README.md.

git add CHANGELOG.md README.md */package.json */package-lock.json
git commit -m "release: version $V"
git tag -a v$V -m "Release $V — one-line summary"
git push origin main --follow-tags

# keep UAT level with main
git checkout UAT && git merge --ff-only main && git push origin UAT
```

### Step 3 — Deploy on the VPS

**Automatic.** The `git push origin main --follow-tags` in Step 2 starts
**GitHub → Actions → Deploy**, which runs the tests and then `deploy.sh` on
the VPS. Watch it there; green means the release is live. See
[CI-CD.md](CI-CD.md) for the one-time setup and what a red run means.

To deploy by hand instead (before CI/CD is set up, or if GitHub is down):

```bash
ssh root@72.61.125.232
cd /var/www/embr3-hr-pms
git status -sb                  # must be clean and on main (see below if not)
bash deploy.sh
git describe --tags             # should print the new tag, e.g. v1.1.2
```

`deploy.sh` backs up `server/uploads` to `~/uploads-<timestamp>.tgz` (keeping
the last five), pulls `main`, restores any upload the pull removed, then
re-runs its own freshly pulled copy to install, build, restart PM2, check the
HR-PMS nginx blocks and reload nginx. If it warns that the nginx blocks
differ, see section E below.

If `git status` shows local changes or another branch, see *Fixing the VPS
checkout* below before deploying.

---

## What Changed? (manual alternative to deploy.sh)

These skip `deploy.sh`'s uploads backup, so take one first in every case:
`tar czf ~/uploads-$(date +%Y%m%d-%H%M%S).tgz -C server uploads`.

### A. Server code only (controllers, routes, models, middleware, utils)

```bash
cd /var/www/embr3-hr-pms
git pull --ff-only origin main
cd server && npm ci --omit=dev && cd ..
pm2 restart embr3-hr-api
pm2 logs embr3-hr-api --lines 10 --nostream
```

### B. Front-end code only (components, pages, styles, hooks)

```bash
cd /var/www/embr3-hr-pms
git pull --ff-only origin main
cd front-end && npm ci && npm run build && cd ..
```

> No PM2 restart needed — Nginx serves the static `dist/` folder directly.

### C. Server environment variable changes (.env)

```bash
cd /var/www/embr3-hr-pms/server
nano .env                         # edit the variable
pm2 restart embr3-hr-api
```

### D. Front-end environment variable changes

```bash
cd /var/www/embr3-hr-pms/front-end
nano .env.production.local        # production build reads this, not .env
npm run build                     # MUST rebuild — Vite bakes env vars at build time
```

### E. Nginx configuration changes

The site file is one server block shared with OCSM, AQM, ESWMP, IIS and WQMS —
**never copy a file over it.** Edit HR-PMS blocks in
`nginx/hrpms-locations.conf`, release, deploy, then:

```bash
sudo python3 /var/www/embr3-hr-pms/nginx/apply-hrpms-nginx.py --dry-run   # review
sudo python3 /var/www/embr3-hr-pms/nginx/apply-hrpms-nginx.py             # backup, apply, nginx -t, reload
```

`deploy.sh` warns when the live HR-PMS blocks differ from the repository.
Backups go to `/root/nginx-backups/` (never inside `sites-enabled/`, where
nginx would load them as extra sites).

### Fixing the VPS checkout

```bash
cd /var/www/embr3-hr-pms
git status -sb
git fetch origin --tags

# On UAT (older setup)? Switch to main — they are merged, so nothing is lost:
git checkout main

# Local commits or edits you do NOT need? Keep a backup branch, then match GitHub:
git branch backup/vps-$(date +%Y%m%d-%H%M)
git stash push -u -m "vps local changes $(date +%F)"   # only if status shows edits
git reset --hard origin/main
```

---

## Verify After Deploy

```bash
# Check PM2 is running
pm2 status

# Check API health
curl -sf http://localhost:5000/healthz

# Check site loads via Nginx
curl -sI https://embr3-onlinesystems.cloud/hrpms/ | head -5

# Which release is deployed
git -C /var/www/embr3-hr-pms describe --tags

# Check recent logs for errors
pm2 logs embr3-hr-api --lines 20 --nostream
```

---

## Monitoring Commands

| Action                    | Command                                              |
| ------------------------- | ---------------------------------------------------- |
| PM2 process status        | `pm2 status`                                         |
| Live API logs             | `pm2 logs embr3-hr-api`                              |
| Last 50 log lines         | `pm2 logs embr3-hr-api --lines 50 --nostream`        |
| PM2 resource monitor      | `pm2 monit`                                          |
| Nginx status              | `systemctl status nginx`                             |
| Nginx error log           | `tail -50 /var/log/nginx/error.log`                  |
| Nginx access log          | `tail -50 /var/log/nginx/access.log`                 |
| Health-check log          | `cat /var/log/embr3-health.log`                      |
| Fail2Ban status           | `fail2ban-client status`                             |
| Fail2Ban SSH bans         | `fail2ban-client status sshd`                        |
| SSL certificate expiry    | `certbot certificates`                               |
| SSL dry-run renewal       | `certbot renew --dry-run`                            |
| Disk usage                | `df -h`                                              |
| System resources          | `htop`                                               |
| Check open ports          | `ufw status verbose`                                 |

---

## Rollback a Bad Deploy

Every release is a tag, so roll back to the previous one:

```bash
cd /var/www/embr3-hr-pms
git tag --sort=-v:refname | head -5   # recent releases
git checkout v1.1.0                   # the last good release (detached HEAD)

cd server && npm ci --omit=dev && cd ..
cd front-end && npm ci && npm run build && cd ..
pm2 restart embr3-hr-api
```

The next `bash deploy.sh` checks `main` out again, so ship the fix as a new
PATCH release rather than editing files on the server.

---

## Troubleshooting

| Symptom                          | Fix                                                                |
| -------------------------------- | ------------------------------------------------------------------ |
| `502 Bad Gateway`                | API not running → `pm2 status` then `pm2 restart embr3-hr-api`    |
| CORS error in browser            | Check `CLIENT_ORIGIN` in `server/.env` matches browser URL origin  |
| Socket.IO not connecting         | Check Nginx `/socket.io/` block has WebSocket upgrade headers      |
| Avatars not loading              | Check `/var/www/embr3-hr-pms/server/uploads/` exists               |
| Front-end shows blank page       | `cd front-end && npm run build` — check for build errors           |
| `EADDRINUSE :5000`               | `lsof -i :5000` and kill the stale process                        |
| Node not found after reboot      | `source ~/.nvm/nvm.sh` or add it to `~/.bashrc`                   |
| PM2 not starting on boot         | `pm2 startup systemd` then `pm2 save`                             |
| Email not sending                | Check `EMAIL_PORT` + `EMAIL_SECURE` pairing (465/true or 587/false)|
| Build error `%BASE_URL%`         | Don't use `%BASE_URL%` in index.html — Vite base handles it       |

---

## Key File Locations on VPS

| File                       | VPS Path                                                  |
| -------------------------- | --------------------------------------------------------- |
| Server code                | `/var/www/embr3-hr-pms/server/`                           |
| Server .env                | `/var/www/embr3-hr-pms/server/.env`                       |
| Front-end source           | `/var/www/embr3-hr-pms/front-end/src/`                    |
| Front-end secrets          | `/var/www/embr3-hr-pms/front-end/.env.production.local`   |
| Built front-end (dist)     | `/var/www/embr3-hr-pms/front-end/dist/`                   |
| Uploaded files             | `/var/www/embr3-hr-pms/server/uploads/`                   |
| PM2 ecosystem config       | `/var/www/embr3-hr-pms/ecosystem.config.cjs`              |
| Nginx site config          | `/etc/nginx/sites-available/embr3-hr-pms`                 |
| Nginx security headers     | `/etc/nginx/conf.d/security-headers.conf`                 |
| SSL certificates           | `/etc/letsencrypt/live/embr3-onlinesystems.cloud/`        |
| Fail2Ban config            | `/etc/fail2ban/jail.local`                                |
| Health-check script        | `/usr/local/bin/health-check.sh`                          |
| Health-check log           | `/var/log/embr3-health.log`                               |

---

## Security Stack Summary

| Layer            | Protection                                  |
| ---------------- | ------------------------------------------- |
| Firewall         | UFW — ports 22, 80, 443 only                |
| SSH              | Key-only auth, max 3 retries, no X11        |
| Brute-force      | Fail2Ban on SSH + Nginx                     |
| OS Patches       | Unattended security upgrades                |
| HTTP Headers     | HSTS, X-Frame, XSS, Referrer, Permissions   |
| Rate Limiting    | 10 req/s per IP on `/api/`                  |
| SSL              | Let's Encrypt with auto-renewal             |
| Log Rotation     | PM2 logrotate (10MB, 7 days, compressed)    |
| Health Check     | Cron every 5 min, auto-restarts if down     |

---

| Front-end base path  | `VITE_BASE_PATH=/hrpms/` (set in the tracked `front-end/.env.production`) |
