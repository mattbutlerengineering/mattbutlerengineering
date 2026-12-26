import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { sriPlugin } from "../../scripts/vite-plugin-sri.mjs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { resolve } from "path";
import { codeSplitting } from "./vite.manualChunks.js";

export default defineConfig({
  plugins: [
    react(),
    sriPlugin(),
    sentryVitePlugin({
      // Inject debug IDs inside the bundle pipeline (before SRI hashing) while
      // keeping builds pure and credential-free. Upload and map deletion run
      // post-build via scripts/upload-sentry-sourcemaps.mjs.
      release: {
        create: false,
        finalize: false,
        setCommits: false,
        inject: false,
      },
      sourcemaps: {
        upload: false,
        delete: false,
      },
      telemetry: false,
    }),
  ],
  build: {
    sourcemap: "hidden",
    rollupOptions: {
      output: {
        codeSplitting,
      },
    },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  base: "/hospitality/",
  server: {
    port: 3002,
    proxy: {
      "/api/v1/users": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      "/api/gen": {
        target: "http://localhost:3003",
        changeOrigin: true,
      },
      "/api": {
        target: "http://localhost:3004",
        changeOrigin: true,
      },
      "/public": {
        target: "http://localhost:3004",
        changeOrigin: true,
      },
    },
  },
});
