import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { sriPlugin } from "../../scripts/vite-plugin-sri.mjs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "path";
import {
  workboxPrecacheGlobPatterns,
  workboxPrecacheIgnorePatterns,
  workboxRuntimeCaching,
} from "./pwa/workbox-options.js";
import { readDesignRoutes } from "./pwa/design-routes.js";
import { routeHtmlPlugin } from "./pwa/route-html.js";
import { isShippedStoryModule, shippedDataPlugin } from "./pwa/shipped-data.js";
import { ROUTE_META } from "./src/utils/route-meta-data.js";

/**
 * Visual-regression builds only (playwright.visual.config.ts sets the flag):
 * the committed shipped-features/videos JSON is bundled, so no route mock can
 * freeze it, and it changes with merges. Read both from the frozen copies in
 * e2e/fixtures/visual/ instead. Never set for the production build.
 */
const FROZEN = process.env.VISUAL_FROZEN_DATA === "1";

const SHIPPED_SNAPSHOT = resolve(
  import.meta.dirname,
  FROZEN ? "e2e/fixtures/visual" : "src/data",
  "shipped-features.json"
);

/**
 * The videos JSON is imported directly, so it is swapped at resolve time. The
 * build fails if it never was (a renamed file or a new import form the regex
 * misses), so a frozen build can't silently bundle live data and restart the
 * baseline drift of #10529.
 */
const frozenShippedVideos = (): Plugin => {
  let swapped = false;
  return {
    name: "visual-frozen-shipped-videos",
    enforce: "pre",
    apply: "build",
    resolveId(source) {
      if (!/(?:^|\/)shipped-videos\.json$/.test(source)) return null;
      swapped = true;
      return resolve(import.meta.dirname, "e2e/fixtures/visual/shipped-videos.json");
    },
    buildEnd(error) {
      if (error || swapped) return;
      throw new Error(
        "VISUAL_FROZEN_DATA=1 but no import resolved to shipped-videos.json; " +
          "update the regex in visual-frozen-shipped-videos so the visual build uses the frozen fixture."
      );
    },
  };
};

export default defineConfig({
  plugins: [
    ...(FROZEN ? [frozenShippedVideos()] : []),
    shippedDataPlugin(SHIPPED_SNAPSHOT),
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
        globIgnores: [...workboxPrecacheIgnorePatterns],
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
        // One chunk per shipped story, in its own directory so the service
        // worker can leave them out of the precache.
        chunkFileNames: (chunk) =>
          isShippedStoryModule(chunk.facadeModuleId)
            ? "assets/shipped-story/[name]-[hash].js"
            : "assets/[name]-[hash].js",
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
