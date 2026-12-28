import { defineVitestConfig } from "@mbe/config/vitest/node";

export default defineVitestConfig({
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 80,
      branches: 75,
      functions: 80,
      statements: 80,
    },
  },
  // 19 test files, 0 unrestored fake timers, 0 module-scope env mutation, every
  // vi.spyOn restored in afterEach (same audit as packages/types, #10009): per-file
  // isolation is pure startup overhead. Reuse workers across files instead.
  extend: { test: { isolate: false } },
});
