import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  include: ["src/**/*.test.{ts,tsx}"],
  // Only the React hook/component/history tests need jsdom; the Fastify and
  // pure React utility tests stay on node without paying jsdom setup (#10158).
  domInclude: [
    "src/**/*.test.tsx",
    "src/react/auth-gate.hook.test.ts",
    "src/react/auth-history.test.ts",
  ],
  // Build jsdom once per worker instead of once per DOM test file (#10009).
  domPool: "vmThreads",
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.ts", "src/**/*.test.tsx", "src/index.ts"],
    thresholds: {
      lines: 85,
      branches: 70,
      functions: 85,
      statements: 85,
    },
  },
  extend: {
    test: {
      maxWorkers: 6,
    },
  },
});
