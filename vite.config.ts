import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In the browser (npm run dev without Tauri) the UI talks to `yearbook serve`
// on port 4317 through this proxy. Inside Tauri it uses IPC instead.
const api = process.env.YEARBOOK_API ?? "http://127.0.0.1:4317";
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/target/**"] },
    proxy: {
      "/api": api,
      "/upload": api,
      "/files": api,
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari15",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
