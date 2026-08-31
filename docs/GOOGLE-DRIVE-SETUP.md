# Google Drive uploads — setup

Avatars and employee photos go to the **images** folder; PDFs, DOCX and scanned
forms go to the **docs** folder. This file is how you get that working.

## Why a service account is not enough

The app originally authenticated to Drive with a **service account**, and Drive
refuses every upload with:

> Service Accounts do not have storage quota. Leverage shared drives, or use
> OAuth delegation instead.

A service account owns no Drive storage, so it can never be the *owner* of a new
file. Sharing a folder with it does not fix this — the folder grants permission
(`canAddChildren: true`), but the file still needs an owner with quota. The two
answers Google suggests are:

| Option | Works here? |
|---|---|
| Put the folder on a **Shared Drive** | ❌ Requires Google Workspace |
| **Domain-wide delegation** to a Workspace user | ❌ Requires Google Workspace |
| **OAuth user delegation** — the folder owner consents once | ✅ Works on a personal @gmail.com |

The target folders are owned by a consumer `@gmail.com` account, so the first
two are unavailable. The third is what the setup below configures: the server
uploads *as* that account, and files are owned by it and use its own 15 GB.

Run `node scripts/googleDriveCheck.js` at any point — it reports which
credential is in use and **actually writes and deletes a test file** in every
configured folder. Folder metadata alone is misleading, which is the trap here.

---

## One-time setup

### 1. Enable the Drive API

