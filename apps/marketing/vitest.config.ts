import { defaultExclude } from "vitest/config";
import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";
import { shippedDataPlugin } from "./pwa/shipped-data.js";

export default defineVitestConfig({
  // e2e/workflow-coverage.test.ts is a vitest guard over the CI wiring that
  // happens to live beside the Playwright specs (the hospitality pattern).
  include: [
    "src/**/*.test.{ts,tsx}",
    "playwright-workers.test.ts",
    "e2e/workflow-coverage.test.ts",
    "pwa/**/*.test.ts",
  ],
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: [
    "src/**/*.test.tsx",
    "src/components/factory/factory-palette.test.ts",
    "src/components/factory/factory-scene.test.ts",
    "src/utils/preload-reload.test.ts",
    "src/history-scroll-restoration.test.ts",
  ],
  // jsdom is built once per worker instead of once per dom test file (#10158, #10009).
  // All DOM tests that override `@mattbutlerengineering/rialto` spread `importOriginal`
  // so no partial mock leaks missing exports across files sharing a vmThreads worker.
  domPool: "vmThreads",
  // Reuse node workers across the 26 pure-node test files (matches hospitality/rialto-catalog).
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx", "pwa/**/*.ts"],
    exclude: ["src/**/*.test.{ts,tsx}", "pwa/**/*.test.ts", "src/main.tsx", "src/vite-env.d.ts"],
    thresholds: {
      lines: 80,
    },
  },
  extend: {
    plugins: [shippedDataPlugin(resolve(import.meta.dirname, "src/data/shipped-features.json"))],
    resolve: {
      alias: {
        "@": resolve(import.meta.dirname, "./src"),
        "@gen": resolve(import.meta.dirname, "../gen/src"),
      },
    },
    test: {
      setupFiles: ["./src/setupTests.ts"],
      exclude: [...defaultExclude, "**/*.spec.ts"],
      // 15s, not the 5s vitest default: slowest test measured warm is only
      // 0.187s (HomePage heading hierarchy), but jsdom environment setup
      // dominates this suite (18.97s aggregate across 28 files) and under
      // cold-cache full-parallel `pnpm test` (~40 concurrent tasks — the
      // pnpm-lock.yaml turbo cache-bust class, gotchas.md) starvation was
      // observed pushing tests past the default despite an 80x warm margin.
      // 15s is the repo's established tier for this failure class.
      testTimeout: 15000,
      maxWorkers: 6,
      server: { deps: { external: [/^@mbe\/types($|\/)/, /\/packages\/types\/dist\//] } },
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});
