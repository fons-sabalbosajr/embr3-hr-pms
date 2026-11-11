# Production Deployment — Hostinger KVM 2 VPS

> **Target**: Ubuntu 24.04 LTS on Hostinger KVM 2  
> **Domain**: `embr3-onlinesystems.cloud`  
> **Architecture**: Nginx reverse-proxy → Node.js API (PM2) + static front-end  

---

## Architecture Overview

```
embr3-onlinesystems.cloud (port 80/443)
    │
    ▼
  Nginx
    ├── /              → front-end static files  (/var/www/embr3-hr-pms/front-end/dist)
    ├── /api/*         → reverse proxy → Node.js  (127.0.0.1:5000)
    ├── /socket.io/*   → WebSocket proxy → Node.js (127.0.0.1:5000)
    └── /uploads/*     → reverse proxy → Node.js  (127.0.0.1:5000)
```

---

## Prerequisites

| Item | Details |
|------|---------|
| VPS | Hostinger KVM 2, Ubuntu 24.04 LTS |
| SSH | `ssh root@embr3-onlinesystems.cloud -p 22` |
| Domain | `embr3-onlinesystems.cloud` pointed to VPS IP (A record) |
| Database | MongoDB Atlas (or local MongoDB) |
| Node.js | v20 LTS (via nvm) |
| Process Manager | PM2 |
| Web Server | Nginx |

---

## Step 1 — Initial Server Setup

```bash
# SSH into VPS
ssh root@embr3-onlinesystems.cloud

# Update packages
apt update && apt upgrade -y

# Install essentials
apt install -y git curl wget build-essential nginx ufw
```

### Firewall (UFW)

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'    # ports 80 + 443
ufw --force enable
ufw status
```

---

## Step 2 — Install Node.js via nvm

```bash
# Install nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash

# Load nvm (or re-open terminal)
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

# Install Node 20 LTS
nvm install 20
nvm alias default 20
nvm use 20

# Verify
node -v   # v20.x.x
npm -v    # 10.x.x
```

---

## Step 3 — Install PM2

```bash
npm install -g pm2

# Enable PM2 to start on boot
pm2 startup systemd
# Copy and run the command it outputs
```

---

## Step 4 — Clone & Setup the App

```bash
# Create web root
mkdir -p /var/www
cd /var/www

# Clone the repository over SSH
# Generate an SSH key on the VPS first if needed:
# ssh-keygen -t ed25519 -C "vps-deploy"
# Press Enter to accept the default file path: /root/.ssh/id_ed25519
# Press Enter twice for no passphrase, or set one if you prefer.
# After the key is created, print the public key:
# cat ~/.ssh/id_ed25519.pub
# Then add that public key to GitHub as a deploy key or account SSH key.
git clone git@github.com:<your-org>/embr3-hr-pms.git
cd embr3-hr-pms

# Checkout production branch
git checkout main   # production branch
```

If you already cloned the repo over HTTPS, switch the remote before pulling updates:

```bash
cd /var/www/embr3-hr-pms
git remote set-url origin git@github.com:<your-org>/embr3-hr-pms.git
# If the SSH key does not exist yet, create it first:
# ssh-keygen -t ed25519 -C "vps-deploy"
# cat ~/.ssh/id_ed25519.pub
ssh -T git@github.com
git pull origin main
```

If you cannot use SSH, use a GitHub personal access token (PAT) instead of your password when prompted over HTTPS.

### 4a — Server (API)

```bash
cd /var/www/embr3-hr-pms/server

# Install production dependencies
npm ci --omit=dev

# Create .env from template
cp .env.example .env
nano .env   # Fill in all values (see Environment Variables section below)
```

### 4b — Front-End

```bash
cd /var/www/embr3-hr-pms/front-end

# Install dependencies
npm ci

# `npm run build` runs Vite in production mode, which loads
# .env.production (tracked in git — already has the correct VITE_API_URL
# and VITE_BASE_PATH for this VPS) and then .env.production.local on top
# of it (gitignored, highest precedence, create this per server). Editing
# plain .env has NO effect on `npm run build` — .env.production always
# wins for any key it sets. Only the encryption secrets are missing from
# the tracked file (they're placeholders on purpose); set the real ones here:
nano .env.production.local   # Set VITE_ENCRYPT_SECRET, VITE_KEY_SALT to real random values

