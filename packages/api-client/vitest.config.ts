import { defineVitestConfig } from "@mbe/config/vitest/node";

export default defineVitestConfig({
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 87,
      branches: 75,
      functions: 87,
      statements: 87,
    },
  },
  // Zero vi.mock calls across all 40 test files; each file binds its own fetch stub
  // and restores spies in afterEach, so sharing workers eliminates per-file startup overhead.
  extend: {
    test: {
      isolate: false,
    },
  },
});
