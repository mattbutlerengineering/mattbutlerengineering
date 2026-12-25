import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  include: ["src/**/*.test.{ts,tsx}", "playwright-webserver.test.ts", "e2e/fixtures/**/*.test.ts"],
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: ["src/**/*.test.tsx", "src/**/use*.test.ts", "src/utils/downloadJson.test.ts"],
  // jsdom setup accounts for ~47% of wall time in CI; vmThreads builds it once per worker.
  // PromptBar.test.tsx compares performance.now() against a zero-initialised ref, which resets
  // near zero in a fresh VM context (#10566), so it stays on the default pool.
  domPool: "vmThreads",
  domPoolExclude: ["src/components/PromptBar.test.tsx"],
  // Reuse node workers across pure-node test files (matches hospitality/rialto-web/marketing).
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx"],
    thresholds: {
      lines: 70,
      branches: 55,
      functions: 70,
      statements: 70,
    },
  },
  extend: {
    resolve: {
      alias: {
        "@": resolve(import.meta.dirname, "./src"),
      },
    },
    css: {
      modules: {
        localsConvention: "camelCase",
      },
    },
    test: {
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
