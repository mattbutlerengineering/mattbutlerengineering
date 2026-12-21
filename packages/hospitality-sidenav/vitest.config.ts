import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  include: ["src/**/*.test.{ts,tsx}"],
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: ["src/**/*.test.tsx"],
  domPool: "vmThreads",
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.ts", "src/**/*.test.tsx", "src/index.ts", "src/test-setup.ts"],
    thresholds: { lines: 85, branches: 75, functions: 85, statements: 85 },
  },
  extend: {
    test: {
      // Cold jsdom renders pass vitest's 5 s default under load (gotchas.md, cold-cache timeouts).
      testTimeout: 15000,
      setupFiles: ["./src/test-setup.ts"],
      css: { modules: { classNameStrategy: "non-scoped" } },
    },
  },
});
