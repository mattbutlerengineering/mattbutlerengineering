import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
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
