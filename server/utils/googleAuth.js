// Centralized Google Auth builder with env-based credentials support
import { google } from 'googleapis';
import path from 'path';

function decodeBase64Json(b64) {
  try {
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch (err) {
    throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON_BASE64: ' + err.message);
  }
}

function parseInlineJson(str) {
  try {
    return JSON.parse(str);
  } catch (err) {
    throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON: ' + err.message);
  }
}

// Build a GoogleAuth instance from env vars or key file path.
// Supported envs:
// - GOOGLE_SERVICE_ACCOUNT_JSON: raw JSON string of the service account key
// - GOOGLE_SERVICE_ACCOUNT_JSON_BASE64: base64-encoded JSON string
// - GOOGLE_SERVICE_ACCOUNT_KEY: path to key file (fallback)
// - GOOGLE_IMPERSONATE_EMAIL or GOOGLE_WORKSPACE_ADMIN: optional subject for domain-wide delegation
// - GOOGLE_SCOPES: comma-separated scopes (fallbacks to Drive Full + Drive File)
export function buildGoogleAuth(customScopes) {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const b64Json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64;
  const keyPath = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const subject = process.env.GOOGLE_IMPERSONATE_EMAIL || process.env.GOOGLE_WORKSPACE_ADMIN;
  const scopes = customScopes || (process.env.GOOGLE_SCOPES ? process.env.GOOGLE_SCOPES.split(',').map(s => s.trim()).filter(Boolean) : [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/drive.file'
  ]);

  const options = { scopes };

  if (rawJson) {
    try {
      options.credentials = parseInlineJson(rawJson);
    } catch (err) {
      // Fallback gracefully if inline JSON is malformed; prefer BASE64, then key file
      if (b64Json) {
        options.credentials = decodeBase64Json(b64Json);
      } else if (keyPath) {
        options.keyFile = path.resolve(keyPath);
      } else {
        throw err;
      }
    }
  } else if (b64Json) {
    options.credentials = decodeBase64Json(b64Json);
  } else if (keyPath) {
    options.keyFile = path.resolve(keyPath);
  } else {
    // Final fallback: commonly used default location inside repo (not recommended for prod)
    options.keyFile = path.join(process.cwd(), 'server', 'config', 'service-account.json');
  }

  if (subject) {
    options.clientOptions = { subject };
  }

  return new google.auth.GoogleAuth(options);
}

/**
 * OAUTH USER DELEGATION
 * =====================
 * A service account owns no Drive storage, so it can never be the OWNER of a
 * new file. Sharing a My Drive folder with it does not help: the folder grants
 * `canAddChildren`, but the file still needs an owner with quota, and Drive
 * answers with "Service Accounts do not have storage quota".
 *
 * The two usual remedies — a Shared Drive, or domain-wide delegation — BOTH
 * require Google Workspace. Neither exists on a consumer @gmail.com account,
 * which is what owns the target folders here.
 *
 * What does work on a consumer account is ordinary OAuth: the account owner
 * consents once, and the server then acts AS that user. Files are owned by
 * them and charged to their own 15 GB, which is exactly the arrangement the
 * shared "docs" and "images" folders were set up for.
 *
 * Configure with (see scripts/googleOauthSetup.js, which mints the token):
 *   GOOGLE_OAUTH_CLIENT_ID
 *   GOOGLE_OAUTH_CLIENT_SECRET
 *   GOOGLE_OAUTH_REFRESH_TOKEN
 *
 * A refresh token does not expire with normal use, and googleapis exchanges it
 * for an access token automatically, so there is nothing to renew at runtime.
 */
export function hasOAuthUserCredentials() {
  return Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID &&
      process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
      process.env.GOOGLE_OAUTH_REFRESH_TOKEN
  );
}

export function buildOAuthUserClient() {
  const client = new google.auth.OAuth2(
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    // Only used during the consent exchange; harmless here, but it has to match
    // the client's registered redirect URI for the setup script to work.
    process.env.GOOGLE_OAUTH_REDIRECT_URI || 'http://localhost:53682/oauth2callback'
  );
  client.setCredentials({ refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN });
  return client;
}

/** Which credential the Drive client will use — surfaced for diagnostics. */
export function driveAuthMode() {
  if (hasOAuthUserCredentials()) return 'oauth-user';
  if (process.env.GOOGLE_IMPERSONATE_EMAIL || process.env.GOOGLE_WORKSPACE_ADMIN) {
    return 'service-account-impersonated';
  }
  return 'service-account';
}

export function buildDriveClient(customScopes) {
  // OAuth user credentials win when present: they are the only arrangement that
  // can own files in a personal Drive folder.
  if (hasOAuthUserCredentials()) {
    return google.drive({ version: 'v3', auth: buildOAuthUserClient() });
  }
  const auth = buildGoogleAuth(customScopes);
  return google.drive({ version: 'v3', auth });
}

export default {
  buildGoogleAuth,
  buildDriveClient,
  buildOAuthUserClient,
  hasOAuthUserCredentials,
  driveAuthMode,
};