# Build production static files
npm run build
```

### 4c — Create uploads directory

```bash
mkdir -p /var/www/embr3-hr-pms/server/uploads/avatars
chown -R root:root /var/www/embr3-hr-pms/server/uploads
```

---

## Step 5 — Configure Nginx

The domain's server block (`/etc/nginx/sites-enabled/embr3-hr-pms`) is shared
with the other EMB R3 apps on this VPS (OCSM, AQM, ESWMP, IIS, WQMS). **Never
copy a file over it.** Apply only the HR-PMS location blocks:

```bash
sudo python3 /var/www/embr3-hr-pms/nginx/apply-hrpms-nginx.py --dry-run   # review the diff
sudo python3 /var/www/embr3-hr-pms/nginx/apply-hrpms-nginx.py             # apply, nginx -t, reload
```

The script also installs `/etc/nginx/conf.d/cloudflare-realip.conf` so nginx
sees each visitor's real address behind Cloudflare, and unbans any Cloudflare
address the `nginx-limit-req` Fail2Ban jail had banned.

---

## Step 6 — Start API with PM2

```bash
cd /var/www/embr3-hr-pms

# Start using ecosystem config
pm2 start ecosystem.config.cjs

# Verify it's running
pm2 status
pm2 logs embr3-hr-api --lines 30

# Save PM2 process list (survives reboot)
pm2 save
```

---

## Step 7 — Verify Deployment

```bash
# Check API health
curl -s http://localhost:5000/api/dev/health | head

# Check via Nginx
curl -s http://embr3-onlinesystems.cloud/api/dev/health | head

# Check front-end
curl -s http://embr3-onlinesystems.cloud/ | head -5
```

Open in browser: `http://embr3-onlinesystems.cloud`

---

## Step 8 — SSL with Let's Encrypt (Optional, Recommended)

```bash
# Install Certbot
apt install -y certbot python3-certbot-nginx

# Obtain certificate (auto-configures Nginx)
certbot --nginx -d embr3-onlinesystems.cloud

# Auto-renewal is set up via systemd timer
certbot renew --dry-run
```

After SSL is active, update these values:

| File | Variable | New Value |
|------|----------|-----------|
| `server/.env` | `CLIENT_ORIGIN` | `https://embr3-onlinesystems.cloud` |
| `server/.env` | `FRONTEND_URL` | `https://embr3-onlinesystems.cloud` |
| `server/.env` | `SERVER_PUBLIC_URL` | `https://embr3-onlinesystems.cloud` (no `/api`) |
| `front-end/.env` | `VITE_API_URL` | `https://embr3-onlinesystems.cloud/api` |

Then rebuild front-end and restart API:

```bash
cd /var/www/embr3-hr-pms/front-end && npm run build
pm2 restart embr3-hr-api
```

---

## Environment Variables Reference

### Server (`server/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `5000` (Nginx proxies to this) |
| `MONGO_URI` | Yes | MongoDB connection string |
| `JWT_SECRET` | Yes | Random 64-char hex for JWT signing |
| `CLIENT_ORIGIN` | Yes | CORS / Socket.IO allowlist: front-end origin(s), comma-separated, no path |
| `FRONTEND_URL` | Recommended | The ONE URL email links use (reset, verify, messaging); defaults to the first `CLIENT_ORIGIN` |
| `CLIENT_BASE_PATH` | If subpath | `/hrpms` — appended to origin in email links |
| `STORAGE_PROVIDER` | Yes | `local` (VPS disk) or `drive` (Google Drive) |
| `AVATAR_UPLOAD_DIR` | If local | `/var/www/embr3-hr-pms/server/uploads` |
| `SERVER_PUBLIC_URL` | If local | `https://embr3-onlinesystems.cloud` — no `/api`; nginx serves `/uploads/` directly |
| `EMAIL_HOST` | For email | `smtp.gmail.com` |
| `EMAIL_PORT` | For email | `465` |
| `EMAIL_SECURE` | For email | `true` |
| `EMAIL_USER` | For email | Gmail address |
| `EMAIL_PASS` | For email | Gmail app password |
| `DISABLE_EMAIL` | Optional | `false` to enable email |

### Front-End (`front-end/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | Yes | `https://embr3-onlinesystems.cloud/api` |
| `VITE_ENCRYPT_SECRET` | Yes | Random 32+ char string for secure storage |
| `VITE_BASE_PATH` | Yes | `/hrpms` — Vite `base`; used by React Router `basename` |

---

## Routine Operations

### Deploy updates

Production runs the `main` branch; each release is a `vX.Y.Z` tag on it. See
[UPDATE-GUIDE.md](UPDATE-GUIDE.md) for cutting a release and the full steps.
Pushing the tag deploys automatically through GitHub Actions
([CI-CD.md](CI-CD.md)). By hand:

