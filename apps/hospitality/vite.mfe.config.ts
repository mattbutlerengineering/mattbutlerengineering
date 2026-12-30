import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { remoteConfig, SENTRY_DEBUG_ID_ONLY } from "@mbe/mfe/vite";
import { resolve } from "path";

/** The federation remote of this app, built after the standalone site (ADR-084). */
export default defineConfig(
  remoteConfig({
    name: "mbe_hospitality",
    base: "/hospitality/",
    entry: "./src/mount.tsx",
    plugins: [react(), sentryVitePlugin(SENTRY_DEBUG_ID_ONLY)],
    resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  })
);
