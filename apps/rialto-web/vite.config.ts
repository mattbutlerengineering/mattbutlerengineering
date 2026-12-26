import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { sriPlugin } from "../../scripts/vite-plugin-sri.mjs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { routeHtmlPlugin } from "./route-html.ts";
import { resolveRialtoTokenCount } from "./token-count.config.ts";
import { resolveRialtoComponentCount } from "./component-count.config.ts";

export default defineConfig({
  base: "/rialto/",
  define: {
    __RIALTO_TOKEN_COUNT__: JSON.stringify(resolveRialtoTokenCount()),
    __RIALTO_COMPONENT_COUNT__: JSON.stringify(resolveRialtoComponentCount()),
  },
  plugins: [
    react(),
    sriPlugin(),
    routeHtmlPlugin(),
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
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/react-router/")
          ) {
            return "vendor-react";
          }
          if (id.includes("/node_modules/framer-motion/")) {
            return "vendor-motion";
          }
          if (id.includes("/node_modules/lucide-react/")) {
            return "vendor-icons";
          }
          return undefined;
        },
      },
    },
  },
  css: {
    modules: {
      localsConvention: "camelCase",
    },
  },
});
