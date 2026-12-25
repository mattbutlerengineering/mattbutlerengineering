import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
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
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      disable: !process.env.SENTRY_AUTH_TOKEN,
      sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
      // Without this the plugin only logs a failed upload and the build passes,
      // shipping unsymbolicated bundles silently. Only runs when enabled (token set).
      errorHandler: (err) => {
        throw err;
      },
    }),
  ],
  build: {
    sourcemap: true,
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
