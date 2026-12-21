import { defaultExclude } from "vitest/config";
import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";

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
  ],
  // jsdom is built once per worker instead of once per dom test file (#10158, #10009).
  domPool: "vmThreads",
  // Each of these has its own partial `vi.mock("@mattbutlerengineering/rialto", ...)`
  // (no `importOriginal`); under vmThreads a file's mock can be served to a different
  // file sharing its worker, so a file missing an export another file's render tree
  // needs throws `No "<Export>" export is defined on the mock` nondeterministically
  // (reproduced with `--sequence.shuffle`, same hazard class as #10180's hospitality
  // findings). Keeping them on the default pool keeps each file's own mock its own.
  domPoolExclude: [
    "src/App.test.tsx",
    "src/route-meta.test.tsx",
    "src/components/Components.test.tsx",
    "src/components/ContactSection.test.tsx",
    "src/components/ProjectCard.test.tsx",
    "src/components/ProofStrip.test.tsx",
    "src/components/ShippedVideo.test.tsx",
    "src/components/factory/FactorySection.test.tsx",
    "src/components/safe-markdown.test.tsx",
    "src/pages/AcmmPage.test.tsx",
    "src/pages/AiHealthPage.test.tsx",
    "src/pages/HomePage.test.tsx",
    "src/pages/MetricsPage.test.tsx",
    "src/pages/NotFoundPage.test.tsx",
    "src/pages/ObservabilityPage.test.tsx",
    "src/pages/ShippedIndexPage.test.tsx",
    "src/pages/ShippedStoryPage.test.tsx",
    "src/pages/StatusPage.test.tsx",
  ],
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx", "pwa/**/*.ts"],
    exclude: ["src/**/*.test.{ts,tsx}", "pwa/**/*.test.ts", "src/main.tsx", "src/vite-env.d.ts"],
    thresholds: {
      lines: 80,
    },
  },
  extend: {
    resolve: {
      alias: {
        "@": resolve(__dirname, "./src"),
        "@gen": resolve(__dirname, "../gen/src"),
        "@mbe/types": resolve(__dirname, "../../packages/types/src/index.ts"),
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
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});
