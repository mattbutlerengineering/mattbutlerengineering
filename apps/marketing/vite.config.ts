import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { sriPlugin } from "../../scripts/vite-plugin-sri.mjs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "path";
import { workboxPrecacheGlobPatterns, workboxRuntimeCaching } from "./pwa/workbox-options.js";
import { readDesignRoutes } from "./pwa/design-routes.js";
import { routeHtmlPlugin } from "./pwa/route-html.js";
import { ROUTE_META } from "./src/utils/route-meta-data.js";

/**
 * Visual-regression builds only (playwright.visual.config.ts sets the flag):
 * the committed shipped-features/videos JSON is bundled, so no route mock can
 * freeze it, and it changes with merges. Resolve both to the frozen copies in
 * e2e/fixtures/visual/ instead. Never set for the production build.
 *
 * The build fails if either file was never swapped (a renamed file or a new
 * import form the regex misses), so a frozen build can't silently bundle live
 * data and restart the baseline drift of #10529.
 */
const FROZEN_FILES = ["shipped-features.json", "shipped-videos.json"] as const;

const frozenShippedData = (): Plugin => {
  const swapped = new Set<string>();
  return {
    name: "visual-frozen-shipped-data",
    enforce: "pre",
    apply: "build",
    resolveId(source) {
      const match = /(?:^|\/)(shipped-(?:features|videos)\.json)$/.exec(source);
      if (match?.[1] === undefined) return null;
      swapped.add(match[1]);
      return resolve(import.meta.dirname, "e2e/fixtures/visual", match[1]);
    },
    buildEnd(error) {
      if (error) return;
      const missed = FROZEN_FILES.filter((file) => !swapped.has(file));
      if (missed.length > 0) {
        throw new Error(
          `VISUAL_FROZEN_DATA=1 but no import resolved to ${missed.join(", ")}; ` +
            "update the regex in visual-frozen-shipped-data so the visual build uses the frozen fixtures."
        );
      }
    },
  };
};

export default defineConfig({
  plugins: [
    ...(process.env.VISUAL_FROZEN_DATA === "1" ? [frozenShippedData()] : []),
    react(),
    sriPlugin(),
    routeHtmlPlugin([
      ...ROUTE_META,
      ...readDesignRoutes(resolve(import.meta.dirname, "src/content/designs")),
    ]),
    VitePWA({
      // Registered in src/main.tsx via registerServiceWorker, which handles a failed
      // fetch of sw.js; the injected registerSW.js did not.
      injectRegister: false,
      registerType: "autoUpdate",
      scope: "/",
      includeAssets: ["favicon.svg", "favicon.ico", "apple-touch-icon.png", "robots.txt"],
      manifest: {
        name: "Matt Butler Engineering",
        short_name: "MBE",
        description: "Software engineering solutions for hospitality and beyond",
        theme_color: "#ffffff",
        background_color: "#ffffff",
        display: "standalone",
        scope: "/",
        start_url: "/",
        icons: [
          {
            src: "pwa-192x192.svg",
            sizes: "192x192",
            type: "image/svg+xml",
          },
          {
            src: "pwa-512x512.svg",
            sizes: "512x512",
            type: "image/svg+xml",
          },
          {
            src: "pwa-512x512.svg",
            sizes: "512x512",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        // Precache assets only — NOT html. JS/CSS have content hashes so
        // stale cache is harmless; HTML must always come from the network
        // to avoid serving old bundles after a deploy.
        globPatterns: [...workboxPrecacheGlobPatterns],
        navigateFallback: null,
        // workbox writes sw.js after sentryVitePlugin has uploaded and deleted
        // the bundle's maps, so its map would ship and fail
        // scripts/verify-sentry-sourcemaps.mjs in deploy-static.yml.
        sourcemap: false,
        // Intentionally no Google Fonts routes: a worker fetch() of those
        // hosts is blocked by connect-src. See pwa/workbox-options.ts.
        runtimeCaching: [...workboxRuntimeCaching],
      },
    }),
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
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
      "@gen": resolve(import.meta.dirname, "../gen/src"),
    },
  },
  server: {
    port: 3000,
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            if (req.headers["authorization"]) {
              proxyReq.setHeader("Authorization", req.headers["authorization"]);
            }
          });
        },
      },
    },
  },
});
