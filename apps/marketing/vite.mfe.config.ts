import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { remoteConfig, SENTRY_DEBUG_ID_ONLY } from "@mbe/mfe/vite";
import { resolve } from "path";
import { shippedDataPlugin } from "./pwa/shipped-data.js";

/** The federation remote of this app, built after the standalone site (ADR-084). */
export default defineConfig(
  remoteConfig({
    name: "mbe_marketing",
    base: "/",
    entry: "./src/mount.tsx",
    plugins: [
      shippedDataPlugin(resolve(import.meta.dirname, "src/data/shipped-features.json")),
      react(),
      sentryVitePlugin(SENTRY_DEBUG_ID_ONLY),
    ],
  })
);
