import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  // Explicit, because the dom/node split below bounds the node project by this list:
  // vitest's default include would be used instead, and `scripts/__tests__` must stay in.
  include: ["src/**/*.test.{ts,tsx}", "scripts/__tests__/**/*.test.ts"],
  // Everything not named here runs under node with no setup file (#10158). A `.test.ts`
  // that needs the DOM fails there at once with "document is not defined": name it here.
  domInclude: ["src/**/*.test.tsx"],
  coverage: {
    include: ["src/**/*.{ts,tsx}"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/**/index.ts"],
    thresholds: {
      lines: 65,
      branches: 55,
      functions: 65,
      statements: 65,
    },
  },
  extend: {
    test: {
      css: false,
    },
  },
});
