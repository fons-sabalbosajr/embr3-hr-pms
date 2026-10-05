# CI/CD — Automatic Tests and Deploys

> Pushing a release tag deploys it. Nobody has to SSH into the VPS to ship.

| Workflow | Runs when | What it does |
|----------|-----------|--------------|
| **CI** (`.github/workflows/ci.yml`) | Every push / pull request to `main` or `UAT` | Server test suite, front-end lint, front-end production build |
| **Deploy** (`.github/workflows/deploy.yml`) | A `vX.Y.Z` tag is pushed, or **Actions → Deploy → Run workflow** | Runs CI, then runs `deploy.sh` on the VPS over SSH and checks the tag that went live |

`deploy.sh` is unchanged in what it does (uploads backup, pull `main`,
install, build, PM2 restart, nginx check/reload). It now also waits for
`/healthz` and fails the deploy if the API does not come back up, so a broken
release shows as a red run instead of a silent 502.

---

## Day-to-day: shipping a release

Use [APP-UPDATE-RELEASE.md](APP-UPDATE-RELEASE.md) for the one-command release:

```powershell
.\scripts\release.ps1 -Version 1.2.3 -Summary "Short release summary"
```

The final push from that script is what deploys:

```bash
git push origin main --follow-tags
```

Then watch **GitHub → Actions → Deploy**. Green means the new version is live
and answering. Red means one of these failed:

| Failed step | Meaning | Production |
|-------------|---------|------------|
| `ci / Server tests` or `ci / Front-end lint & build` | The release is broken | **Untouched** — nothing was deployed |
| `Run deploy.sh on the VPS` | Pull, install, build or restart failed; the log shows which | May be half-updated — fix and push a PATCH release, or roll back (UPDATE-GUIDE) |
| `Confirm the released tag…` | `main` was not at the tag (tag pushed without `main`) | Running whatever `main` is — push `main` and re-run |

**Redeploy without a release** (after editing `server/.env` or
`.env.production.local` on the VPS): **Actions → Deploy → Run workflow**.

Manual `bash deploy.sh` on the VPS still works exactly as before.

---

## One-time setup

Done once. Takes about ten minutes.

### 1. Create a deploy key (on your PC)

A separate key used only by GitHub Actions. Do not reuse your own key.

```bash
ssh-keygen -t ed25519 -f embr3-deploy -C "github-actions-deploy" -N ""
# creates embr3-deploy (private) and embr3-deploy.pub (public)
```

### 2. Allow it on the VPS, for deploy.sh only

```bash
ssh root@72.61.125.232
nano /root/.ssh/authorized_keys
```

Add **one line**: the restriction, a space, then the full contents of
`embr3-deploy.pub`:

```
restrict,command="/bin/bash /var/www/embr3-hr-pms/deploy.sh" ssh-ed25519 AAAA...rest-of-key... github-actions-deploy
```

`restrict,command=…` means this key can run `deploy.sh` and nothing else:
no shell, no port forwarding. If the key ever leaked, the most it could do is
redeploy `main`.

Check from your PC. This should run a full deploy:

```bash
ssh -i embr3-deploy root@72.61.125.232
```

### 3. Record the VPS host key

```bash
ssh-keyscan -t ed25519 72.61.125.232
```

Compare the fingerprint with the one the VPS reports, so you know the scan
reached the real server:

```bash
# on the VPS
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
# on your PC
ssh-keyscan -t ed25519 72.61.125.232 2>/dev/null | ssh-keygen -lf -
```

### 4. Add the GitHub secrets

**GitHub → repository → Settings → Environments → New environment →
`production`**, then add these **environment secrets**:

| Secret | Value |
|--------|-------|
| `VPS_HOST` | `72.61.125.232` |
| `VPS_USER` | `root` |
| `VPS_SSH_KEY` | Full contents of `embr3-deploy` (the private key, including the `-----BEGIN…` / `-----END…` lines) |
| `VPS_KNOWN_HOSTS` | The line printed by `ssh-keyscan -t ed25519 72.61.125.232` |
| `VPS_PORT` | Optional. Only if SSH is not on port 22 |

Or from a terminal with the GitHub CLI:

```bash
gh secret set VPS_HOST --env production --body "72.61.125.232"
gh secret set VPS_USER --env production --body "root"
gh secret set VPS_SSH_KEY --env production < embr3-deploy
ssh-keyscan -t ed25519 72.61.125.232 2>/dev/null | gh secret set VPS_KNOWN_HOSTS --env production
```

Optional: under the `production` environment, add yourself as a **Required
reviewer**. Each deploy then waits for one click of approval in GitHub before
it touches the VPS.

### 5. Delete the private key from your PC

GitHub now holds it. If it is ever needed again, generate a new pair and
replace the line in `authorized_keys`.

```bash
rm embr3-deploy        # keep embr3-deploy.pub if you like; it is public
```

### 6. First run

**Actions → Deploy → Run workflow**. A green run means setup is done.

---

## Revoking access

Delete the `github-actions-deploy` line from `/root/.ssh/authorized_keys` on
the VPS. Deploys stop immediately. Manual `bash deploy.sh` is unaffected.