```bash
cd /var/www/embr3-hr-pms
bash deploy.sh          # backs up uploads, pulls main, builds, restarts, checks nginx
git describe --tags     # confirm the release
```

### View logs

```bash
pm2 logs embr3-hr-api            # Live tail
pm2 logs embr3-hr-api --lines 50 # Last 50 lines
journalctl -u nginx --no-pager -n 50  # Nginx logs
```

### Restart / Stop

```bash
pm2 restart embr3-hr-api
pm2 stop embr3-hr-api
pm2 start embr3-hr-api
systemctl restart nginx
```

### Monitor resources

```bash
pm2 monit                      # PM2 resource monitor
htop                           # System resources
df -h                          # Disk usage
```

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `502 Bad Gateway` | API not running. Check `pm2 status` and `pm2 logs`. |
| `CORS error` in browser | Verify `CLIENT_ORIGIN` in `server/.env` matches the browser URL exactly. |
| Socket.IO not connecting | Check Nginx `location /socket.io/` block has WebSocket upgrade headers. |
| Avatars not loading | Verify `AVATAR_UPLOAD_DIR` exists and check `location /uploads/` in Nginx. |
| Front-end shows blank page | Check `npm run build` succeeded. Verify Nginx `root` path and `try_files`. |
| `EADDRINUSE :5000` | Another process on port 5000. Run `lsof -i :5000` and kill it. |
| Node not found after reboot | nvm not loaded. Add to `~/.bashrc`: `source ~/.nvm/nvm.sh`. |
| PM2 not starting on boot | Re-run `pm2 startup systemd` and `pm2 save`. |
| `Invalid username or token` during `git pull` | The repo remote is using HTTPS. Switch `origin` to `git@github.com:<your-org>/embr3-hr-pms.git` and use an SSH key, or use a GitHub PAT instead of a password. |
| `Permission denied (publickey)` during `git pull` | The VPS SSH key is missing from GitHub, or `ssh-keygen` did not create the default key at `/root/.ssh/id_ed25519`. Create the key, add `/root/.ssh/id_ed25519.pub` to GitHub, then retry `ssh -T git@github.com`. |
| `Need to specify how to reconcile divergent branches` during `git pull` | The VPS branch has local commits that diverged from `origin/main`. Check `git status -sb` and `git log --oneline --graph --decorate --all -n 12`. If the VPS should exactly match GitHub, create a backup branch and reset to `origin/main`; otherwise use `git pull --rebase origin main` and resolve conflicts. |

For a VPS deploy, the safest default is fast-forward only. If `git pull --ff-only origin main` fails because the VPS has local commits and you do not need to keep them, use:

```bash
cd /var/www/embr3-hr-pms
git branch backup/vps-before-reset-$(date +%Y%m%d-%H%M%S)
git fetch origin
git reset --hard origin/main
```

If you do need to keep the local commits, inspect them first and then rebase instead:

```bash
cd /var/www/embr3-hr-pms
git status -sb
git log --oneline --graph --decorate --all -n 12
git pull --rebase origin main
```

---

## Security Checklist

- [ ] UFW enabled with only SSH + Nginx Full allowed
- [ ] SSH key authentication (disable password auth in `/etc/ssh/sshd_config`)
- [ ] SSL certificate installed (Let's Encrypt)
- [ ] `.env` files not committed to git
- [ ] `NODE_ENV=production` set
- [ ] MongoDB Atlas IP whitelist includes VPS IP
- [ ] Regular `apt update && apt upgrade`
- [ ] PM2 log rotation: `pm2 install pm2-logrotate`

---

## File Structure on VPS

```
/var/www/embr3-hr-pms/
├── ecosystem.config.cjs          ← PM2 process config
├── nginx/
│   ├── hrpms-locations.conf      ← HR-PMS nginx location blocks
│   ├── cloudflare-realip.conf    ← real visitor IP behind Cloudflare
│   └── apply-hrpms-nginx.py      ← applies both to the shared site
├── server/
│   ├── .env                      ← Server secrets (not in git)
│   ├── .env.example              ← Template
│   ├── server.js                 ← Entry point
│   ├── uploads/                  ← Avatar + file storage
│   └── ...
├── front-end/
│   ├── .env                      ← Front-end env vars (not in git)
│   ├── .env.example              ← Template
│   ├── dist/                     ← Built static files (served by Nginx)
│   └── ...
└── landing/                      ← Landing page (optional separate deploy)
```

---

*Last updated: 2026-09-29*
