// client/src/main.jsx
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import "antd/dist/reset.css";
import "modern-normalize";
import "nprogress/nprogress.css";
import "./index.css";

import { AuthProvider } from "./context/AuthContext.jsx"; // 👈 1. Import the provider
import { ThemeProvider } from "./context/ThemeContext.jsx";
import { NotificationsProvider } from "./context/NotificationsContext.jsx";
import { LoadingProvider } from "./context/LoadingContext.jsx";
import { App as AntApp } from "antd";
import NProgress from "nprogress";
import GlobalLoadingOverlay from "./components/GlobalLoadingOverlay.jsx";
import SessionManager from "./components/SessionManager.jsx";
import reportRuntimeError from "./utils/reportRuntimeError";

// Configure NProgress (thin bar, no spinner – overlay has its own Spin)
NProgress.configure({ showSpinner: false, trickleSpeed: 120, minimum: 0.08 });

// A deploy replaces the hashed chunk files, so a tab (or cached index.html)
// from the previous build asks for chunks that no longer exist and lazy pages —
// the sign-in page included — fail to load. Vite raises vite:preloadError for
// this; reload once to pick up the new build. The session flag stops a reload
// loop if the chunk is genuinely broken.
window.addEventListener("vite:preloadError", (event) => {
  try {
    if (sessionStorage.getItem("chunk-reload") === "1") return;
    sessionStorage.setItem("chunk-reload", "1");
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => {
  // A clean load means the current build's chunks resolve; re-arm the reload.
  setTimeout(() => {
    try { sessionStorage.removeItem("chunk-reload"); } catch { /* ignore */ }
  }, 10000);
});

// Capture uncaught errors/rejections that happen outside a React render pass
// (ErrorBoundary only catches render-phase errors) so they still get logged
// to the Bug Reports collection for developers to see.
window.addEventListener("error", (event) => {
  reportRuntimeError({
    message: event?.message || "Unknown runtime error",
    stack: event?.error?.stack,
  });
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event?.reason;
  reportRuntimeError({
    message: reason?.message || String(reason ?? "Unhandled promise rejection"),
    stack: reason?.stack,
  });
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
  {/* Use the Vite injected BASE_URL so dev ('/') and prod ('/hrpms/') both work without manual edits */}
  <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <AuthProvider>
        <ThemeProvider>
          <NotificationsProvider>
            <LoadingProvider>
              <AntApp>
                <App />
                <SessionManager />
                <GlobalLoadingOverlay />
              </AntApp>
            </LoadingProvider>
          </NotificationsProvider>
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
