import { useEffect, useRef, useCallback } from "react";
import { swalAlert } from "../utils/swalHelper";
import useAuth from "../hooks/useAuth";
import { useTheme } from "../context/ThemeContext";

/**
 * SessionManager — monitors user activity and auto-logs out
 * after the configured sessionTimeout (in minutes) from security settings.
 * Shows a warning 60 seconds before logging out.
 */
const SessionManager = () => {
  const { isAuthenticated, logout, user, refreshSession } = useAuth();
  const { appSettings } = useTheme();
  const lastActivityRef = useRef(Date.now());
  const lastRefreshRef = useRef(Date.now());
  const warningShownRef = useRef(false);
  const timerRef = useRef(null);
  const modalRef = useRef(null);

  // Don't enforce timeout on demo users
  const isDemo = user?.isDemo || user?.userType === "demo";

  const sessionTimeout = appSettings?.security?.sessionTimeout; // in minutes
  const DEFAULT_TIMEOUT_MIN = 10; // 10 minutes default
  const timeoutMs = sessionTimeout && Number.isFinite(sessionTimeout) && sessionTimeout > 0
    ? sessionTimeout * 60 * 1000
    : DEFAULT_TIMEOUT_MIN * 60 * 1000;

  // How often to renew the server token while the user is active. The token
  // itself expires `sessionTimeout` minutes after it was issued, so renewing
  // well inside that window keeps a busy user signed in all day while an idle
  // one still times out below. Renew at half the timeout (at most every 10 min)
  // so a short timeout — including the 10-minute default — never lets the
  // token lapse before it is renewed.
  const REFRESH_EVERY_MS = Math.min(10 * 60 * 1000, Math.floor(timeoutMs / 2));

  const WARNING_BEFORE_MS = 60 * 1000; // warn 60s before logout

  const resetActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    // If warning was shown and user interacted, dismiss it
    if (warningShownRef.current) {
      warningShownRef.current = false;
      // SweetAlert2 — close any open session-expiry popup
      import("sweetalert2").then(({ default: Swal }) => Swal.close());
      modalRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || isDemo) return;

    const events = ["mousedown", "keydown", "scroll", "touchstart", "click"];
    events.forEach((evt) => window.addEventListener(evt, resetActivity, { passive: true }));

    lastRefreshRef.current = Date.now();

    timerRef.current = setInterval(() => {
      const idle = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - idle;

      // Sliding session: the user has been active since the last renewal, so
      // ask the server for a fresh token before the current one lapses.
      const sinceRefresh = Date.now() - lastRefreshRef.current;
      if (sinceRefresh >= REFRESH_EVERY_MS && idle < REFRESH_EVERY_MS) {
        lastRefreshRef.current = Date.now();
        refreshSession?.();
      }

      if (remaining <= 0) {
        // Time's up — log out
        clearInterval(timerRef.current);
        import("sweetalert2").then(({ default: Swal }) => Swal.close());
        modalRef.current = null;
        warningShownRef.current = false;
        logout();
      } else if (remaining <= WARNING_BEFORE_MS && !warningShownRef.current) {
        // Show warning
        warningShownRef.current = true;
        swalAlert({
          title: "Session Expiring",
          text: `Your session will expire in about ${Math.ceil(remaining / 1000)} seconds due to inactivity. Move your mouse or press a key to stay logged in.`,
          icon: "warning",
          confirmText: "Stay Logged In",
        }).then(() => {
          resetActivity();
        });
      }
    }, 10_000); // check every 10 seconds

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetActivity));
      if (timerRef.current) clearInterval(timerRef.current);
      import("sweetalert2").then(({ default: Swal }) => Swal.close());
      modalRef.current = null;
    };
  }, [isAuthenticated, timeoutMs, isDemo, logout, resetActivity, refreshSession, REFRESH_EVERY_MS]);

  return null; // purely logic, no UI
};

export default SessionManager;
