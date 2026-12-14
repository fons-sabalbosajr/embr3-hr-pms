import React, { createContext, useState, useEffect, useRef, useCallback } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  secureGet,
  secureRemove,
  secureSessionGet,
  secureSessionStore,
  secureClearAll,
} from "../../utils/secureStorage";
import axiosInstance from "../api/axiosInstance";
import { hasAdminBypass } from "../utils/permissions";
import { swalWarning } from "../utils/swalHelper";
import socket from "../../utils/socket";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();
  // Initialize from sessionStorage first; migrate from localStorage if present
  const [user, setUser] = useState(() => {
    const sess = secureSessionGet("user");
    if (sess) return sess;
    const legacy = secureGet("user");
    if (legacy) {
      try { secureSessionStore("user", legacy); } catch {}
      try { secureRemove("user"); } catch {}
    }
    return legacy || null;
  });
  const [token, setToken] = useState(() => {
    const sess = secureSessionGet("token");
    if (sess) return sess;
    const legacy = secureGet("token");
    if (legacy) {
      try { secureSessionStore("token", legacy); } catch {}
      try { secureRemove("token"); } catch {}
    }
    return legacy || null;
  });

  // Keep a live ref to the current user so the socket-listener effect below
  // doesn't need `user` in its dependency array. Without this, every
  // setUser() call (e.g. from onUserAccessUpdated itself) would retrigger
  // the effect, tearing down and reconnecting the socket — creating a race
  // window where a fast follow-up "user-access-updated" push from the server
  // could arrive while the socket is mid-reconnect and be silently dropped
  // (emitToUser() no-ops when it finds no registered socket for the user).
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // A session exists only when BOTH halves are present. A token with no user
  // (a failed decrypt, a half-cleared storage) used to make /admin bounce to
  // "/" while ProtectedRoute bounced "/" back to /admin — an endless loop that
  // looked like "the login page won't open".
  const hasSession = Boolean(token && user);

  // Keep the Authorization header in step with the token. Separate from the
  // socket effect below so a silent token refresh (see refreshSession) does
  // not disconnect and reconnect the socket.
  useEffect(() => {
    if (token) {
      axiosInstance.defaults.headers.common[
        "Authorization"
      ] = `Bearer ${token}`;
    } else {
      delete axiosInstance.defaults.headers.common["Authorization"];
    }
  }, [token]);

  useEffect(() => {
    const current = userRef.current;
    if (hasSession && current) {
      socket.connect(); // Connect the socket
      socket.emit("store-user", current); // Tell the server who is connected
      // When socket reconnects (e.g., network hiccup), re-announce the user
      const onConnect = () => {
        socket.emit("store-user", userRef.current);
      };
      const onAvatarUpdated = (payload) => {
        try {
          const current = userRef.current;
          if (payload && current && String(payload.userId) === String(current._id) && payload.avatarUrl) {
            // Skip cache-busting for data: URLs (base64) – they are unique by content
            const url = payload.avatarUrl;
            const finalUrl = url.startsWith('data:') ? url : `${url}${url.includes('?') ? '&' : '?'}v=${Date.now()}`;
            const updated = { ...current, avatarUrl: finalUrl };
            setUser(updated);
            secureSessionStore("user", updated);
          }
        } catch (_) {}
      };

      const onUserAccessUpdated = (payload) => {
        try {
          const current = userRef.current;
          const targetId = payload?.userId;
          const updated = payload?.user;
          if (!targetId || !updated || !current) return;
          if (String(targetId) !== String(current._id)) return;

          // Detect which permissions were revoked
          const dangerZoneKeys = ['isAdmin', 'canManageUsers', 'canAccessDeveloper', 'canSeeDev'];
          const allPermKeys = [
            ...dangerZoneKeys,
            'canViewDashboard', 'canViewEmployees', 'canEditEmployees',
            'canViewDTR', 'canProcessDTR', 'canViewPayroll', 'canProcessPayroll',
            'canViewTrainings', 'canEditTrainings', 'canAccessSettings',
            'canChangeDeductions', 'canPerformBackup', 'canManipulateBiometrics',
            'canApproveAttendanceExemptions',
            'canViewMessages', 'canManageMessages', 'canAccessConfigSettings',
            'showSalaryAmounts',
          ];
          const revokedKeys = allPermKeys.filter(k => current[k] && !updated[k]);

          // Update current user in-session so route guards/menus refresh immediately
          setUser(updated);
          secureSessionStore("user", updated);

          // If any permission was revoked, dispatch a custom event so the app can react
          if (revokedKeys.length > 0) {
            window.dispatchEvent(new CustomEvent('permissions-revoked', { detail: { revokedKeys, user: updated } }));
          }
        } catch (_) {}
      };
      // A developer removed this account (resigned HR user): end the session
      // in every open tab right away. Any later request would be refused
      // anyway, since the server no longer knows the account.
      const onAccountRemoved = (payload) => {
        const current = userRef.current;
        if (!current || String(payload?.userId) !== String(current._id)) return;
        try { secureClearAll(); } catch (_) {}
        swalWarning(
          payload?.message ||
            "Your account has been removed by the system administrator."
        );
        window.dispatchEvent(new CustomEvent("auth:session-expired"));
      };
      socket.on("connect", onConnect);
      socket.on("user-avatar-updated", onAvatarUpdated);
      socket.on("user-access-updated", onUserAccessUpdated);
      socket.on("account-removed", onAccountRemoved);
      // Clean listener on effect cleanup
      return () => {
        socket.off("connect", onConnect);
        socket.off("user-avatar-updated", onAvatarUpdated);
        socket.off("user-access-updated", onUserAccessUpdated);
        socket.off("account-removed", onAccountRemoved);
        socket.disconnect(); // Disconnect on logout
      };
    } else {
      socket.disconnect(); // Disconnect on logout
    }
    return () => {
      socket.disconnect();
    };
    // Intentionally NOT depending on `user`/`token` — see userRef above. This
    // effect should only re-run on login/logout (session transitions), not on
    // every in-session user object update (avatar/access pushes) or token
    // refresh, so those don't cause a disconnect/reconnect race on the very
    // channel that just delivered them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  // The axios interceptor fires this when the server rejects the token
  // (expired / invalid). Storage is already wiped by then; we drop the
  // in-memory session so route guards see "signed out" and send the user to
  // the sign-in page instead of a dead dashboard.
  useEffect(() => {
    const onExpired = () => {
      try { socket.disconnect(); } catch (_) {}
      flushSync(() => {
        setToken(null);
        setUser(null);
      });
      delete axiosInstance.defaults.headers.common["Authorization"];
      navigate("/admin", { replace: true });
    };
    window.addEventListener("auth:session-expired", onExpired);
    return () => window.removeEventListener("auth:session-expired", onExpired);
  }, [navigate]);

  // Silent sliding-session refresh. The server signs tokens that expire
  // `sessionTimeout` minutes after issue, so without this an HR user who was
  // busy all day was still thrown out at the 8-hour mark. SessionManager
  // calls it while the user is active; inactivity is still enforced there.
  const refreshSession = useCallback(async () => {
    const current = userRef.current;
    if (!current || current.isDemo || current.userType === "demo") return false;
    try {
      const res = await axiosInstance.post("/users/refresh");
      const fresh = res?.data?.token;
      if (!fresh) return false;
      secureSessionStore("token", fresh);
      setToken(fresh);
      axiosInstance.defaults.headers.common["Authorization"] = `Bearer ${fresh}`;
      return true;
    } catch (_) {
      // A 401 here is handled by the interceptor (session expired); anything
      // else is transient and the next tick will try again.
      return false;
    }
  }, []);

  const login = async (credentials) => {
    const res = await axiosInstance.post("/users/login", credentials);
    const { token, user } = res.data;

    // Persist to per-tab session storage for isolation
    secureSessionStore("token", token);
    secureSessionStore("user", user);
    // Batched into one render: route guards treat the session as live only
    // once both halves are present, and the socket effect reads userRef.
    setUser(user);
    setToken(token);

    axiosInstance.defaults.headers.common["Authorization"] = `Bearer ${token}`;

    // ✅ Immediately tell server user is online
    socket.connect();
    socket.emit("store-user", user);

    // no-op: ThemeContext now listens to AuthContext directly

    return user;
  };

  const logout = async () => {
    if (user) {
      try {
        await axiosInstance.post("/users/logout", { userId: user._id });
      } catch (_) {
        // Ignore server errors during logout (e.g. expired token)
      }

      try {
        // ✅ Explicitly tell server user logged out
        socket.emit("logout", user._id);
        socket.disconnect();
      } catch (_) {
        // Ignore socket errors during logout
      }
    }

    // Wipe ALL encrypted/obfuscated keys from localStorage & sessionStorage
    secureClearAll();
    // Flush the auth-state clear synchronously so `isAuthenticated` is already
    // false before we navigate. Otherwise the /admin route can still see the
    // stale authenticated state, redirect to "/", and land on the public
    // LandingPage instead of the login (AuthPage).
    flushSync(() => {
      setToken(null);
      setUser(null);
    });
    delete axiosInstance.defaults.headers.common["Authorization"];

    // ✅ Always redirect to login page after logout
    // Note: BrowserRouter is mounted with basename="/hrpms", so "/admin" resolves to "/hrpms/admin"
    navigate("/admin", { replace: true });
  };

  const updateCurrentUser = (updatedUser) => {
    setUser(updatedUser);
    secureSessionStore("user", updatedUser);
  };

  // Memoised on `user` so effects that list it as a dependency (HomePage's
  // notification preloads) re-run only when permissions actually change, not
  // on every provider render.
  const hasPermission = useCallback((permissions) => {
    if (!user) return false;
    if (hasAdminBypass(user)) return true;
    if (!permissions || permissions.length === 0) return true; // No specific permission required

    return permissions.every((p) => user[p]);
  }, [user]);

  const value = {
    user,
    token,
    login,
    logout,
    updateCurrentUser,
    refreshSession,
    isAuthenticated: hasSession,
    hasPermission,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthContext;
