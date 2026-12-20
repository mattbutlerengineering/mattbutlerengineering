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
      // scripts/__tests__/vitest-node-isolate-safety.test.mjs). Keep default
      // worker count (CPU-bound property suites thrash at 6 workers on 4 vCPU)
      // and give 368-day V1-vs-V2 equality fixtures headroom under --coverage.
      isolate: false,
      testTimeout: 15000,
    },
  },
});
