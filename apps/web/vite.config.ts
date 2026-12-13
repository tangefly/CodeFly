import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        // The server falls back to the next free port when 8787 is busy; if
        // that happens in dev, point the proxy at the port it actually bound
        // via CODEFLY_API_TARGET (see the server's startup warning).
        target: process.env.CODEFLY_API_TARGET ?? "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
