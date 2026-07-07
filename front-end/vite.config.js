// vite.config.js
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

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
