import axios from "axios";
import { swalError } from "../utils/swalHelper";
import { secureRetrieve, secureGet, secureSessionGet, secureClearAll } from "../../utils/secureStorage";
import demoActions from "../utils/demoActionsRegistry";
import { hasAdminBypass } from "../utils/permissions";

// Prefer explicit API base via VITE_API_URL; fall back to Vite dev proxy path '/api' for local dev
const axiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api", // e.g. http://<server>:5000/api (prod) or '/api' (dev proxy)
  withCredentials: true,
});

// Attach token automatically
axiosInstance.interceptors.request.use(
  (config) => {
    // Prefer per-tab session token; fall back to legacy local if present
    const token = secureSessionGet("token") || secureRetrieve("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // Client-side demo enforcement: deny-list (disabled actions) + optional global read-only
    try {
      const user = secureSessionGet('user') || secureGet('user');
      const app = secureSessionGet('appSettings') || secureGet('appSettings');
      const method = String(config.method || 'get').toUpperCase();
      const isWrite = ['POST','PUT','PATCH','DELETE'].includes(method);
      if (isWrite && user?.isDemo) {
        const demo = app?.demo || {};
        const now = new Date();
        const inRange = demo?.startDate && demo?.endDate ? (now >= new Date(demo.startDate) && now <= new Date(demo.endDate)) : true;
        // Privileged users (developer/admin/dev-access) are exempt from client-side demo blocking
        const isPrivileged = Boolean(
          user?.userType === 'developer' ||
          hasAdminBypass(user) ||
          user?.canAccessDeveloper ||
          user?.canSeeDev ||
          user?.canManageUsers
        );
        if (demo?.enabled && inRange && !isPrivileged) {
          const disabled = new Set(demo?.allowedActions || []); // treated as disabled actions in demo
          // Normalize request path to include base '/api'
          const rawUrl = String(config.url || '');
          const base = String(config.baseURL || '').replace(/\/$/, '');
          const path = rawUrl.startsWith('/api') ? rawUrl : `${base}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
          // If a write matches any disabled action, block immediately
          const matchesDisabled = demoActions.some(a =>
            disabled.has(a.key) &&
            a.methods?.includes(method) &&
            (a.urlPatterns || []).some((re) => {
              try { return re.test(path); } catch { return false; }
            })
          );
          if (matchesDisabled) {
            const err = new Error('This action is disabled in demo mode.');
            err.isDemoBlocked = true;
            return Promise.reject(err);
          }
          // If global submissions are OFF, block all remaining writes (read-only)
          if (!demo?.allowSubmissions) {
            const err = new Error('Demo mode is read-only. Submissions are disabled.');
            err.isDemoBlocked = true;
            return Promise.reject(err);
          }
        }
      }
    } catch(_) { /* ignore */ }
    return config;
  },
  (error) => Promise.reject(error)
);

// Current SPA path with the Vite base prefix stripped ("/hrpms/admin" → "/admin").
const currentAppPath = () => {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  return (window.location.pathname || "").replace(base, "") || "/";
};

// Pages reachable without signing in. NOTE: "/" is deliberately NOT here — for
// a signed-in user "/" is the dashboard, and treating it as public used to
// leave an expired session stranded there (storage wiped, React state still
// "authenticated", and /admin bouncing back to "/"), so the HR user could not
// reach the login page without a hard refresh.
const isPublicPortalPath = (p) =>
  p === "/requests" ||
  p === "/payslip" ||
  p === "/dtr-employee-request" ||
  p === "/privacy" ||
  p.startsWith("/verify/") ||
  p === "/forgot-password" ||
  p.startsWith("/reset-password") ||
  p.startsWith("/confirm-password-change");

const isAuthPath = (p) => p === "/admin";

// Handle 401 → auto logout + redirect to auth screen (respecting Vite base path)
axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const reqUrl = String(error.config?.url || "");
    const currentPath = currentAppPath();

    if (status === 403) {
      // A 403 is an answer to ONE request, not a verdict on the whole session.
      // Background fetches (dashboard badges, notification preloads, polls)
      // regularly hit endpoints the signed-in user is not entitled to; the old
      // behaviour hard-redirected the entire app to /unauthorized on any of
      // them, which is how an HR account with a missing flag was thrown out
      // seconds after a successful login. Page access is enforced by
      // ProtectedRoute, and each caller handles its own error, so here we only
      // surface a throttled notice — and not for the login form itself, whose
      // "pending approval" / "not verified" 403s are shown by AuthPage.
      const isLoginCall = /\/users\/login$/.test(reqUrl);
      const quiet = error.config?.silent403 === true;
      if (!isLoginCall && !quiet && !isAuthPath(currentPath) && !window.__FORBIDDEN_SHOWN__) {
        window.__FORBIDDEN_SHOWN__ = true;
        swalError("You don't have permission to access this.");
        setTimeout(() => {
          window.__FORBIDDEN_SHOWN__ = false;
        }, 3000);
      }
    }

    if (status === 401) {
      // Only force-logout when the server says the token itself is invalid/expired.
      // Avoid logging out on 401s that are just permission/auth issues on specific endpoints.
      const msg = (error.response.data?.message || "").toLowerCase();
      const isTokenIssue =
        msg.includes("expired") ||
        msg.includes("invalid") ||
        msg.includes("no token") ||
        msg.includes("unauthorized") ||
        msg.includes("jwt");

      if (!isTokenIssue) {
        // Not a token problem — just reject without clearing session
        return Promise.reject(error);
      }

      // Clear ALL encrypted/obfuscated keys from localStorage & sessionStorage (same as manual logout)
      try { secureClearAll(); } catch {}

      // On the sign-in page or a public portal there is no session to end —
      // just drop the stale token silently (a 401 there is expected noise).
      if (isAuthPath(currentPath) || isPublicPortalPath(currentPath)) {
        return Promise.reject(error);
      }

      // Avoid spamming message if multiple concurrent 401s
      if (!window.__SESSION_EXPIRED_SHOWN__) {
        window.__SESSION_EXPIRED_SHOWN__ = true;
        swalError("Session expired. Please log in again.");
        setTimeout(() => {
          window.__SESSION_EXPIRED_SHOWN__ = false;
        }, 5000);
      }

      // Let AuthContext drop its in-memory token/user and route to /admin
      // (see the "auth:session-expired" listener). Storage alone is not
      // enough: React state is what the route guards read.
      try {
        window.dispatchEvent(new CustomEvent("auth:session-expired"));
      } catch {}

      // Fallback for the rare case the listener is not mounted (e.g. an error
      // thrown before AuthProvider rendered): hard-navigate to the sign-in page.
      const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
      const authPath = `${base}/admin`;
      setTimeout(() => {
        if (!isAuthPath(currentAppPath())) {
          window.location.replace(authPath);
        }
      }, 1500);
    }
    return Promise.reject(error);
  }
);

export default axiosInstance;
