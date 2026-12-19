import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Fixed port for the Tauri devUrl. Never fall back to another port.
export default defineConfig({
  // Tauri serves the production bundle from a custom asset protocol, not the dev server root.
  base: "./",
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  envPrefix: ["VITE_", "TAURI_"],
  build: { target: "es2022", sourcemap: false },
});
