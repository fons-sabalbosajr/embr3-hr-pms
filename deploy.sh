#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
# deploy.sh — EMBR3 HR-PMS Production Deployment Script
# Run on the VPS: bash deploy.sh
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail

APP_DIR="/var/www/embr3-hr-pms"
BRANCH="main"   # production branch

echo "══════════════════════════════════════════════"
echo "  EMBR3 HR-PMS — Production Deploy"
echo "══════════════════════════════════════════════"

# ── 1. Pull latest code ──────────────────────────────────────────────
# bash reads this file as it runs, so once `git pull` replaces it the rest of
# the run would still be the OLD script. After pulling, re-run the new copy
# with --pulled, which skips straight to step 2.
cd "$APP_DIR"
if [ "${1:-}" != "--pulled" ]; then
  # Uploads live inside the checkout: back them up, because git deletes files
  # it stops tracking. Keep the five most recent archives.
  UPLOADS_BACKUP="$HOME/uploads-$(date +%Y%m%d-%H%M%S).tgz"
  if [ -d server/uploads ]; then
    echo ""
    echo "▸ Backing up server/uploads → $UPLOADS_BACKUP"
    tar czf "$UPLOADS_BACKUP" -C server uploads
    ls -1t "$HOME"/uploads-*.tgz | tail -n +6 | xargs -r rm -f
  fi

  echo ""
  echo "▸ Pulling latest from $BRANCH..."
  git fetch origin --tags
  git checkout "$BRANCH"
  git pull --ff-only origin "$BRANCH"

  # Restore anything the pull removed; existing files are never overwritten.
  if [ -f "$UPLOADS_BACKUP" ]; then
    tar xzf "$UPLOADS_BACKUP" -C server --skip-old-files
  fi

  exec bash "$APP_DIR/deploy.sh" --pulled
fi
echo ""
echo "▸ Deploying $(git describe --tags --always)"

# ── 2. Install server dependencies ──────────────────────────────────
echo ""
echo "▸ Installing server dependencies..."
cd "$APP_DIR/server"
npm ci --omit=dev

# ── 3. Build front-end ──────────────────────────────────────────────
echo ""
echo "▸ Installing front-end dependencies..."
cd "$APP_DIR/front-end"
npm ci

echo "▸ Building front-end for production..."
npm run build

# ── 4. Restart API via PM2 ──────────────────────────────────────────
echo ""
echo "▸ Restarting API server..."
cd "$APP_DIR"
if pm2 describe embr3-hr-api > /dev/null 2>&1; then
  pm2 restart ecosystem.config.cjs
else
  pm2 start ecosystem.config.cjs
fi
pm2 save

# ── 5. Reload Nginx (if config changed) ─────────────────────────────
# The site file is one server block shared with other apps (OCSM, AQM, ESWMP,
# IIS, WQMS), so it is never replaced wholesale. The HR-PMS location blocks are
# applied by nginx/apply-hrpms-nginx.py; this reports whether they are current.
echo ""
echo "▸ Checking HR-PMS nginx locations..."
NGINX_CHECK="$(python3 "$APP_DIR/nginx/apply-hrpms-nginx.py" --dry-run 2>&1 || true)"
if ! grep -q "^Already up to date" <<<"$NGINX_CHECK"; then
  echo "⚠ HR-PMS nginx locations differ from nginx/hrpms-locations.conf."
  echo "  Review:  sudo python3 $APP_DIR/nginx/apply-hrpms-nginx.py --dry-run"
  echo "  Apply:   sudo python3 $APP_DIR/nginx/apply-hrpms-nginx.py"
fi

echo ""
echo "▸ Testing and reloading Nginx..."
sudo nginx -t && sudo systemctl reload nginx

echo ""
echo "══════════════════════════════════════════════"
echo "  ✓ Deployment complete!"
echo "  API:  http://127.0.0.1:5000"
echo "  Web:  https://embr3-onlinesystems.cloud/hrpms/"
echo "══════════════════════════════════════════════"
