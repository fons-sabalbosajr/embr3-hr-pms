// vite.config.js
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { execSync } from "child_process";
import { readFileSync } from "fs";

/**
 * BUILD STAMP
 * ===========
 * Baked in at build time and shown at the foot of the sider, so anyone looking
 * at a running deployment can say exactly which build it is — the question that
 * otherwise takes a support thread to answer after a release.
 *
 *   version    package.json, the release number
 *   build      short commit the bundle was built from, with a trailing "+" when
 *              the working tree had uncommitted changes. A "+" on a deployed
 *              build means it does not correspond to any commit.
 *   buildTime  when the bundle was produced
 */
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const gitStamp = () => {
  const run = (cmd) =>
    execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  try {
    const sha = run("git rev-parse --short HEAD");
    // `--quiet` exits non-zero when the tree is dirty; no output either way.
    let dirty = false;
    try {
      run("git diff --quiet HEAD");
    } catch {
      dirty = true;
    }
    return sha + (dirty ? "+" : "");
  } catch {
    // Built outside a checkout (a tarball, a container layer) — still buildable.
    return "local";
  }
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());

  // Fixed application base route. The HR-PMS app is served under
  // `/dtr-management-system` in both development and production so that all
  // routes (including the public request page at `/dtr-management-system/requests`)
  // resolve consistently and survive a browser refresh. Override only when a
  // specific deployment needs a different sub-path via VITE_BASE_PATH.
  const rawBase = env.VITE_BASE_PATH || "/dtr-management-system/";
  const normalizedBase = rawBase.endsWith("/") ? rawBase : rawBase + "/";

  return {
    base: normalizedBase,
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __APP_BUILD__: JSON.stringify(gitStamp()),
      __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    build: {
      chunkSizeWarningLimit: 1500, // raise warning limit after intentional vendor splitting
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            antd: ["antd"],
            pdf: ["jspdf", "html2canvas"],
            socket: ["socket.io-client"],
          },
        },
      },
    },
    server: {
      host: env.VITE_HOST || "0.0.0.0", // bind to all for LAN access
      port: parseInt(env.VITE_PORT) || 5175,
      proxy: {
        "/api": {
          target: env.VITE_SERVER_URL || "http://localhost:5000",
          changeOrigin: true,
          secure: false,
        },
        "/socket.io": {
          target: env.VITE_SERVER_URL || "http://localhost:5000",
          changeOrigin: true,
          secure: false,
          ws: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
  };
});
