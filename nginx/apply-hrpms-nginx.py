#!/usr/bin/env python3
"""
Apply the HR-PMS nginx location blocks to the SHARED production site.

embr3-onlinesystems.cloud is one nginx server block that also serves OCSM, AQM,
ESWMP, IIS and WQMS, so the HR-PMS config cannot be installed by copying a file
over it. This script edits only the HR-PMS `location` blocks:

  * every block in hrpms-locations.conf replaces the live block with the same
    `location` line, and blocks the live site lacks are inserted after
    `location /api/`;
  * cloudflare-realip.conf is installed into /etc/nginx/conf.d/;
  * `nginx -t` must pass, otherwise every file is restored; then nginx reloads;
  * Cloudflare addresses banned by the nginx-limit-req Fail2Ban jail are unbanned.

Idempotent: a second run finds nothing to change. Backups go to
/root/nginx-backups/ — never next to the site file, because nginx loads every
file in sites-enabled/.

  sudo python3 nginx/apply-hrpms-nginx.py --dry-run   # print the diff only
  sudo python3 nginx/apply-hrpms-nginx.py
"""
import argparse
import difflib
import ipaddress
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SNIPPET = os.path.join(HERE, "hrpms-locations.conf")
REALIP_SRC = os.path.join(HERE, "cloudflare-realip.conf")
REALIP_DST = "/etc/nginx/conf.d/cloudflare-realip.conf"
SITE_ENABLED = "/etc/nginx/sites-enabled/embr3-hr-pms"
SITE_AVAILABLE = "/etc/nginx/sites-available/embr3-hr-pms"
BACKUP_DIR = "/root/nginx-backups"
F2B_JAIL = "nginx-limit-req"

# A location block with no nested braces. Group 1: indent, 2: the location
# argument(s) such as "= /hrpms" or "/api/", 3: the whole block.
BLOCK_RE = re.compile(
    r"^(?P<indent>[ \t]*)(?P<block>location[ \t]+(?P<key>[^{\n]*?)[ \t]*\{[^{}]*\})",
    re.MULTILINE,
)


def norm_key(key):
    return " ".join(key.split())


def snippet_blocks():
    """Ordered (key, block text with 4-space indent) from hrpms-locations.conf."""
    text = open(SNIPPET, encoding="utf-8").read()
    blocks = []
    for m in BLOCK_RE.finditer(text):
        blocks.append((norm_key(m.group("key")), m.group("indent") + m.group("block")))
    if not blocks:
        sys.exit(f"No location blocks found in {SNIPPET}")
    return blocks


def patch(site_text, blocks):
    """Return the patched site text, or exit if the live file is not as expected."""
    live = {}
    for m in BLOCK_RE.finditer(site_text):
        key = norm_key(m.group("key"))
        live.setdefault(key, []).append(m)

    api = live.get("/api/")
    if not api or len(api) != 1 or "127.0.0.1:5000" not in api[0].group("block"):
        sys.exit("Expected exactly one `location /api/` proxying to 127.0.0.1:5000 — "
                 "the live file is not the layout this script knows. Nothing changed.")

    for key, _ in blocks:
        if len(live.get(key, [])) > 1:
            sys.exit(f"`location {key}` appears more than once in the live file. Nothing changed.")

    # Replace from the end of the file backwards so earlier offsets stay valid.
    edits = []  # (start, end, new_text)
    missing = []
    for key, text in blocks:
        found = live.get(key)
        if found:
            m = found[0]
            edits.append((m.start(), m.end(), text))
        else:
            missing.append(text)

    if missing:
        at = api[0].end()
        edits.append((at, at, "\n\n" + "\n\n".join(missing)))

    out = site_text
    for start, end, new in sorted(edits, key=lambda e: e[0], reverse=True):
        out = out[:start] + new + out[end:]
    return out


def show_diff(path, old, new):
    sys.stdout.writelines(difflib.unified_diff(
        old.splitlines(True), new.splitlines(True), f"{path} (live)", f"{path} (patched)"))


