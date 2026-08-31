/**
 * MINT A GOOGLE DRIVE REFRESH TOKEN
 * =================================
 * Run once, interactively:
 *
 *   node scripts/googleOauthSetup.js
 *
 * WHY THIS IS NEEDED
 * ------------------
 * Uploads were authenticated with a service account, and a service account owns
 * no Drive storage. Sharing a folder with it is not enough — a new file still
 * needs an owner with quota, so Drive refuses with "Service Accounts do not have
 * storage quota". The two standard fixes (a Shared Drive, or domain-wide
 * delegation) both require Google Workspace, and the Drive holding the target
 * folders is a consumer @gmail.com account.
 *
 * Ordinary OAuth does work there: the owner consents once, and the server then
 * acts as them. Files are owned by that account and use its own 15 GB.
 *
 * BEFORE RUNNING — see docs/GOOGLE-DRIVE-SETUP.md for the full walkthrough:
 *   1. Google Cloud Console -> APIs & Services -> Library -> enable "Google Drive API".
 *   2. OAuth consent screen -> External -> add the Drive account as a Test user,
 *      then PUBLISH the app (a Testing-mode refresh token dies after 7 days).
 *   3. Credentials -> Create credentials -> OAuth client ID -> "Web application",
 *      with this exact Authorised redirect URI:
 *
 *        http://localhost:53682/oauth2callback
 *
 *   4. Put the client id/secret in server/.env:
 *        GOOGLE_OAUTH_CLIENT_ID=...
 *        GOOGLE_OAUTH_CLIENT_SECRET=...
 *
 * This script then opens consent, catches the redirect on that port itself, and
 * prints the refresh token to paste into .env. Nothing has to be copied out of
 * the browser's address bar — that step is where this usually goes wrong.
 */
import "dotenv/config";
import http from "http";
import readline from "readline";
import { URL } from "url";
import { google } from "googleapis";

// 53682 rather than the app's own 5000: this listener has to bind the port for
// the length of the consent, and the API server is usually already on 5000.
const REDIRECT_URI =
  process.env.GOOGLE_OAUTH_REDIRECT_URI || "http://localhost:53682/oauth2callback";

// Full Drive scope: the server both writes new files and deletes replaced ones
// (avatars, re-uploaded forms). `drive.file` would only ever see files this
// client itself created, which excludes the pre-existing shared folders.
const SCOPES = ["https://www.googleapis.com/auth/drive"];

const page = (title, body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font:16px system-ui;padding:3rem;max-width:34rem;margin:auto">` +
  `<h2>${title}</h2><p>${body}</p></body>`;

/** Wait for Google to redirect back with a code. Resolves to the code. */
function waitForCode(redirectUri) {
  const { port, pathname } = new URL(redirectUri);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, redirectUri);
      if (url.pathname !== pathname) {
        res.writeHead(404).end("Not found");
        return;
      }
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        code
          ? page("Authorised", "You can close this tab and return to the terminal.")
          : page("Authorisation failed", `Google said: <code>${error || "no code returned"}</code>`)
      );

      server.close();
      if (code) resolve(code);
      else reject(new Error(error || "Google returned no authorisation code."));
    });

    server.on("error", reject);
    server.listen(Number(port) || 80, "localhost");
  });
}

const askManually = () =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question("\nPaste the code (or the whole redirected URL) here: ", (a) => {
      rl.close();
      resolve(a.trim());
    });
  });

const run = async () => {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    console.error("\nGOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must be set in server/.env first.");
    console.error("See docs/GOOGLE-DRIVE-SETUP.md, or the header of this file.\n");
    process.exit(1);
  }

  const oauth2 = new google.auth.OAuth2(clientId, clientSecret, REDIRECT_URI);
  const url = oauth2.generateAuthUrl({
    // `offline` is what returns a refresh token at all.
    access_type: "offline",
    scope: SCOPES,
    // Forces the consent screen even if this account approved before — without
    // it a second run returns no refresh token and looks broken.
    prompt: "consent",
  });

  console.log(`\nRedirect URI in use: ${REDIRECT_URI}`);
  console.log("(this must be registered on the OAuth client, exactly as shown)\n");
  console.log("Open this URL, signed in as the account that OWNS the docs/images folders:\n");
  console.log(`  ${url}\n`);

  // Catching the redirect here is the whole point; falling back to a paste only
  // if the port cannot be bound.
  let code;
  try {
    console.log(`Waiting for Google to redirect back…  (Ctrl+C to cancel)`);
    code = await waitForCode(REDIRECT_URI);
    console.log("Received the authorisation code.");
  } catch (err) {
    console.log(`\nCould not catch the redirect automatically (${err.message}).`);
    const typed = await askManually();
    if (!typed) {
      console.error("No code supplied.");
      process.exit(1);
    }
    code = typed.includes("code=")
      ? decodeURIComponent(new URL(typed).searchParams.get("code") || typed)
      : typed;
  }

  const { tokens } = await oauth2.getToken(code);
  if (!tokens.refresh_token) {
    console.error(
      "\nGoogle returned no refresh token. Revoke this app at" +
        " https://myaccount.google.com/permissions and run again."
    );
    process.exit(1);
  }

  oauth2.setCredentials(tokens);
  const drive = google.drive({ version: "v3", auth: oauth2 });
  const { data: me } = await drive.about.get({
    fields: "user(emailAddress,displayName),storageQuota(limit,usage)",
  });

  console.log(`\nAuthorised as: ${me.user?.displayName} <${me.user?.emailAddress}>`);
  if (me.storageQuota?.limit) {
    const gb = (n) => (Number(n) / 1024 ** 3).toFixed(2);
    console.log(`Drive storage: ${gb(me.storageQuota.usage)} GB used of ${gb(me.storageQuota.limit)} GB`);
  }

  console.log("\n─────────────────────────────────────────────────────────");
  console.log("Add this line to server/.env:\n");
  console.log(`GOOGLE_OAUTH_REFRESH_TOKEN=${tokens.refresh_token}`);
  console.log("─────────────────────────────────────────────────────────");
  console.log("\nThen restart the server and verify with:\n  node scripts/googleDriveCheck.js\n");
};

run().catch((err) => {
  console.error("\nFailed:", err?.response?.data || err.message);
  process.exit(1);
});
