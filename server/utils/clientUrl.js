/**
 * Front-end URL helpers.
 *
 * Two different questions were being answered from the same env variable:
 *
 *   1. "Which browser origins may call this API?"  — a LIST (CORS, Socket.IO)
 *   2. "Where do links in emails point?"           — ONE URL
 *
 * CLIENT_ORIGIN answers (1) and may hold several comma-separated origins.
 * FRONTEND_URL answers (2). Using CLIENT_ORIGIN for (2) produced links like
 * "http://a:5175,http://b:5175/hrpms/reset-password/…" once it held a list.
 */

const trimSlash = (s) => String(s || "").trim().replace(/\/+$/, "");

const splitList = (value) =>
  String(value || "")
    .split(",")
    .map(trimSlash)
    .filter(Boolean);

/** Origin part only (scheme://host[:port]); tolerates a value with a path. */
const toOrigin = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return trimSlash(url);
  }
};

/**
 * Allowed browser origins for CORS / Socket.IO, de-duplicated.
 * FRONTEND_URL is always allowed, so setting only that one variable works.
 * An empty result means "allow any origin" to the callers.
 */
export function getAllowedOrigins() {
  const list = [
    ...splitList(process.env.CLIENT_ORIGIN),
    ...splitList(process.env.FRONTEND_URL || process.env.VITE_FRONTEND_URL).map(toOrigin),
  ];
  return [...new Set(list)];
}

/**
 * Base URL of the SPA for links in emails, without a trailing slash,
 * e.g. "https://embr3-onlinesystems.cloud/hrpms".
 *
 * FRONTEND_URL (single URL) wins; otherwise the FIRST CLIENT_ORIGIN entry.
 * CLIENT_BASE_PATH is appended unless FRONTEND_URL already ends with it.
 */
export function getClientAppUrl() {
  const single = trimSlash(process.env.FRONTEND_URL || process.env.VITE_FRONTEND_URL);
  const base = single || splitList(process.env.CLIENT_ORIGIN)[0] || "http://localhost:5175";

  const rawPath = trimSlash(process.env.CLIENT_BASE_PATH);
  const path = rawPath ? (rawPath.startsWith("/") ? rawPath : `/${rawPath}`) : "";

  if (!path || base.endsWith(path)) return base;
  return `${base}${path}`;
}