def backup(path, stamp):
    os.makedirs(BACKUP_DIR, exist_ok=True)
    dst = os.path.join(BACKUP_DIR, f"{os.path.basename(path)}.{stamp}")
    shutil.copy2(path, dst)
    return dst


def cloudflare_nets():
    nets = []
    for line in open(REALIP_SRC, encoding="utf-8"):
        m = re.match(r"\s*set_real_ip_from\s+([^;]+);", line)
        if m:
            nets.append(ipaddress.ip_network(m.group(1).strip()))
    return nets


def unban_cloudflare():
    try:
        status = subprocess.run(["fail2ban-client", "status", F2B_JAIL],
                                capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        print(f"Fail2Ban jail {F2B_JAIL} not available; skipped.")
        return
    m = re.search(r"Banned IP list:\s*(.*)", status)
    banned = m.group(1).split() if m else []
    nets = cloudflare_nets()
    cf = []
    for ip in banned:
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            continue
        if any(addr in n for n in nets):
            cf.append(ip)
    for ip in cf:
        subprocess.run(["fail2ban-client", "set", F2B_JAIL, "unbanip", ip], check=False,
                       stdout=subprocess.DEVNULL)
    print(f"Fail2Ban {F2B_JAIL}: {len(banned)} banned, {len(cf)} Cloudflare address(es) unbanned"
          + (f": {' '.join(cf)}" if cf else "."))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="print the diff and change nothing")
    ap.add_argument("--site", default=SITE_ENABLED, help="site file to patch (default: %(default)s)")
    args = ap.parse_args()
    # The live file has box-drawing characters; don't die on a non-UTF-8 terminal.
    sys.stdout.reconfigure(errors="replace")

    site = os.path.realpath(args.site)
    old = open(site, encoding="utf-8").read()
    new = patch(old, snippet_blocks())

    realip_new = open(REALIP_SRC, encoding="utf-8").read()
    realip_old = open(REALIP_DST, encoding="utf-8").read() if os.path.exists(REALIP_DST) else None

    if new == old and realip_old == realip_new:
        print("Already up to date; nothing to change.")
        if not args.dry_run:
            unban_cloudflare()
        return

    show_diff(site, old, new)
    if realip_old != realip_new:
        print(f"\n{'Update' if realip_old else 'Install'} {REALIP_DST}")
    if args.dry_run:
        print("\n--dry-run: nothing written.")
        return
    if os.geteuid() != 0:
        sys.exit("Run as root (sudo) to apply.")

    stamp = time.strftime("%Y%m%d-%H%M%S")
    restores = []  # (path, backup or None when the file did not exist)

    restores.append((site, backup(site, stamp)))
    # Keep sites-available in step when it is a separate copy of the same file.
    avail = os.path.realpath(SITE_AVAILABLE)
    sync_avail = (os.path.exists(avail) and avail != site
                  and open(avail, encoding="utf-8").read() == old)
    if sync_avail:
        restores.append((avail, backup(avail, stamp)))
    restores.append((REALIP_DST, backup(REALIP_DST, stamp) if realip_old is not None else None))

    with open(site, "w", encoding="utf-8") as fh:
        fh.write(new)
    if sync_avail:
        with open(avail, "w", encoding="utf-8") as fh:
            fh.write(new)
    with open(REALIP_DST, "w", encoding="utf-8") as fh:
        fh.write(realip_new)

    test = subprocess.run(["nginx", "-t"], capture_output=True, text=True)
    if test.returncode != 0:
        for path, bak in restores:
            if bak:
                shutil.copy2(bak, path)
            elif os.path.exists(path):
                os.remove(path)
        print(test.stderr)
        sys.exit("nginx -t FAILED — all files restored, nginx not reloaded.")

    subprocess.run(["systemctl", "reload", "nginx"], check=True)
    print(f"\nnginx -t passed and nginx reloaded. Backups: {BACKUP_DIR}/*.{stamp}")
    unban_cloudflare()


if __name__ == "__main__":
    main()