[Google Cloud Console](https://console.cloud.google.com/) → pick the project →
**APIs & Services → Library** → search **Google Drive API** → **Enable**.

### 2. Configure the OAuth consent screen

**Google Auth Platform → Audience**
(older console: *APIs & Services → OAuth consent screen*)

- User type: **External**
- App name, user support email, developer contact: anything sensible
- **Scopes**: you may leave this empty; the script requests the scope directly

Then decide the publishing status — this is the step that trips people up:

| Status | Who can authorise | Refresh token life |
|---|---|---|
| **Testing** (default) | Only accounts listed under **Test users** | **Expires after 7 days** |
| **In production** | Anyone, via the "unverified app" warning screen (100-user cap) | Does not expire with normal use |

**Do both:** add the account that owns the docs/images folders under
**Test users → + Add users**, *and* press **Publish app**.

#### The Branding fields that publishing requires

Publishing is refused until the **Branding** page has an app name, a support
email, a **homepage URL** and a **privacy policy URL**. Both must be publicly
reachable over HTTPS — the LAN address the app runs on locally
(`http://192.168.100.8:5175`) will not be accepted.

The production deployment provides both, on one domain:

| Branding field | Value |
|---|---|
| App name | `EMB R3 DTR & Payroll Management System` |
| User support email | the administrator's address |
| Application homepage | `https://embr3-onlinesystems.cloud/hrpms/` |
| Application privacy policy | `https://embr3-onlinesystems.cloud/hrpms/privacy` |

`/hrpms/privacy` is a public route in the SPA
(`front-end/src/pages/Privacy/PrivacyPolicy.jsx`) that needs no login. It must be
**deployed** before Google will accept the URL.

> The privacy URL has to *show a privacy policy*. Pointing it at
> `/hrpms/admin` would pass the console's reachability check — every unknown path
> under `/hrpms/` returns the SPA shell with HTTP 200 — and then fail review,
> because a reviewer opening it sees a login form. That is also why a 200 from
> `/hrpms/privacy` proves nothing until the build carrying the route is live:
> confirm the page actually renders the policy.

> Keep `PRIVACY.md` at the repository root and the rendered page in step with
> each other; they are the same text in two places.

#### Verifying the domain

Entering those URLs produces **`Missing domain: embr3-onlinesystems.cloud`**.
Google will not accept a Branding URL on a domain that is not listed under
**Authorised domains**, and a domain can only be listed there once it has been
verified as yours in **Google Search Console** — by the *same Google account*
that owns the Cloud project.

The domain's DNS is on Cloudflare, so the TXT method is the least fragile:

1. [Google Search Console](https://search.google.com/search-console) → **Add
   property** → choose **Domain** (the left-hand box, not URL prefix) → enter
   `embr3-onlinesystems.cloud`.
2. Google shows a `google-site-verification=…` TXT value. In the Cloudflare
   dashboard → the domain → **DNS → Add record**: Type `TXT`, Name `@`, Content
   = the value shown. Save.
3. Back in Search Console, press **Verify**. Cloudflare usually publishes within
   a minute or two.
4. Cloud Console → **Branding → Authorised domains → + Add domain** →
   `embr3-onlinesystems.cloud`. Save, then publish.

> A **Domain** property covers the whole domain, every subdomain and every path,
> which is what *Authorised domains* wants. A **URL prefix** property for
> `…/hrpms/` verifies only that path and may not satisfy it.

> Do not verify with the HTML-file method under `/hrpms/`. Every unknown path
> there returns the SPA shell with HTTP 200, so a missing verification file looks
> present and returns the wrong content — a confusing failure. (A file placed in
> `front-end/public/` would be served correctly, but the DNS route avoids the
> question entirely.)

> A refresh token minted while the app is in Testing dies after seven days, and
> uploads then fall back to local storage with nothing obviously broken. If that
> happens, publish the app and re-run step 5 to mint a fresh token.

> **Does publishing require Google verification?** Not to use it yourself.
> `.../auth/drive` is a *restricted* scope, so an unverified published app shows
> a "Google hasn't verified this app" screen — click **Advanced → Go to …
> (unsafe)** — and is capped at 100 users. Full verification (including a
> security assessment) is only needed to distribute the app publicly, which does
> not apply to an internal HR system.

### 3. Create the OAuth client ID

**APIs & Services → Credentials → Create credentials → OAuth client ID**

- Application type: **Web application**
- Name: e.g. `DTRMS server`

The form has **two** URI boxes and they take different formats. Put the URI in
the second one:

| Box | Format | What to enter |
|---|---|---|
| Authorised **JavaScript origins** | Origin only — no path, no trailing slash | **Leave empty** |
| Authorised **redirect URIs** | Full URI, path allowed | `http://localhost:53682/oauth2callback` |

So: scroll past *JavaScript origins*, and under **Authorised redirect URIs**
click *Add URI* and paste **exactly**:

```
http://localhost:53682/oauth2callback
```

Click **Create**. Copy the **Client ID** and **Client secret**.

> **`Invalid Origin: URIs must not contain a path or end with "/"`** means the
> redirect URI was pasted into the *JavaScript origins* box. That box rejects
> paths by design. Clear it and use *Authorised redirect URIs* instead — origins
> are not needed at all here, because this is a server-side flow and no browser
> JavaScript ever calls Google directly.

> Why 53682 and not 5000? The setup script binds that port to catch Google's
> redirect itself, and the API server is usually already using 5000. The URI has
> to match character for character — a trailing slash or `https` will fail with
> `redirect_uri_mismatch`.

### 4. Put the credentials in `server/.env`

```env
GOOGLE_OAUTH_CLIENT_ID=xxxxxxxx.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=xxxxxxxx
```

### 5. Authorise

```bash
cd server
node scripts/googleOauthSetup.js
```

It prints a URL. Open it **signed in as the account that owns the folders**,
approve access, and the script catches the redirect and prints:

```
GOOGLE_OAUTH_REFRESH_TOKEN=1//0g...
```

Paste that line into `server/.env` too.

> On the "Google hasn't verified this app" screen, choose **Advanced → Go to
> … (unsafe)**. That warning is expected for an app only you use.

### 6. Verify

```bash
node scripts/googleDriveCheck.js
```

Expect:

```
Credential in use : oauth-user
Acting as         : Your Name <you@gmail.com>
images (avatars, photos)   WRITE TEST: OK
documents (PDF, DOCX)      WRITE TEST: OK
```

Restart the server. Avatar and document uploads now land in Drive.

---

## Environment variables

| Variable | Purpose |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client, from step 3 |
| `GOOGLE_OAUTH_CLIENT_SECRET` | OAuth client, from step 3 |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | From step 5. Its presence is what switches the app off the service account |
| `GOOGLE_OAUTH_REDIRECT_URI` | Optional. Defaults to `http://localhost:53682/oauth2callback` |
| `GOOGLE_DRIVE_FOLDER_ID_IMAGE` | Images: avatars, photos |
| `GOOGLE_DRIVE_FOLDER_ID_DOCS` | Documents: PDF, DOCX, scanned forms |
| `GOOGLE_DRIVE_FOLDER_ID_LEAVE` / `_WFH` | Optional per-feature overrides |
| `GOOGLE_DRIVE_REQUIRED` | `true` makes a Drive failure an error instead of falling back to local disk |

A folder ID is the last path segment of its Drive URL:
`https://drive.google.com/drive/folders/**1x75_duTBzW5pW9Gnh5_pXHpCg4ySOVVi**`

The service-account variables can stay; they are ignored once the refresh token
is present, and remain the fallback if it is removed.

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| `Invalid Origin: URIs must not contain a path or end with "/"` | The redirect URI was pasted into **Authorised JavaScript origins**. It belongs in **Authorised redirect URIs**; leave origins empty |
| `Error 403: access_denied` — "has not completed the Google verification process… can only be accessed by developer-approved testers" | The consent screen is in **Testing** and the signing-in account is not a test user. Add it under *Audience → Test users*, or **Publish app** (step 2) |
| "Your app's OAuth configuration is incomplete… visit the Branding page" | Publishing needs an app name, support email, homepage URL and privacy policy URL. See *The Branding fields that publishing requires* in step 2 |
| `Missing domain: <your domain>` | The domain is not under **Authorised domains**, which requires verifying it in Google Search Console first. See *Verifying the domain* in step 2 |
| `File not found: <folder id>` after authorising | The authorised Google account has no access to that folder. The folders are owned by `emb.vera.ember@gmail.com` — authorise that account, or share the folders with whichever account you did authorise |
| `redirect_uri_mismatch` | The URI in step 3 differs from the one the script prints. Compare them character for character |
| `invalid_client` | Client ID/secret wrong, or from a different project than the enabled Drive API |
| Google returned no refresh token | The account approved before. Revoke at [myaccount.google.com/permissions](https://myaccount.google.com/permissions) and re-run |
| Worked for a week, then stopped | The consent screen is still in *Testing*. Publish it and re-run step 5 |
| `File not found` on a folder | The folder is not shared with the authorised account, or the ID is wrong |
| Still says `Credential in use: service-account` | `GOOGLE_OAUTH_REFRESH_TOKEN` is missing or the server was not restarted |

## What happens without this

Uploads are saved to the server's `uploads/` directory and served from
`/uploads`, and the response carries a notice saying so. Nothing breaks — an HR
user filing a leave form is never blocked by a Drive setting. On a host with no
persistent disk (Render free tier) those files do not survive a redeploy, which
is the reason to finish this setup.
