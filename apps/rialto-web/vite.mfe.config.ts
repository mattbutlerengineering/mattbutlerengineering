import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { remoteConfig, SENTRY_DEBUG_ID_ONLY } from "@mbe/mfe/vite";
import { resolveRialtoTokenCount } from "./token-count.config.ts";
import { resolveRialtoComponentCount } from "./component-count.config.ts";

/** The federation remote of this app, built after the standalone site (ADR-084). */
export default defineConfig(
  remoteConfig({
    name: "mbe_rialto",
    base: "/rialto/",
    entry: "./src/mount.tsx",
    plugins: [react(), sentryVitePlugin(SENTRY_DEBUG_ID_ONLY)],
    define: {
      __RIALTO_TOKEN_COUNT__: JSON.stringify(resolveRialtoTokenCount()),
      __RIALTO_COMPONENT_COUNT__: JSON.stringify(resolveRialtoComponentCount()),
    },
    css: { modules: { localsConvention: "camelCase" } },
  })
);
