# One-Command App Update and Release

> New release approach: update the app locally, commit the app changes, then run
> one command to version, tag, push and trigger the VPS deployment.

---

## What the one command does

Run from the repository root on your local machine:

```powershell
.\scripts\release.ps1 -Version 1.2.3 -Summary "Short release summary"
```

The script:

1. Confirms you are on `main` with a clean working tree.
2. Moves the current `CHANGELOG.md` `Unreleased` notes into
   `## [<version>] - <today>`.
3. Updates the changelog compare links.
4. Updates the version in `server`, `front-end` and `landing` package files.
5. Updates the root `README.md` version badge.
6. Runs server tests, front-end lint and front-end production build.
7. Creates the release commit.
8. Creates the annotated `vX.Y.Z` git tag.
9. Pushes `main` and the tag.
10. Lets GitHub Actions deploy the tag to the VPS.

---

## Required state before running it

The app changes should already be finished and committed on `main`.

```powershell
git checkout main
git merge --ff-only UAT
git status --short
```

`git status --short` must print nothing. The release script intentionally stops
on a dirty tree so feature fixes, generated version files and release notes do
not get mixed accidentally.

Before running the command, make sure `CHANGELOG.md` has release notes under
`## [Unreleased]`.

---

## Pick the next version

| Change type | Bump | Example |
|---|---|---|
| Bug fixes only | PATCH | `1.2.2` to `1.2.3` |
| New backwards-compatible features | MINOR | `1.2.2` to `1.3.0` |
| Breaking changes or required migrations | MAJOR | `1.2.2` to `2.0.0` |

Then release:

```powershell
.\scripts\release.ps1 -Version 1.2.3 -Summary "Payroll and DTR fixes"
```

Use the real next version and a short human-readable summary.

---

## Optional switches

| Option | Use when |
|---|---|
| `-NoPush` | You want the release commit and tag locally, but do not want to deploy yet. |
| `-SkipChecks` | You already ran the same checks and need a faster local release. Avoid this for normal releases. |
| `-SyncUat` | After releasing, fast-forward `UAT` to `main` and push it too. |

Examples:

```powershell
.\scripts\release.ps1 -Version 1.2.3 -Summary "Payroll and DTR fixes" -NoPush
git push origin main --follow-tags
```

```powershell
.\scripts\release.ps1 -Version 1.2.3 -Summary "Payroll and DTR fixes" -SyncUat
```

---

## After running the command

Open **GitHub -> Actions -> Deploy** and watch the run for the pushed tag.

Green means:

- CI passed.
- `deploy.sh` ran on the VPS.
- PM2 restarted the API.
- `/healthz` answered.
- Nginx reloaded.
- The deployed version matched the pushed tag.

If the run is red, read the failed step:

| Failed step | Meaning |
|---|---|
| `Server tests` | Fix the server issue and release a new patch. |
| `Front-end lint & build` | Fix the front-end issue and release a new patch. |
| `Run deploy.sh on the VPS` | The VPS pull, install, build, restart or health check failed. |
| `Confirm the released tag is what went live` | `main` and the tag were not pushed together. Push `main` and rerun Deploy. |

Manual deploy still exists for emergencies:

```bash
ssh root@72.61.125.232
cd /var/www/embr3-hr-pms
bash deploy.sh
```

---

## Rollback

Use the rollback section in `docs/UPDATE-GUIDE.md`. Do not edit production
files directly unless the issue is an emergency environment/configuration fix.
For code problems, fix locally and ship a new patch release.
