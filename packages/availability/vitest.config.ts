import { defineVitestConfig } from "@mbe/config/vitest/node";

export default defineVitestConfig({
  globals: false,
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 90,
      branches: 80,
      functions: 90,
      statements: 90,
    },
  },
  extend: {
    test: {
      // Pure engine tests (0 mocks, 0 fake-timer/env leaks; pinned by
      // scripts/__tests__/vitest-node-isolate-safety.test.mjs).
      isolate: false,
      maxWorkers: 6,
    },
  },
});
